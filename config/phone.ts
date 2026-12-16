import type { PhoneConfig } from '@stacksjs/types'
import { env } from '@stacksjs/env'

/**
 * **Phone Configuration**
 *
 * This configuration defines your phone/voice service options.
 * Powered by Amazon Connect for enterprise-grade telephony.
 */
export default {
  enabled: false,

  provider: 'connect',

  instance: {
    alias: env.CONNECT_INSTANCE_ALIAS || 'openfarming-phone',
    inboundCallsEnabled: false,
    outboundCallsEnabled: false,
  },

  phoneNumbers: [
    {
      type: 'TOLL_FREE',
      countryCode: 'DE',
      description: 'Open Farming operations line',
      notifyOnCall: [env.PHONE_NOTIFY_EMAIL || 'hello@openfarm.ing'],
    },
  ],

  notifications: {
    incomingCall: {
      enabled: false,
      channels: ['email'],
    },
    missedCall: {
      enabled: false,
      channels: ['email'],
    },
    voicemail: {
      enabled: false,
      channels: ['email'],
    },
  },

  voicemail: {
    enabled: false,
    transcription: false,
    maxDurationSeconds: 120,
    greeting: 'Thank you for calling Open Farming. Please leave a message after the tone and we will get back to you as soon as possible.',
  },

  forwarding: {
    enabled: false,
    rules: [],
  },

  businessHours: {
    timezone: 'Europe/Berlin',
    schedule: [
      { day: 'MONDAY', start: '08:00', end: '18:00' },
      { day: 'TUESDAY', start: '08:00', end: '18:00' },
      { day: 'WEDNESDAY', start: '08:00', end: '18:00' },
      { day: 'THURSDAY', start: '08:00', end: '18:00' },
      { day: 'FRIDAY', start: '08:00', end: '18:00' },
    ],
  },
} satisfies PhoneConfig
