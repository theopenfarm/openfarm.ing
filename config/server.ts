import type { ServerConfig } from '@stacksjs/types'

/**
 * HTTP Server, Body-Size & Security Header Configuration.
 *
 * Caps incoming request bodies before the frontend proxy buffers them in RAM
 * (preventing unauthenticated 128 MB body OOMs against the 1400M cgroup),
 * hardens response headers, and disables caching on authenticated pages.
 */
export default {
  maxRequestBodySize: 1024 * 1024, // 1 MiB (well above the 256 KiB planning declaration limit)
  cache: {
    renders: true,
    renderVary: 'url',
    prewarm: false,
  },
  security: {
    hsts: true,
    crossOriginOpenerPolicy: 'same-origin',
    csp: {
      reportOnly: false,
      directives: {
        'default-src': ['\'self\''],
        'script-src': ['\'self\'', '\'unsafe-inline\'', 'https://analyticshq.org', 'https://static.cloudflareinsights.com'],
        'style-src': ['\'self\'', '\'unsafe-inline\''],
        'img-src': ['\'self\'', 'data:', 'blob:', 'https:'],
        'connect-src': ['\'self\'', 'https://analyticshq.org', 'https://cloudflareinsights.com'],
        'object-src': ['\'none\''],
        'base-uri': ['\'self\''],
        'form-action': ['\'self\''],
        'frame-ancestors': ['\'self\''],
        'report-uri': ['/api/security/csp-report'],
      },
    },
    permissionsPolicy: {
      'camera': '()',
      'microphone': '()',
      'geolocation': '()',
      'payment': '()',
      'usb': '()',
      'serial': '()',
      'hid': '()',
      'bluetooth': '()',
      'midi': '()',
      'browsing-topics': '()',
    },
  },
  headers: {
    '/dashboard': {
      'Cache-Control': 'private, no-store',
    },
    '/dashboard/**': {
      'Cache-Control': 'private, no-store',
    },
    '/de/dashboard': {
      'Cache-Control': 'private, no-store',
    },
    '/de/dashboard/**': {
      'Cache-Control': 'private, no-store',
    },
    '/nl/dashboard': {
      'Cache-Control': 'private, no-store',
    },
    '/nl/dashboard/**': {
      'Cache-Control': 'private, no-store',
    },
    '/account': {
      'Cache-Control': 'private, no-store',
    },
    '/account/**': {
      'Cache-Control': 'private, no-store',
    },
    '/de/account': {
      'Cache-Control': 'private, no-store',
    },
    '/de/account/**': {
      'Cache-Control': 'private, no-store',
    },
    '/nl/account': {
      'Cache-Control': 'private, no-store',
    },
    '/nl/account/**': {
      'Cache-Control': 'private, no-store',
    },
    '/login': {
      'Cache-Control': 'private, no-store',
    },
    '/de/login': {
      'Cache-Control': 'private, no-store',
    },
    '/nl/login': {
      'Cache-Control': 'private, no-store',
    },
    '/register': {
      'Cache-Control': 'private, no-store',
    },
    '/de/register': {
      'Cache-Control': 'private, no-store',
    },
    '/nl/register': {
      'Cache-Control': 'private, no-store',
    },
    '/forgot-password': {
      'Cache-Control': 'private, no-store',
    },
    '/de/forgot-password': {
      'Cache-Control': 'private, no-store',
    },
    '/nl/forgot-password': {
      'Cache-Control': 'private, no-store',
    },
    // The reset link carries the reset token and the address in its query string.
    '/reset-password': {
      'Cache-Control': 'private, no-store',
      'Referrer-Policy': 'no-referrer',
      'X-Robots-Tag': 'noindex, nofollow, noarchive',
    },
    '/de/reset-password': {
      'Cache-Control': 'private, no-store',
      'Referrer-Policy': 'no-referrer',
      'X-Robots-Tag': 'noindex, nofollow, noarchive',
    },
    '/nl/reset-password': {
      'Cache-Control': 'private, no-store',
      'Referrer-Policy': 'no-referrer',
      'X-Robots-Tag': 'noindex, nofollow, noarchive',
    },
    '/two-factor': {
      'Cache-Control': 'private, no-store',
    },
    '/two-factor/**': {
      'Cache-Control': 'private, no-store',
    },
    '/de/two-factor/**': {
      'Cache-Control': 'private, no-store',
    },
    '/nl/two-factor/**': {
      'Cache-Control': 'private, no-store',
    },
    '/booked': {
      'Cache-Control': 'private, no-store',
    },
    '/de/booked': {
      'Cache-Control': 'private, no-store',
    },
    '/nl/booked': {
      'Cache-Control': 'private, no-store',
    },
    '/subscribed': {
      'Cache-Control': 'private, no-store',
    },
    '/de/subscribed': {
      'Cache-Control': 'private, no-store',
    },
    '/nl/subscribed': {
      'Cache-Control': 'private, no-store',
    },
    // The double opt-in and unsubscribe pages carry a signed token in the
    // address: never cached, never sent on as a referrer, never indexed.
    '/subscribe/confirm': {
      'Cache-Control': 'private, no-store',
      'Referrer-Policy': 'no-referrer',
      'X-Robots-Tag': 'noindex, nofollow, noarchive',
    },
    '/de/subscribe/confirm': {
      'Cache-Control': 'private, no-store',
      'Referrer-Policy': 'no-referrer',
      'X-Robots-Tag': 'noindex, nofollow, noarchive',
    },
    '/nl/subscribe/confirm': {
      'Cache-Control': 'private, no-store',
      'Referrer-Policy': 'no-referrer',
      'X-Robots-Tag': 'noindex, nofollow, noarchive',
    },
    '/unsubscribe': {
      'Cache-Control': 'private, no-store',
      'Referrer-Policy': 'no-referrer',
      'X-Robots-Tag': 'noindex, nofollow, noarchive',
    },
    '/de/unsubscribe': {
      'Cache-Control': 'private, no-store',
      'Referrer-Policy': 'no-referrer',
      'X-Robots-Tag': 'noindex, nofollow, noarchive',
    },
    '/nl/unsubscribe': {
      'Cache-Control': 'private, no-store',
      'Referrer-Policy': 'no-referrer',
      'X-Robots-Tag': 'noindex, nofollow, noarchive',
    },
    '/api/**': {
      'Cache-Control': 'private, no-store',
      'Cross-Origin-Resource-Policy': 'same-origin',
    },
    '/rescue/**': {
      'Cache-Control': 'private, no-store, max-age=0',
      'Referrer-Policy': 'no-referrer',
      'X-Robots-Tag': 'noindex, nofollow, noarchive',
      'Cross-Origin-Resource-Policy': 'same-origin',
    },
    '/de/rescue/**': {
      'Cache-Control': 'private, no-store, max-age=0',
      'Referrer-Policy': 'no-referrer',
      'X-Robots-Tag': 'noindex, nofollow, noarchive',
      'Cross-Origin-Resource-Policy': 'same-origin',
    },
    '/nl/rescue/**': {
      'Cache-Control': 'private, no-store, max-age=0',
      'Referrer-Policy': 'no-referrer',
      'X-Robots-Tag': 'noindex, nofollow, noarchive',
      'Cross-Origin-Resource-Policy': 'same-origin',
    },
    '/emergency/**': {
      'Cache-Control': 'private, no-store, max-age=0',
      'Referrer-Policy': 'no-referrer',
      'X-Robots-Tag': 'noindex, nofollow, noarchive',
      'Cross-Origin-Resource-Policy': 'same-origin',
    },
    '/de/emergency/**': {
      'Cache-Control': 'private, no-store, max-age=0',
      'Referrer-Policy': 'no-referrer',
      'X-Robots-Tag': 'noindex, nofollow, noarchive',
      'Cross-Origin-Resource-Policy': 'same-origin',
    },
    '/nl/emergency/**': {
      'Cache-Control': 'private, no-store, max-age=0',
      'Referrer-Policy': 'no-referrer',
      'X-Robots-Tag': 'noindex, nofollow, noarchive',
      'Cross-Origin-Resource-Policy': 'same-origin',
    },
    '/site.css': {
      'Cache-Control': 'public, max-age=31536000, immutable',
    },
    '/console.css': {
      'Cache-Control': 'public, max-age=31536000, immutable',
    },
    '/playground.css': {
      'Cache-Control': 'public, max-age=31536000, immutable',
    },
    '/site-chrome.js': {
      'Cache-Control': 'public, max-age=31536000, immutable',
    },
    '/fonts/**': {
      'Cache-Control': 'public, max-age=31536000, immutable',
    },
    '/images/**': {
      'Cache-Control': 'public, max-age=86400, stale-while-revalidate=604800',
    },
  },
} satisfies ServerConfig
