import { randomBytes } from 'node:crypto'
import { requirePasswordChange } from '@stacksjs/auth/password-change'
import { assignRole } from '@stacksjs/auth/rbac'
import { db } from '@stacksjs/database'
import { makeHash } from '@stacksjs/security'
import { grantSupportViewRole } from './impersonation'

const UPPER = 'ABCDEFGHJKLMNPQRSTUVWXYZ'
const LOWER = 'abcdefghijkmnopqrstuvwxyz'
const DIGITS = '23456789'
const SYMBOLS = '!@#$%&*-_+='
const ALL_CHARS = UPPER + LOWER + DIGITS + SYMBOLS

function randomChar(alphabet: string): string {
  const limit = 256 - (256 % alphabet.length)
  for (;;) {
    const byte = randomBytes(1)[0]!
    if (byte < limit)
      return alphabet[byte % alphabet.length]!
  }
}

/**
 * Generates a high-entropy, unambiguous temporary password containing at least
 * one uppercase letter, lowercase letter, digit, and symbol.
 */
export function generateTemporaryPassword(length = 20): string {
  const size = Math.max(16, length)
  const chars = [
    randomChar(UPPER),
    randomChar(LOWER),
    randomChar(DIGITS),
    randomChar(SYMBOLS),
  ]
  while (chars.length < size)
    chars.push(randomChar(ALL_CHARS))
  // Fisher-Yates shuffle using unbiased crypto random bytes.
  for (let i = chars.length - 1; i > 0; i--) {
    const limit = 256 - (256 % (i + 1))
    let r = 256
    while (r >= limit)
      r = randomBytes(1)[0]!
    const j = r % (i + 1)
    ;[chars[i], chars[j]] = [chars[j]!, chars[i]!]
  }
  return chars.join('')
}

export interface ProvisionSuperAdminInput {
  email: string
  name?: string
  password?: string
  requirePasswordChange?: boolean
  now?: Date
}

export interface ProvisionSuperAdminResult {
  userId: number
  email: string
  name: string
  created: boolean
  password: string
  passwordChangeRequired: boolean
}

/**
 * Creates or upgrades a verified Open Farming super-admin account
 * (`admin` in guard `web` + `super-admin` in guard `platform`) and marks
 * `password_change_required_at` so the holder must choose a personal password
 * on their next login before reaching any other page or API.
 */
export async function provisionSuperAdmin(input: ProvisionSuperAdminInput): Promise<ProvisionSuperAdminResult> {
  const email = String(input.email ?? '').trim().toLowerCase()
  if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    throw new Error(`Invalid email address: ${input.email}`)

  const localPart = email.split('@')[0] || 'Admin'
  const fallbackName = `${localPart.charAt(0).toUpperCase()}${localPart.slice(1)}`
  const requestedName = String(input.name ?? '').trim()
  const password = String(input.password ?? '').trim() || generateTemporaryPassword(20)
  const mustChange = input.requirePasswordChange !== false
  const now = input.now ?? new Date()
  const stamp = now.toISOString()
  const passwordHash = await makeHash(password)

  await db.unsafe(
    'INSERT OR IGNORE INTO roles(name, guard_name, created_at, updated_at) VALUES (\'admin\', \'web\', ?, ?)',
    [stamp, stamp],
  )

  const existing = await db.selectFrom('users')
    .select(['id', 'name', 'email_verified_at'])
    .where('email', '=', email)
    .executeTakeFirst() as { id?: unknown, name?: unknown, email_verified_at?: unknown } | undefined

  let userId: number
  let name: string
  let created = false

  if (existing?.id) {
    userId = Number(existing.id)
    const currentName = String(existing.name ?? '').trim()
    name = requestedName || currentName || fallbackName
    await db.updateTable('users')
      .set({
        name,
        password: passwordHash,
        email_verified_at: existing.email_verified_at ? String(existing.email_verified_at) : stamp,
        disabled_at: null,
        updated_at: stamp,
      } as never)
      .where('id', '=', userId)
      .execute()
  }
  else {
    name = requestedName || fallbackName
    const row = await db.insertInto('users')
      .values({
        name,
        email,
        password: passwordHash,
        email_verified_at: stamp,
        created_at: stamp,
        updated_at: stamp,
      } as never)
      .returning(['id'])
      .executeTakeFirstOrThrow() as { id: unknown }
    userId = Number(row.id)
    created = true
  }

  await assignRole({ id: userId }, 'admin', 'web')
  await grantSupportViewRole(userId, now)

  if (mustChange) {
    await requirePasswordChange(userId)
  }

  return {
    userId,
    email,
    name,
    created,
    password,
    passwordChangeRequired: mustChange,
  }
}
