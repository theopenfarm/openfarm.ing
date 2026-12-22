import type { DesktopConfig } from '@stacksjs/types'
import process from 'node:process'
import { NATIVE_COLLECTED_DATA } from '../app/Support/content/native-privacy'

const envVars = typeof Bun !== 'undefined' ? Bun.env : process.env

/**
 * Open Farming native desktop application (Craft AppKit + STX).
 *
 * - `macos`: Pure native Craft AppKit host (`resources/native/desktop/Main.stx`)
 *   for Pantry direct distribution, Mac App Store, and TestFlight (`ing.openfarm.app`).
 * - `webview`: Cross-platform Craft webview agent fallback.
 */
const config: DesktopConfig = {
  macos: {
    appName: 'Open Farming',
    bundleId: 'ing.openfarm.app',
    teamId: envVars.APPLE_TEAM_ID || '3JJRNQW6B7',
    version: (envVars.MACOS_APP_VERSION || '1.0.0').replace(/-.*$/, ''),
    buildNumber: envVars.APPLE_BUILD_NUMBER || '1',
    minimumSystemVersion: '13.0',
    category: 'public.app-category.productivity',
    url: envVars.OPENFARM_URL || 'https://openfarm.ing',
    nativeScreens: ['Main', 'Settings'],
    nativeScreensDir: 'resources/native/desktop',
    initialScreen: 'Main',
    ...(envVars.DESKTOP_DISTRIBUTION === 'app-store' || envVars.MACOS_NATIVE_AGENT === '0'
      ? {}
      : {
          agent: {
            entry: 'app/Desktop/NativeAgent.ts',
            appRoutes: false,
            port: 47911,
          },
        }),
    urlSchemes: ['openfarming'],
    window: {
      width: 1220,
      height: 780,
      minWidth: 920,
      minHeight: 580,
      titlebarStyle: 'transparent',
      trafficLights: [16, 16],
    },
    icon: 'resources/desktop/icon.png',
    sandbox: true,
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
  },
  webview: {
    appName: 'Open Farming',
    appId: 'ing.openfarm.desktop',
    version: '1.0.0',
    description: 'Autonomous drone scouting, field detections, flight scheduling, and herding control for farms.',
    homepage: 'https://openfarm.ing',
    icon: 'resources/desktop/icon.png',
    window: {
      title: 'Open Farming',
      width: 1280,
      height: 820,
      titlebarHidden: true,
      arguments: [
        '--frame-autosave',
        'openfarming-main',
        '--persistent-storage',
        '--no-web-chrome-controls',
        '--web-sidebar-material',
        '--web-sidebar-width',
        '220',
      ],
    },
    urlSchemes: ['openfarming'],
    macos: {
      bundleId: 'ing.openfarm.desktop',
      minimumSystemVersion: '15.0',
      category: 'public.app-category.productivity',
    },
    linux: {
      categories: ['Science', 'Utility'],
    },
  },
}

export default config
