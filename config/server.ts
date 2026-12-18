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
    '/dashboard/**': {
      'Cache-Control': 'private, no-store',
    },
    '/de/dashboard/**': {
      'Cache-Control': 'private, no-store',
    },
    '/nl/dashboard/**': {
      'Cache-Control': 'private, no-store',
    },
    '/account/**': {
      'Cache-Control': 'private, no-store',
    },
    '/de/account/**': {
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
    '/api/**': {
      'Cache-Control': 'private, no-store',
    },
    '/site.css': {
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
