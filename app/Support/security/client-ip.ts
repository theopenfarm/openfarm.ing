import { getCurrentRequest } from '@stacksjs/router'
import { ipMatchesCidr } from './network-threat-guard'

export interface IpRequest { headers?: Headers | null, ip?: string | null | (() => string | null | undefined), remoteAddress?: string | null }

/** The addresses Cloudflare connects from: https://www.cloudflare.com/ips/ */
const CLOUDFLARE_NETWORKS = [
  '173.245.48.0/20', '103.21.244.0/22', '103.22.200.0/22', '103.31.4.0/22', '141.101.64.0/18',
  '108.162.192.0/18', '190.93.240.0/20', '188.114.96.0/20', '197.234.240.0/22', '198.41.128.0/17',
  '162.158.0.0/15', '104.16.0.0/13', '104.24.0.0/14', '172.64.0.0/13', '131.0.72.0/22',
  '2400:cb00::/32', '2606:4700::/32', '2803:f800::/32', '2405:b500::/32', '2405:8100::/32',
  '2a06:98c0::/29', '2c0f:f248::/32',
]

/**
 * The visitor behind `address`. When that is Cloudflare, it names the visitor
 * in `CF-Connecting-IP`, which it always sets itself. From anyone else the
 * header is a claim, and ignored.
 */
function behindCloudflare(address: string | null, headers: Headers | null | undefined): string | null {
  const visitor = headers?.get?.('cf-connecting-ip')?.trim()
  return address && visitor && ipMatchesCidr(visitor, visitor) && CLOUDFLARE_NETWORKS.some(network => ipMatchesCidr(address, network))
    ? visitor
    : address
}

/**
 * Resolve client IP without blindly trusting spoofable `X-Forwarded-For` headers.
 * Only honors `X-Forwarded-For` when `TRUSTED_PROXY_IPS` (addresses or CIDR
 * ranges) is configured and matches the direct socket peer IP (if available).
 */
export function resolveTrustedClientIp(
  request: IpRequest | null | undefined,
): string | null {
  // The router puts `ip` on the request as a method; other callers pass the address itself.
  const direct = typeof request?.ip === 'function' ? request.ip() : request?.ip
  const peer = String(direct ?? request?.remoteAddress ?? '').trim() || null
  const trustedRaw = String(process.env.TRUSTED_PROXY_IPS ?? '').trim()
  if (!trustedRaw)
    return peer
  const rules = trustedRaw.split(',').map(s => s.trim()).filter(Boolean)
  const trusted = (address: string) => rules.some(rule => rule === address || ipMatchesCidr(address, rule))
  if (peer && !trusted(peer) && !rules.includes('*'))
    return behindCloudflare(peer, request?.headers)
  const xff = request?.headers?.get?.('x-forwarded-for') ?? ''
  if (!xff)
    return peer
  const hops = xff.split(',').map(s => s.trim()).filter(Boolean)
  for (let i = hops.length - 1; i >= 0; i--) {
    const hop = hops[i]!
    if (!trusted(hop))
      return behindCloudflare(hop.slice(0, 64), request?.headers)
  }
  return peer
}

/** The address behind the request being answered, or null outside of one. */
export function currentClientIp(): string | null {
  return resolveTrustedClientIp(getCurrentRequest() as IpRequest | undefined)
}
