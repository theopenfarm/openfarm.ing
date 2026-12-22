/**
 * bun .github/scripts/check-app-store-app.ts <bundle id>
 *
 * Fails unless App Store Connect has an app record for the bundle id, before
 * a release spends an hour building something it cannot deliver. An error
 * reaching or signing in to App Store Connect fails too: it is not an answer.
 *
 * Reads ASC_KEY_ID, ASC_ISSUER_ID and ASC_PRIVATE_KEY.
 */
import { createSign } from 'node:crypto'
import process from 'node:process'

export interface AppStoreCredentials {
  keyId: string
  issuerId: string
  privateKey: string
}

function token({ keyId, issuerId, privateKey }: AppStoreCredentials): string {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')
  const now = Math.floor(Date.now() / 1000)
  const claims = `${part({ alg: 'ES256', kid: keyId, typ: 'JWT' })}.${part({ iss: issuerId, iat: now, exp: now + 600, aud: 'appstoreconnect-v1' })}`
  const signature = createSign('SHA256').update(claims).sign({ key: privateKey, dsaEncoding: 'ieee-p1363' })
  return `${claims}.${signature.toString('base64url')}`
}

/** Whether App Store Connect has an app with this bundle id. Throws when it does not say. */
export async function appStoreAppExists(bundleId: string, credentials: AppStoreCredentials, api = 'https://api.appstoreconnect.apple.com'): Promise<boolean> {
  const response = await fetch(`${api}/v1/apps?filter[bundleId]=${encodeURIComponent(bundleId)}`, {
    headers: { Authorization: `Bearer ${token(credentials)}` },
    signal: AbortSignal.timeout(30_000),
  })
  const body = await response.json().catch(() => null) as { data?: { attributes?: { bundleId?: string } }[], errors?: { detail?: string }[] } | null
  if (!response.ok || !Array.isArray(body?.data))
    throw new Error(`App Store Connect answered HTTP ${response.status}${body?.errors?.[0]?.detail ? `: ${body.errors[0].detail}` : ''}`)
  return body.data.some(app => app.attributes?.bundleId === bundleId)
}

if (import.meta.main) {
  const bundleId = process.argv[2]
  const { ASC_KEY_ID: keyId, ASC_ISSUER_ID: issuerId, ASC_PRIVATE_KEY: privateKey } = process.env
  try {
    if (!bundleId || !keyId || !issuerId || !privateKey)
      throw new Error('A bundle id and ASC_KEY_ID, ASC_ISSUER_ID and ASC_PRIVATE_KEY are required.')
    if (!await appStoreAppExists(bundleId, { keyId, issuerId, privateKey }))
      throw new Error(`App Store Connect has no app for ${bundleId}. Create it there, or run the release by hand with upload-stores off.`)
    console.log(`App Store Connect has an app for ${bundleId}.`)
  }
  catch (error) {
    console.error(`::error::Cannot deliver to the App Store: ${error instanceof Error ? error.message : String(error)}`)
    process.exit(1)
  }
}
