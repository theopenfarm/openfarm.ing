import type { BuddyBotConfig } from '@stacksjs/types'

export default {
  repository: {
    owner: 'theopenfarm',
    name: 'openfarm.ing',
    provider: 'github',
    // token: process.env.BUDDY_BOT_TOKEN,
  },
  dashboard: {
    enabled: true,
    title: 'Dependency Dashboard',
    // issueNumber: undefined, // Auto-generated
  },
  workflows: {
    enabled: true,
    outputDir: '.github/workflows',
    templates: {
      daily: true,
      weekly: true,
      monthly: true,
    },
    custom: [],
  },
  packages: {
    // The workflow passes --strategy itself (patch unless a manual run picks
    // another), so this only applies to a local `buddy-bot update`; keep the
    // two the same.
    strategy: 'patch',
    ignore: [],
    // The workspace manifests under storage/framework/ belong to the framework
    // scaffold and move with `stacks`, not one package at a time.
    ignorePaths: ['storage/framework/**'],
  },
  verbose: false,
} satisfies BuddyBotConfig
