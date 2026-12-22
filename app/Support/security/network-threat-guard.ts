/**
 * Trusted-Proxy CIDR Guard (Anti-X-Forwarded-For Spoofing), Per-Holding IP Policy,
 * and Password-Spray / Impossible-Travel Login Threat Evaluator.
 */

import { greatCircleKm } from '../geospatial/great-circle'

const DEFAULT_TRUSTED_PROXIES = ['127.0.0.1/32', '::1/128', '10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16']

function normalizeIp(raw: string): string {
  const clean = raw.trim().replace(/^\[|\]$/g, '').split('%')[0]!.toLowerCase()
  const mappedV4 = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(clean)
  return mappedV4 ? mappedV4[1]! : clean
}

function ipv4ToBigInt(ip: string): bigint | null {
  const parts = ip.split('.')
  if (parts.length !== 4) return null
  let out = 0n
  for (const p of parts) {
    if (!/^\d+$/.test(p)) return null
    const n = Number(p)
    if (n < 0 || n > 255) return null
    out = (out << 8n) | BigInt(n)
  }
  return out
}

function ipv6ToBigInt(ip: string): bigint | null {
  if (!ip.includes(':')) return null
  const halves = ip.split('::')
  if (halves.length > 2) return null

  const expand = (seg: string): string[] | null => {
    if (!seg) return []
    const parts = seg.split(':')
    const out: string[] = []
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i]!
      if (p.includes('.')) {
        if (i !== parts.length - 1) return null
        const v4 = ipv4ToBigInt(p)
        if (v4 === null) return null
        out.push(Number((v4 >> 16n) & 0xffffn).toString(16), Number(v4 & 0xffffn).toString(16))
      }
      else {
        out.push(p)
      }
    }
    return out
  }

  const left = expand(halves[0] ?? '')
  const right = halves.length === 2 ? expand(halves[1] ?? '') : []
  if (!left || !right) return null
  const missing = halves.length === 2 ? 8 - (left.length + right.length) : 0
  if (missing < 0 || (halves.length === 1 && left.length !== 8)) return null
  const groups = [...left, ...Array.from({ length: missing }, () => '0'), ...right]
  if (groups.length !== 8) return null
  let out = 0n
  for (const g of groups) {
    if (!/^[0-9a-f]{1,4}$/i.test(g)) return null
    out = (out << 16n) | BigInt(Number.parseInt(g, 16))
  }
  return out
}

function parseIp(raw: string): { version: 4 | 6, value: bigint, normalized: string } | null {
  const normalized = normalizeIp(raw)
  const v4 = ipv4ToBigInt(normalized)
  if (v4 !== null) return { version: 4, value: v4, normalized }
  const v6 = ipv6ToBigInt(normalized)
  if (v6 !== null) {
    // Normalize IPv4-mapped IPv6 (::ffff:0:0/96) in both hex and dotted forms to IPv4
    if ((v6 >> 32n) === 0xffffn) {
      const low32 = v6 & 0xffffffffn
      const v4Str = `${Number((low32 >> 24n) & 0xffn)}.${Number((low32 >> 16n) & 0xffn)}.${Number((low32 >> 8n) & 0xffn)}.${Number(low32 & 0xffn)}`
      return { version: 4, value: low32, normalized: v4Str }
    }
    return { version: 6, value: v6, normalized }
  }
  return null
}

/** Whether a rule names a network at all. A block rule that cannot be read must not pass for one that does not match. */
export function isReadableCidr(rawCidr: string): boolean {
  const net = parseIp(rawCidr.split('/')[0]!)
  return net !== null && ipMatchesCidr(net.normalized, rawCidr)
}

export function ipMatchesCidr(rawIp: string, rawCidr: string): boolean {
  const ip = parseIp(rawIp)
  if (!ip) return false
  const slashParts = rawCidr.trim().split('/')
  if (slashParts.length > 2) return false
  const [netIp, prefixStr] = slashParts
  const net = parseIp(netIp ?? '')
  if (!net || net.version !== ip.version) return false
  const bits = ip.version === 4 ? 32 : 128
  if (prefixStr !== undefined && !/^\d+$/.test(prefixStr.trim())) return false
  const prefix = prefixStr === undefined ? bits : Number(prefixStr.trim())
  if (!Number.isInteger(prefix) || prefix < 0 || prefix > bits) return false
  const shift = BigInt(bits - prefix)
  const mask = prefix === 0 ? 0n : (((1n << BigInt(bits)) - 1n) >> shift) << shift
  return (ip.value & mask) === (net.value & mask)
}

/**
 * Walks an X-Forwarded-For chain right-to-left and returns the rightmost hop
 * that is NOT a trusted reverse proxy, preventing client-side header spoofing.
 */
export function resolveRightmostUntrustedIp(
  rawHeader: string,
  trustedProxyCidrs: readonly string[] = DEFAULT_TRUSTED_PROXIES,
): string {
  const hops = rawHeader
    .split(',')
    .map(h => parseIp(h))
    .filter((p): p is NonNullable<typeof p> => p !== null)
    .map(p => p.normalized)
  if (hops.length === 0) return 'unknown'
  for (let i = hops.length - 1; i >= 0; i--) {
    const hop = hops[i]!
    if (!trustedProxyCidrs.some(cidr => ipMatchesCidr(hop, cidr))) {
      return hop
    }
  }
  return hops[0] ?? 'unknown'
}

export function evaluateHoldingIpAccess(input: {
  clientIp: string
  allowCidrs?: string[]
  denyCidrs?: string[]
}): { allowed: boolean, clientIp: string, matchedRule: string | null, reason: string } {
  const parsed = parseIp(input.clientIp)
  if (!parsed) return { allowed: false, clientIp: input.clientIp, matchedRule: null, reason: 'invalid_ip' }
  for (const deny of input.denyCidrs ?? []) {
    if (!isReadableCidr(deny))
      return { allowed: false, clientIp: parsed.normalized, matchedRule: deny, reason: 'unreadable_deny_rule' }
    if (ipMatchesCidr(parsed.normalized, deny)) {
      return { allowed: false, clientIp: parsed.normalized, matchedRule: deny, reason: 'denied_by_rule' }
    }
  }
  if (input.allowCidrs && input.allowCidrs.length > 0) {
    for (const allow of input.allowCidrs) {
      if (ipMatchesCidr(parsed.normalized, allow)) {
        return { allowed: true, clientIp: parsed.normalized, matchedRule: allow, reason: 'allowed_by_rule' }
      }
    }
    return { allowed: false, clientIp: parsed.normalized, matchedRule: null, reason: 'not_in_allowlist' }
  }
  return { allowed: true, clientIp: parsed.normalized, matchedRule: null, reason: 'default_allow' }
}

export function evaluateLoginAnomaly(input: {
  distinctAccountsFailedByIp15m: number
  distinctIpsFailedForAccount15m: number
  prevLat?: number
  prevLon?: number
  currLat?: number
  currLon?: number
  minutesBetweenLogins?: number
}): {
  riskScore: number
  action: 'allow' | 'step_up_mfa' | 'block'
  passwordSprayDetected: boolean
  credentialStuffingDetected: boolean
  impossibleTravelDetected: boolean
  /** False when a position or the time between logins is missing: travel was not judged. */
  travelAssessed: boolean
  travelSpeedKmh: number | null
  reasons: string[]
} {
  const reasons: string[] = []
  let riskScore = 0
  if (!(input.distinctAccountsFailedByIp15m >= 0) || !(input.distinctIpsFailedForAccount15m >= 0)) {
    riskScore += 40
    reasons.push('Failed-login counts are missing or unreadable, so an attack in progress cannot be ruled out.')
  }
  const passwordSprayDetected = input.distinctAccountsFailedByIp15m >= 5
  const credentialStuffingDetected = input.distinctIpsFailedForAccount15m >= 5

  if (passwordSprayDetected) {
    riskScore += 55
    reasons.push(`Password spray pattern (${input.distinctAccountsFailedByIp15m} accounts failed from one IP in 15m).`)
  }
  if (credentialStuffingDetected) {
    riskScore += 45
    reasons.push(`Credential stuffing pattern (${input.distinctIpsFailedForAccount15m} distinct IPs failed on account in 15m).`)
  }

  let impossibleTravelDetected = false
  let travelSpeedKmh: number | null = null
  const { prevLat, prevLon, currLat, currLon, minutesBetweenLogins } = input
  const travel = [prevLat, prevLon, currLat, currLon, minutesBetweenLogins]
  const travelAssessed = travel.every(value => Number.isFinite(value)) && minutesBetweenLogins! >= 0
  if (travelAssessed) {
    const distKm = greatCircleKm(prevLat!, prevLon!, currLat!, currLon!)
    // Two places in the same minute have no finite speed; it is the distance that is impossible.
    const speedKmh = minutesBetweenLogins! > 0 ? distKm / (minutesBetweenLogins! / 60) : null
    travelSpeedKmh = speedKmh === null ? null : Number(speedKmh.toFixed(1))
    if (distKm >= 100 && (speedKmh === null || speedKmh > 950)) {
      impossibleTravelDetected = true
      riskScore += 60
      reasons.push(speedKmh === null
        ? `Impossible travel: two logins ${Math.round(distKm)} km apart at the same time.`
        : `Impossible travel velocity (${travelSpeedKmh} km/h over ${Math.round(distKm)} km).`)
    }
  }

  riskScore = Math.min(100, riskScore)
  const action = riskScore >= 80 ? 'block' : riskScore >= 40 ? 'step_up_mfa' : 'allow'
  return {
    riskScore,
    action,
    passwordSprayDetected,
    credentialStuffingDetected,
    impossibleTravelDetected,
    travelAssessed,
    travelSpeedKmh,
    reasons,
  }
}
