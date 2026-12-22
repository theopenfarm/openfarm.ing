/**
 * What boot-smoke.ts needs in its throwaway database: an account to sign in
 * with, and one job on each queue the production worker drains.
 */
import assert from 'node:assert/strict'
import process from 'node:process'
import { db } from '@stacksjs/database'
import { makeHash } from '@stacksjs/security'
import PurgeUnconfirmedSignups from '../../app/Jobs/PurgeUnconfirmedSignups'
import SendWelcomeEmail from '../../app/Jobs/SendWelcomeEmail'

const { BOOT_SMOKE_EMAIL: email, BOOT_SMOKE_PASSWORD: password } = process.env
assert(email && password, 'BOOT_SMOKE_EMAIL and BOOT_SMOKE_PASSWORD are required')

await db.insertInto('users').values({ name: 'Boot check', email, password: await makeHash(password) }).execute()
await SendWelcomeEmail.dispatch({ email, name: 'Boot check' })
await PurgeUnconfirmedSignups.dispatch()
process.exit(0)
