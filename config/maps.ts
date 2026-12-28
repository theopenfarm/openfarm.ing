import type { MapsConfig } from '@stacksjs/types'
import process from 'node:process'

/**
 * Where addresses are looked up, for the pin on a farm's page.
 *
 * OpenStreetMap's own search needs no account and allows one request a second,
 * which the driver keeps to. It is asked by our server, and only when a farm
 * presses "find the address" or staff put a listing online. `MAPS_DRIVER`
 * picks another one. OpenStreetMap likes to know who asks: `MAPS_USER_AGENT`
 * says so, and without it only the kind of program is named.
 */
export default {
  driver: 'nominatim',
  language: 'de',
  drivers: {
    nominatim: { userAgent: process.env.MAPS_USER_AGENT || 'farm-directory/1.0' },
  },
} satisfies MapsConfig
