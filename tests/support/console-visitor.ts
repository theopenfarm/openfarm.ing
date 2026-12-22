import assert from 'node:assert/strict'
import { Auth, authCookieName } from '@stacksjs/auth'
import { db } from '@stacksjs/database'
import { serverResponse } from '@stacksjs/router'

const ORIGIN = 'http://localhost'

export interface Visitor { id: number, email: string, token: string }

const slugOf = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, '-')

/** An account with a live session, for a fixture on its own database. */
export async function visitor(email: string, options: { name?: string, verified?: boolean } = {}): Promise<Visitor> {
  const user = await db.insertInto('users').values({
    name: options.name ?? email.split('@')[0]!,
    email,
    password: 'not-a-production-password-1234',
    ...(options.verified === false ? {} : { email_verified_at: new Date().toISOString() }),
  } as any).returningAll().executeTakeFirst()
  assert(user?.id)
  const session = await Auth.loginUsingId(Number(user.id))
  assert(session)
  return { id: Number(user.id), email, token: String(session.token) }
}

/** A holding with its fields, owned by `owner`. */
export async function holding(owner: Visitor, name: string, fields: { name: string, hectares: number }[]): Promise<{ id: number, fields: number[] }> {
  const farm = await db.insertInto('farms').values({ user_id: owner.id, name, slug: slugOf(name), region: 'Bavaria', segment: 'arable', hectares: fields.reduce((sum, field) => sum + field.hectares, 0) } as any).returning(['id']).executeTakeFirst()
  assert(farm?.id)
  const ids: number[] = []
  for (const field of fields) {
    const row = await db.insertInto('fields').values({ farm_id: Number(farm.id), name: field.name, slug: slugOf(`${name} ${field.name}`), crop: 'Barley', hectares: field.hectares, status: 'active' } as any).returning(['id']).executeTakeFirst()
    ids.push(Number(row!.id))
  }
  return { id: Number(farm.id), fields: ids }
}

/** Submit a form the way a browser without JavaScript does; `json` asks for the JSON answer instead. */
export async function submit(path: string, values: Record<string, string | number>, options: { token?: string, json?: boolean, referer?: string, cookies?: string } = {}): Promise<Response> {
  const cookies = [options.token ? `${authCookieName()}=${options.token}` : '', options.cookies ?? ''].filter(Boolean).join('; ')
  const response = await serverResponse(new Request(`${ORIGIN}${path}`, {
    method: 'POST',
    headers: {
      'Accept': options.json ? 'application/json' : 'text/html',
      'Content-Type': 'application/x-www-form-urlencoded',
      'Origin': ORIGIN,
      'Sec-Fetch-Site': 'same-origin',
      ...(options.referer ? { Referer: `${ORIGIN}${options.referer}` } : {}),
      ...(cookies ? { Cookie: cookies } : {}),
    },
    body: new URLSearchParams(Object.fromEntries(Object.entries(values).map(([key, value]) => [key, String(value)]))),
  }))
  assert(response instanceof Response)
  return response
}

export async function read(path: string, token?: string): Promise<Response> {
  const response = await serverResponse(new Request(`${ORIGIN}${path}`, { headers: token ? { Cookie: `${authCookieName()}=${token}` } : {} }))
  assert(response instanceof Response)
  return response
}
