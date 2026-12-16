import type { LibraryConfig } from '@stacksjs/types'

/**
 * Library Configuration.
 *
 * Open Farming is deployed as an application rather than a published npm library.
 */
export default {
  name: 'openfarming',
  owner: '@theopenfarm',
  repository: 'theopenfarm/openfarm.ing',
  license: 'MIT',
  author: 'Open Farming',
  contributors: [],
  defaultLanguage: 'en',
  releaseable: false,

  webComponents: {
    name: 'openfarming-elements',
    description: 'Open Farming elements.',
    keywords: ['openfarming'],
    tags: [],
  },

  functions: {
    name: 'openfarming-fx',
    description: 'Open Farming functions.',
    keywords: ['openfarming'],
    shouldGenerateSourcemap: false,
    files: [],
  },
} satisfies LibraryConfig
