import type { SignedInFarmer } from './session'
import { getTwoFactorState } from '@stacksjs/auth'
import { assignRole, createRole, findRole, removeRole } from '@stacksjs/auth/rbac'
import { db } from '@stacksjs/database'
import { log } from '@stacksjs/logging'
import { savedAccountLocale } from './account-preferences'
import { grantSupportViewRole, PLATFORM_GUARD, SUPPORT_VIEW_ROLE } from './impersonation'
import { createInboxNotification } from './notifications/inbox'
import { ADMIN_ROLES } from './staff-access'
import { fillPlaceholders, translationsFor } from './translations'

/**
 * How somebody becomes an administrator, and stops being one.
 *
 * An administrator invites an email address. Whoever holds an account with
 * that address, confirmed, and signs in to it with two factors can accept.
 * Nobody ever sets or sees somebody else's password.
 */
export const INVITATION_DAYS = 7
const MAX_OPEN_INVITATIONS = 20
export const STAFF_PAGE = '/dashboard/staff'
export const INVITATION_PAGE = '/account/admin-invitation'

type Row = Record<string, unknown>
type Person = Pick<SignedInFarmer, 'id' | 'email' | 'emailVerified'>

const roleSlots = ADMIN_ROLES.map(() => '?').join(', ')
const cleanEmail = (raw: unknown): string => String(raw ?? '').trim().toLowerCase()

export interface Administrator {
  id: number
  name: string
  email: string
  twoFactor: boolean
  superAdmin: boolean
  passwordChangePending: boolean
  lastSignIn: string | null
}

/** Everybody with an administrator role who can sign in, longest-standing account first. */
export async function listAdministrators(): Promise<Administrator[]> {
  const rows = await db.unsafe<Row>(`
    SELECT DISTINCT u.id, u.name, u.email, u.last_login_at, u.password_change_required_at,
      EXISTS (
        SELECT 1 FROM user_roles ur2 JOIN roles r2 ON r2.id = ur2.role_id
        WHERE ur2.user_id = u.id AND r2.guard_name = ? AND r2.name = ?
      ) AS super_admin
    FROM users u JOIN user_roles ur ON ur.user_id = u.id JOIN roles r ON r.id = ur.role_id
    WHERE r.name IN (${roleSlots}) AND r.guard_name = 'web' AND u.disabled_at IS NULL
    ORDER BY u.id`, [PLATFORM_GUARD, SUPPORT_VIEW_ROLE, ...ADMIN_ROLES])
  return await Promise.all(rows.map(async row => ({
    id: Number(row.id),
    name: String(row.name ?? ''),
    email: String(row.email ?? ''),
    twoFactor: (await getTwoFactorState(Number(row.id))).enabled,
    superAdmin: Boolean(row.super_admin),
    passwordChangePending: Boolean(row.password_change_required_at),
    lastSignIn: row.last_login_at ? String(row.last_login_at) : null,
  })))
}

/**
 * Whether somebody is an administrator right now. Roles are otherwise cached
 * for a short while, in which somebody just removed could invite themselves back.
 */
export async function isAdministratorNow(userId: number): Promise<boolean> {
  return (await listAdministrators()).some(admin => admin.id === userId)
}

export interface OpenInvitation {
  id: number
  email: string
  invitedBy: string
  expiresAt: string
}

const OPEN = 'accepted_at IS NULL AND withdrawn_at IS NULL AND expires_at > ?'

export async function openInvitations(now = new Date()): Promise<OpenInvitation[]> {
  const rows = await db.unsafe<Row>(`
    SELECT i.id, i.email, i.expires_at, u.email AS inviter
    FROM staff_invitations i LEFT JOIN users u ON u.id = i.invited_by
    WHERE ${OPEN} ORDER BY i.id`, [now.toISOString()])
  return rows.map(row => ({ id: Number(row.id), email: String(row.email), invitedBy: String(row.inviter ?? ''), expiresAt: String(row.expires_at) }))
}

/** The open invitation for an address, whoever asks. */
export async function invitationFor(email: string, now = new Date()): Promise<OpenInvitation | null> {
  const address = cleanEmail(email)
  return (await openInvitations(now)).find(invitation => invitation.email === address) ?? null
}

/** Invite an address. One that is invited already gets seven more days and the email again. */
export async function inviteAdministrator(rawEmail: unknown, invitedBy: number, now = new Date()): Promise<{ ok: true, id: number } | { ok: false, reason: 'email' | 'already' | 'limit' }> {
  const email = cleanEmail(rawEmail)
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    return { ok: false, reason: 'email' }
  if ((await listAdministrators()).some(admin => cleanEmail(admin.email) === email))
    return { ok: false, reason: 'already' }
  const stamp = now.toISOString()
  const expires_at = new Date(now.getTime() + INVITATION_DAYS * 86_400_000).toISOString()
  const open = await openInvitations(now)
  const known = open.find(invitation => invitation.email === email)
  if (known) {
    await db.updateTable('staff_invitations').set({ expires_at, invited_by: invitedBy, updated_at: stamp }).where('id', '=', known.id).execute()
    return { ok: true, id: known.id }
  }
  if (open.length >= MAX_OPEN_INVITATIONS)
    return { ok: false, reason: 'limit' }
  const row = await db.insertInto('staff_invitations')
    .values({ uuid: crypto.randomUUID(), email, invited_by: invitedBy, expires_at, created_at: stamp, updated_at: stamp })
    .returning(['id'])
    .executeTakeFirstOrThrow()
  return { ok: true, id: Number(row.id) }
}

export async function withdrawInvitation(id: number, now = new Date()): Promise<boolean> {
  const stamp = now.toISOString()
  const done = await db.unsafe<Row>(`UPDATE staff_invitations SET withdrawn_at = ?, updated_at = ? WHERE id = ? AND ${OPEN} RETURNING id`, [stamp, stamp, id, stamp])
  return done.length > 0
}

/** Accept the invitation for one's own address, and get the same access as every administrator. */
export async function acceptInvitation(person: Person, now = new Date()): Promise<'accepted' | 'unverified' | 'two_factor' | 'gone'> {
  if (!person.emailVerified)
    return 'unverified'
  const userId = Number(person.id)
  if (!(await getTwoFactorState(userId)).enabled)
    return 'two_factor'
  const stamp = now.toISOString()
  const taken = await db.unsafe<Row>(`UPDATE staff_invitations SET accepted_at = ?, accepted_by = ?, updated_at = ? WHERE email = ? AND ${OPEN} RETURNING id`, [stamp, userId, stamp, cleanEmail(person.email), stamp])
  if (taken.length === 0)
    return 'gone'
  try {
    if (!await findRole('admin', 'web'))
      await createRole('admin', 'web')
    await assignRole({ id: userId }, 'admin', 'web')
    await grantSupportViewRole(userId, now)
  }
  catch (error) {
    // Nothing was given, so the invitation stays good for another try.
    await db.updateTable('staff_invitations').set({ accepted_at: null, accepted_by: null }).where('id', '=', Number(taken[0]!.id)).execute()
    throw error
  }
  log.info(`[staff] user ${userId} accepted invitation ${Number(taken[0]!.id)} and is an administrator now`)
  return 'accepted'
}

/** Take every administrator role from somebody, and the open invitations they sent. Nobody removes themselves, so one administrator always stays. */
export async function removeAdministrator(userId: number, actorId: number, now = new Date()): Promise<'removed' | 'self' | 'gone'> {
  if (userId === actorId)
    return 'self'
  if (!await isAdministratorNow(userId))
    return 'gone'
  for (const role of ADMIN_ROLES)
    await removeRole({ id: userId }, role, 'web')
  await removeRole({ id: userId }, SUPPORT_VIEW_ROLE, PLATFORM_GUARD)
  const stamp = now.toISOString()
  await db.unsafe(`UPDATE staff_invitations SET withdrawn_at = ?, updated_at = ? WHERE invited_by = ? AND ${OPEN}`, [stamp, stamp, userId, stamp])
  log.info(`[staff] user ${actorId} took administrator access from user ${userId}`)
  return 'removed'
}

/** Tell the other administrators about a change, in their language. A failure is logged, never passed on. */
export async function tellAdministrators(what: 'joined' | 'removed', person: { id: number, email: string }, actorId: number): Promise<void> {
  try {
    for (const admin of await listAdministrators()) {
      if (admin.id === actorId || admin.id === person.id)
        continue
      const copy = translationsFor(await savedAccountLocale(admin.id) ?? 'en').staffAccess
      await createInboxNotification(admin.id, {
        type: `staff.${what}`,
        category: 'operations',
        severity: 'medium',
        title: fillPlaceholders(what === 'joined' ? copy.noticeJoined : copy.noticeRemoved, { person: person.email }),
        body: copy.noticeBody,
        farmId: null,
        farmName: '',
        href: STAFF_PAGE,
        sourceKey: `staff.${what}:${person.id}:${Date.now()}`,
      })
    }
  }
  catch (error) {
    log.warn(`[staff] the other administrators were not told: ${error instanceof Error ? error.message : String(error)}`)
  }
}
