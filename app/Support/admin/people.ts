import { db } from '@stacksjs/database'
import SendPasswordResetLink from '../../Jobs/SendPasswordResetLink'
import { savedAccountLocale } from '../account-preferences'
import { ADMIN_ROLES } from '../staff-access'
import { sendAdministratorPasswordLink } from '../staff-password-link'
import { likePattern, pageOf } from './lists'

/** Everybody with an account, for an administrator helping one of them. */

type Row = Record<string, unknown>
const text = (value: unknown): string => String(value ?? '')

export const PEOPLE_PAGE = '/dashboard/people'
const PER_PAGE = 30

export interface Person {
  id: number
  name: string
  email: string
  verified: boolean
  disabled: boolean
  administrator: boolean
  twoFactor: boolean
  passwordChangePending: boolean
  createdAt: string
  lastSignIn: string
  farms: string[]
}

export async function listPeople({ search = '', page = 1 }: { search?: string, page?: number } = {}): Promise<{ rows: Person[], total: number, page: number, pages: number }> {
  const like = likePattern(search)
  // An erased account keeps its row for the records that point at it, and is nobody any more.
  const where = `u.email NOT LIKE 'erased-%' AND (COALESCE(u.name, '') || ' ' || u.email) LIKE ? ESCAPE '\\'`
  const [count] = await db.unsafe<Row>(`SELECT COUNT(*) AS total FROM users u WHERE ${where}`, [like])
  const { total, current, pages, offset } = pageOf(Number(count?.total ?? 0), page, PER_PAGE)
  const rows = await db.unsafe<Row>(`
    SELECT u.id, u.name, u.email, u.email_verified_at, u.disabled_at, u.two_factor_enabled, u.password_change_required_at, u.created_at, u.last_login_at,
      EXISTS (SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = u.id AND r.guard_name = 'web' AND r.name IN (${ADMIN_ROLES.map(() => '?').join(', ')})) AS administrator
    FROM users u WHERE ${where} ORDER BY u.id DESC LIMIT ? OFFSET ?`, [...ADMIN_ROLES, like, PER_PAGE, offset])
  const farms = rows.length
    ? await db.unsafe<Row>(`SELECT user_id, name FROM farms WHERE deleted_at IS NULL AND user_id IN (${rows.map(() => '?').join(', ')}) ORDER BY id`, rows.map(row => Number(row.id)))
    : []
  return {
    rows: rows.map(row => ({
      id: Number(row.id),
      name: text(row.name),
      email: text(row.email),
      verified: Boolean(row.email_verified_at),
      disabled: Boolean(row.disabled_at),
      administrator: Boolean(row.administrator),
      twoFactor: Boolean(row.two_factor_enabled),
      passwordChangePending: Boolean(row.password_change_required_at),
      createdAt: text(row.created_at),
      lastSignIn: text(row.last_login_at),
      farms: farms.filter(farm => Number(farm.user_id) === Number(row.id)).map(farm => text(farm.name)),
    })),
    total,
    page: current,
    pages,
  }
}

/**
 * Email somebody a link to choose a password. An administrator gets the one
 * for a new account, which lasts two days; everybody else the same email as
 * from "Forgot your password?". What it says about an unknown id is for the
 * administrator who asked, and nobody else.
 */
export async function emailPasswordLink(userId: number): Promise<'sent' | 'wait' | 'gone'> {
  const person = await db.selectFrom('users').select(['email', 'disabled_at']).where('id', '=', userId).executeTakeFirst()
  const email = text(person?.email)
  if (!email || person?.disabled_at || email.startsWith('erased-'))
    return 'gone'
  const outcome = await sendAdministratorPasswordLink(email)
  if (outcome !== 'unknown')
    return outcome
  await SendPasswordResetLink.dispatch({ email, locale: await savedAccountLocale(userId) ?? 'en' })
  return 'sent'
}
