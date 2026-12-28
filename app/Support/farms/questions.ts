import { randomUUID } from 'node:crypto'
import { db, sqliteWriteOptions } from '@stacksjs/database'
import { inTransaction } from '../transaction'
import { cleanText, publicPersonName } from './fields'
import { editablePageId, isRun, publicProfile } from './profiles'

/**
 * What visitors ask a farm. A question is between the two of them until the
 * farm answers, so nobody can put words on a farm's page that it has not seen.
 */

type Row = Record<string, unknown>
const text = (value: unknown): string => String(value ?? '')

/** Questions one person can have waiting at one farm. */
export const MAX_OPEN_QUESTIONS = 3
const SHOWN = 30

export interface AnsweredQuestion { id: number, body: string, answer: string, answeredAt: string }
export interface OwnQuestion { id: number, body: string, createdAt: string }
export interface FarmQuestionRecord extends AnsweredQuestion { person: string, createdAt: string }

/** Everybody's to read, the newest answer first. Who asked is not said. */
export async function answeredQuestions(profileId: number): Promise<AnsweredQuestion[]> {
  const rows = await db.selectFrom('farm_questions').select(['id', 'body', 'answer', 'answered_at']).where('farm_profile_id', '=', profileId).where('answered_at', 'is not', null).where('hidden_at', 'is', null).orderBy('answered_at', 'desc').orderBy('id', 'desc').limit(SHOWN).execute()
  return rows.map(row => ({ id: Number(row.id), body: text(row.body), answer: text(row.answer), answeredAt: text(row.answered_at) }))
}

/** One's own questions the farm has not answered. One it put aside still counts as waiting: nobody is told of that. */
export async function openQuestionsOf(profileId: number, userId: number): Promise<OwnQuestion[]> {
  const rows = await db.selectFrom('farm_questions').select(['id', 'body', 'created_at']).where('farm_profile_id', '=', profileId).where('user_id', '=', userId).where('answered_at', 'is', null).where('hidden_at', 'is', null).orderBy('id', 'asc').execute()
  return rows.map(row => ({ id: Number(row.id), body: text(row.body), createdAt: text(row.created_at) }))
}

/** Which of the answered questions somebody asked, so they can take them back. */
export async function answeredFor(profileId: number, userId: number): Promise<Set<number>> {
  const rows = await db.selectFrom('farm_questions').select(['id']).where('farm_profile_id', '=', profileId).where('user_id', '=', userId).where('answered_at', 'is not', null).execute()
  return new Set(rows.map(row => Number(row.id)))
}

export type AskOutcome = { ok: true, id: number, isNew: boolean } | { ok: false, reason: 'none' | 'unclaimed' | 'own' | 'invalid' | 'waiting' }

export async function askFarm(slug: unknown, userId: number, ownFarmIds: readonly number[], raw: unknown, now = new Date()): Promise<AskOutcome> {
  const profile = await publicProfile(slug)
  if (!profile)
    return { ok: false, reason: 'none' }
  if (!isRun(profile))
    return { ok: false, reason: 'unclaimed' }
  if (profile.farmId && ownFarmIds.includes(profile.farmId))
    return { ok: false, reason: 'own' }
  const body = cleanText(raw, 500)
  if (body.length < 8)
    return { ok: false, reason: 'invalid' }
  return inTransaction(async (): Promise<AskOutcome> => {
    const waiting = await openQuestionsOf(profile.id, userId)
    // Sent twice, asked once.
    const same = waiting.find(question => question.body === body)
    if (same)
      return { ok: true, id: same.id, isNew: false }
    if (waiting.length >= MAX_OPEN_QUESTIONS)
      return { ok: false, reason: 'waiting' }
    const at = now.toISOString()
    const row = await db.insertInto('farm_questions').values({ uuid: randomUUID(), farm_profile_id: profile.id, user_id: userId, body, created_at: at, updated_at: at }).returning(['id']).executeTakeFirstOrThrow()
    return { ok: true, id: Number(row.id), isNew: true }
  }, sqliteWriteOptions())
}

/** Take back one's own question, the answer with it. */
export async function removeQuestion(slug: unknown, questionId: number, userId: number): Promise<boolean> {
  const profile = await publicProfile(slug)
  return Boolean(profile && await db.deleteFrom('farm_questions').where('id', '=', questionId).where('farm_profile_id', '=', profile.id).where('user_id', '=', userId).returning(['id']).executeTakeFirst())
}

/** What people asked, for the farm: what waits for an answer first, and then what it answered. */
export async function questionsForFarm(profileId: number): Promise<{ open: FarmQuestionRecord[], answered: FarmQuestionRecord[] }> {
  const rows = await db.unsafe<Row>(`
    SELECT q.*, u.name AS person FROM farm_questions q LEFT JOIN users u ON u.id = q.user_id
    WHERE q.farm_profile_id = ? AND q.hidden_at IS NULL AND q.dismissed_at IS NULL
    ORDER BY q.answered_at IS NOT NULL, q.answered_at DESC, q.id LIMIT 100`, [profileId])
  const questions = rows.map(row => ({ id: Number(row.id), body: text(row.body), answer: text(row.answer), answeredAt: text(row.answered_at), person: publicPersonName(row.person), createdAt: text(row.created_at) }))
  return { open: questions.filter(question => !question.answeredAt), answered: questions.filter(question => question.answeredAt) }
}

export type AnswerOutcome = 'answered' | 'changed' | 'dismissed' | 'empty' | 'gone'

/** Answer a question, change the answer, or put the question aside, which takes it off the page. */
export async function answerQuestion(farmId: number, questionId: number, input: { answer: unknown } | { dismiss: true }, now = new Date()): Promise<AnswerOutcome> {
  const profileId = await editablePageId(farmId)
  if (!profileId)
    return 'gone'
  const at = now.toISOString()
  const answer = 'answer' in input ? cleanText(input.answer, 2000) : ''
  if ('answer' in input && !answer)
    return 'empty'
  return inTransaction(async (): Promise<AnswerOutcome> => {
    const row = await db.selectFrom('farm_questions').select(['answered_at']).where('id', '=', questionId).where('farm_profile_id', '=', profileId).where('hidden_at', 'is', null).where('dismissed_at', 'is', null).executeTakeFirst()
    if (!row)
      return 'gone'
    const change = 'dismiss' in input
      ? { answer: null, answered_at: null, dismissed_at: at }
      : { answer, answered_at: row.answered_at ?? at }
    await db.updateTable('farm_questions').set({ ...change, updated_at: at } as never).where('id', '=', questionId).execute()
    return 'dismiss' in input ? 'dismissed' : row.answered_at ? 'changed' : 'answered'
  }, sqliteWriteOptions())
}
