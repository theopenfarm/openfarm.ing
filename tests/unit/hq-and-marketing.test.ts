import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { renderTemplate } from '@stacksjs/stx/render'
import analytics from '../../config/analytics'
import dashboard from '../../config/dashboard'
import logging from '../../config/logging'
import monitoring from '../../config/monitoring'
import services from '../../config/services'

const options = {
  partialsDir: resolve('resources/partials'),
  layoutsDir: resolve('resources/views/layouts'),
}

describe('HQ services configuration', () => {
  it('wires AnalyticsHQ, BugHQ, LogHQ, StatusHQ, and CommsHQ in config/services.ts', () => {
    expect(services.analyticshq.url).toBe('https://analyticshq.org')
    expect(services.bughq.url).toBe('https://bughq.org')
    expect(services.loghq.url).toBe('https://loghq.org')
    expect(services.statushq.url).toBe('https://statushq.org')
    expect(services.commshq.url).toBe('https://commshq.org')
  })

  it('configures AnalyticsHQ head injection, BugHQ monitoring, LogHQ logging, and dashboard HQ providers', () => {
    expect(analytics.driver).toBe('analyticshq')
    expect(analytics.injectHead).toBe(true)
    expect(analytics.environments).toContain('production')
    expect(monitoring.enabled).toBe(true)
    expect(monitoring.bughq?.host).toBe('https://bughq.org')
    expect(logging.loghq?.baseUrl).toBe('https://loghq.org')
    expect(dashboard.providers).toBeDefined()
  })
})

describe('Marketing coming-soon state and status banner removal', () => {
  it('omits the in-development status banner from the site layout', async () => {
    const html = await renderTemplate(resolve('resources/views/layouts/site.stx'), {
      context: { title: 'Open Farming', pagePath: '/' },
      options,
      processClientScripts: false,
      templateOnly: true,
    })
    expect(html).not.toContain('dev-status-banner')
    expect(html).not.toContain('implementationStatus')
    expect(html).not.toContain('/docs/features/#implementation-status')
  })

  it('renders coming-soon hero and closing waitlist email capture forms on the homepage', async () => {
    const html = await renderTemplate(resolve('resources/views/index.stx'), {
      context: {},
      options,
      processClientScripts: false,
      templateOnly: true,
    })
    expect(html).toContain('{t:home.comingSoonChip}')
    expect(html).toContain('id="subscribe-hero"')
    expect(html).toContain('id="subscribe-closing"')
    expect(html).toContain('action="/api/email/subscribe"')
    expect(html).toContain('data-analyticshq-event="waitlist_signup"')
    expect(html).not.toContain('dev-status-banner')
  })

  it('removes implementationStatus from EN, DE, and NL translations and keeps comingSoonChip in all locales', () => {
    for (const locale of ['en', 'de', 'nl']) {
      const data = JSON.parse(readFileSync(resolve(`resources/translations/${locale}.json`), 'utf8'))
      expect(data.implementationStatus).toBeUndefined()
      expect(typeof data.home?.comingSoonChip).toBe('string')
      expect(data.home.comingSoonChip.length).toBeGreaterThan(0)
      expect(typeof data.cta?.registerFarm).toBe('string')
    }
  })
})
