import type { AnalyticsConfig } from '@stacksjs/types'
import services from './services'

/**
 * **Analytics Configuration**
 *
 * Uses AnalyticsHQ for privacy-first, cookieless analytics in production and
 * staging. `injectHead: true` appends the script tag automatically on full
 * HTML responses outside the dashboard. An empty `ANALYTICSHQ_SITE_ID` emits
 * no tags.
 */
const rawSiteId = String(services.analyticshq.project || '').trim()
const siteId = rawSiteId === 'test-site' ? '' : rawSiteId

export default {
  driver: 'analyticshq',
  environments: ['production', 'staging'],
  injectHead: true,

  drivers: {
    analyticshq: {
      siteId,
      ...(services.analyticshq.url !== 'https://analyticshq.org'
        ? { scriptUrl: `${services.analyticshq.url.replace(/\/+$/, '')}/script.js` }
        : {}),
    },
  },
} satisfies AnalyticsConfig
