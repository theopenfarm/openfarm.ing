import { getTwoFactorState } from '@stacksjs/auth'
import { db } from '@stacksjs/database'
import { WAITING_VISIT } from './visit-requests'
import { listAdministrators } from '../staff-invitations'

/** What an administrator sees first: what waits for an answer, and how the site is doing. */

type Row = Record<string, unknown>

export const ADMIN_PAGE = '/dashboard/admin'

export interface AdminOverview {
  waiting: { visits: number, claims: number, listings: number, reports: number }
  figures: { accounts: number, newAccounts: number, farmPages: number, claimedPages: number, subscribers: number, holdings: number }
  /** Whether this administrator signs in with a second factor. */
  twoFactor: boolean
  /** Administrators, and how many of them have no second factor. */
  administrators: number
  withoutTwoFactor: number
}

const RECENT_DAYS = 30

export async function adminOverview(userId: number, now = new Date()): Promise<AdminOverview> {
  const since = new Date(now.getTime() - RECENT_DAYS * 86_400_000).toISOString()
  const [[row], administrators, own] = await Promise.all([
    db.unsafe<Row>(`SELECT
      (SELECT COUNT(*) FROM demo_requests r WHERE ${WAITING_VISIT}) AS visits,
      (SELECT COUNT(*) FROM farm_claims WHERE status = 'pending' AND method = 'review') AS claims,
      (SELECT COUNT(*) FROM farm_profiles WHERE status = 'pending') AS listings,
      (SELECT COUNT(*) FROM farm_reports WHERE status = 'open') AS reports,
      (SELECT COUNT(*) FROM users WHERE email NOT LIKE 'erased-%') AS accounts,
      (SELECT COUNT(*) FROM users WHERE email NOT LIKE 'erased-%' AND datetime(created_at) >= datetime(?)) AS new_accounts,
      (SELECT COUNT(*) FROM farm_profiles WHERE status = 'published') AS farm_pages,
      (SELECT COUNT(*) FROM farm_profiles WHERE status = 'published' AND farm_id IS NOT NULL AND source <> 'sample') AS claimed_pages,
      (SELECT COUNT(*) FROM subscribers WHERE status = 'subscribed') AS subscribers,
      (SELECT COUNT(*) FROM farms WHERE deleted_at IS NULL) AS holdings`, [since]),
    listAdministrators(),
    getTwoFactorState(userId),
  ])
  const figure = (key: string): number => Number(row?.[key] ?? 0)
  return {
    waiting: { visits: figure('visits'), claims: figure('claims'), listings: figure('listings'), reports: figure('reports') },
    figures: { accounts: figure('accounts'), newAccounts: figure('new_accounts'), farmPages: figure('farm_pages'), claimedPages: figure('claimed_pages'), subscribers: figure('subscribers'), holdings: figure('holdings') },
    twoFactor: own.enabled,
    administrators: administrators.length,
    withoutTwoFactor: administrators.filter(admin => !admin.twoFactor).length,
  }
}

/** Visit requests nobody has looked at, for the badge in the menu. */
export async function newVisitRequests(): Promise<number> {
  const [row] = await db.unsafe<Row>(`SELECT COUNT(*) AS total FROM demo_requests r WHERE ${WAITING_VISIT}`)
  return Number(row?.total ?? 0)
}
