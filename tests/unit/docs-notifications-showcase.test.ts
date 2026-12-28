import { describe, expect, it } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { markdownToHtml } from '@stacksjs/bunpress'
import docsConfig from '../../config/docs'

const ROOT = resolve(import.meta.dir, '../..')

describe('BunPress notifications documentation showcase', () => {
  const guidePath = resolve(ROOT, 'docs/guide/notifications.md')
  const md = readFileSync(guidePath, 'utf8')

  it('enables BunPress message previews, code groups, badges, alerts, containers, and local search', () => {
    expect(docsConfig.search?.enabled).toBe(true)
    expect(docsConfig.markdown?.features?.messagePreviews).toBe(true)
    expect(docsConfig.markdown?.features?.codeGroups).toBe(true)
    expect(docsConfig.markdown?.features?.badges).toBe(true)
    expect(docsConfig.markdown?.features?.containers).toBe(true)
    expect(docsConfig.markdown?.features?.githubAlerts).toBe(true)
  })

  it('documents every AlertFacts kind, upkeep code, email template, orchard, team, contractor, and Live Activity event', () => {
    const alertKinds = [
      'incident',
      'finding',
      'duress',
      'halt',
      'lone_worker',
      'move_aborted',
      'move_overdue',
      'sensors_offline',
      'animals_missing',
      'upkeep',
      'frost',
    ]
    for (const kind of alertKinds)
      expect(md).toContain(`\`${kind}\``)

    const upkeepCodes = [
      'permit',
      'battery',
      'water',
      'device_key',
      'audit_chain',
      'vet_dates',
      'drone_silent',
      'drone_papers',
      'drone_held',
      'easa_occurrence',
      'gdpr_breach',
      'gdpr_dsar',
      'webhook_paused',
      'api_key',
    ]
    for (const code of upkeepCodes)
      expect(md).toContain(`\`${code}\``)

    const emailTemplates = readdirSync(resolve(ROOT, 'resources/emails')).filter(f => f.endsWith('.stx'))
    for (const tpl of emailTemplates) {
      const stem = tpl.replace(/\.stx$/, '')
      const hasMention = md.includes(tpl) || md.toLowerCase().includes(stem.replace(/-/g, ''))
      expect(hasMention, `docs/guide/notifications.md should document email template ${tpl}`).toBe(true)
    }

    for (const eventName of [
      'WeeklyHoldingDigest',
      'VisitBookingNotice',
      'tree.adopted',
      'tree.new_subscriber',
      'tree.journal_update',
      'tree.shipment_dispatched',
      'team.access_granted',
      'contractor.ticket_dispatched',
      'contractor.ticket_completed',
      'notification.test',
      'notification.created',
      'live_activity.updated',
      '/api/notifications/export',
      '/api/notifications/flush',
    ]) {
      expect(md).toContain(eventName)
    }

    // Zero em-dashes or separator en-dashes.
    expect(md).not.toMatch(/\u2014| \u2013 /)
  })

  it('links every email to where the guide shows it', () => {
    const shown = readFileSync(resolve(ROOT, 'docs/guide/emails.md'), 'utf8')
    const sections = new Set([...shown.matchAll(/^#{2,3} (.+)$/gm)].map(([, title]) => title!.toLowerCase().replace(/[^a-z0-9 -]/g, '').replace(/ /g, '-')))
    const links = [...md.matchAll(/\/guide\/emails#([a-z-]+)/g)].map(([, section]) => section!)
    expect(links.length).toBeGreaterThanOrEqual(25)
    expect(links.filter(section => !sections.has(section))).toEqual([])
    // Typed copies of the emails drifted from what was sent. The real ones have their own page.
    expect(md).not.toContain('```email')
  })

  it('renders sms, badge, alert, container, and code-group through BunPress markdownToHtml', async () => {
    const { html, frontmatter } = await markdownToHtml(md, resolve(ROOT, 'docs'))
    expect(frontmatter.title).toContain('Notifications')

    const smsCards = html.match(/class="bp-message bp-sms"/g) ?? []
    expect(smsCards.length).toBeGreaterThanOrEqual(1)

    expect(html).toContain('class="badge badge-danger"')
    expect(html).toContain('class="badge badge-warning"')
    expect(html).toContain('class="badge badge-tip"')
    expect(html).toContain('class="bp-sms-meta"')
    expect(html).toContain('code-group-tab')
  })
})
