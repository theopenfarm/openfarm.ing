import type { MobileConfig } from '@stacksjs/types'
import process from 'node:process'
import { NATIVE_COLLECTED_DATA } from '../app/Support/content/native-privacy'

const envVars = typeof Bun !== 'undefined' ? Bun.env : process.env
const mobileUrl = (envVars.MOBILE_URL || '').trim() || 'https://openfarm.ing'

const nativeScreens = {
  '/': 'Home',
  '/problems': 'Detections',
  '/fields': 'Fields',
  '/herding': 'Herding',
  '/security': 'Security',
  '/fleet': 'Fleet',
  '/briefing': 'Briefing',
  '/fire-pass': 'FirePass',
  '/more': 'More',
  '/settings': 'Settings',
} as const

// The everyday pages. Everything else is on the More screen. The app names
// them in the device's language once it runs (`nameTabs`).
const tabs = [
  { id: '/', title: 'My farm', symbol: 'house.fill' },
  { id: '/problems', title: 'Problems', symbol: 'exclamationmark.triangle.fill' },
  { id: '/fields', title: 'Fields', symbol: 'map.fill' },
  { id: '/security', title: 'Security', symbol: 'shield.fill' },
  { id: '/more', title: 'More', symbol: 'ellipsis.circle.fill' },
]

export default {
  ios: {
    appName: 'Open Farming',
    bundleId: envVars.IOS_BUNDLE_ID || 'ing.openfarm.app',
    version: (envVars.IOS_APP_VERSION || '1.0.0').replace(/-.*$/, ''),
    buildNumber: envVars.IOS_BUILD_NUMBER || '1',
    deploymentTarget: '16.0',
    teamId: envVars.APPLE_TEAM_ID || '3JJRNQW6B7',
    testFlightGroups: ['Team'],
    renderer: 'native',
    nativeScreensDir: 'resources/native/mobile',
    nativeScreens,
    tabs,
    url: mobileUrl,
    appearance: 'system',
    darkMode: true,
    backgroundColor: '#f3f5ef',
    backgroundColorDark: '#0c0f0b',
    tintColor: '#f0762f',
    appIcon: 'resources/desktop/icon.png',
    splash: {
      accent: '#f0762f',
      size: 96,
      shape: 'rounded',
    },
    orientations: ['portrait', 'portrait-upside-down', 'landscape-left', 'landscape-right'],
    urlSchemes: ['openfarming'],
    privacy: {
      tracking: false,
      collectedDataTypes: NATIVE_COLLECTED_DATA,
      accessedApiTypes: [
        {
          type: 'NSPrivacyAccessedAPICategoryUserDefaults',
          reasons: ['CA92.1'],
        },
      ],
    },
    capabilities: {
      haptics: true,
      share: true,
      secureStorage: true,
      clipboard: true,
      deepLinks: true,
    },
  },
  android: {
    appName: 'Open Farming',
    packageName: envVars.ANDROID_PACKAGE_NAME || 'ing.openfarm.app',
    version: (envVars.ANDROID_APP_VERSION || '1.0.0').replace(/-.*$/, ''),
    versionCode: Number(envVars.ANDROID_VERSION_CODE || '1') || 1,
    minSdk: 26,
    targetSdk: 35,
    renderer: 'native',
    nativeScreensDir: 'resources/native/mobile',
    nativeScreens,
    tabs,
    url: mobileUrl,
    appearance: 'system',
    darkMode: true,
    backgroundColor: '#f3f5ef',
    backgroundColorDark: '#0c0f0b',
    appIcon: 'resources/desktop/icon.png',
    splash: {
      accent: '#f0762f',
      size: 96,
      shape: 'rounded',
    },
    urlSchemes: ['openfarming'],
    capabilities: {
      haptics: true,
      share: true,
      secureStorage: true,
      clipboard: true,
      deepLinks: true,
    },
  },
} satisfies MobileConfig
