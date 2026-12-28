import type { BunPressOptions } from '@stacksjs/bunpress'

/**
 * Open Farming's palette, over the theme's.
 *
 * The theme is a VitePress port and ships indigo, which sat badly beside a
 * page of screenshots of an orange product. Every value below is a token from
 * `public/site.css`, so the documentation and the thing it documents are the
 * same colour.
 *
 * The palette, light and dark variants, local font declarations and screenshot
 * styles share this application stylesheet. BunPress 0.2.43 also delivers
 * themeConfig colors, fonts, cssVars and css in static builds, including the
 * nested markdown.themeConfig form. See `docs/guide/deployment.md`.
 *
 * The theme keys off `--bp-*` variables and scopes dark mode to a `.dark`
 * class, so both blocks are written out here in full.
 */
const theme = `
:root {
  --bp-c-brand-1: #b34614;
  --bp-c-brand-2: #94380d;
  --bp-c-brand-3: #94380d;
  --bp-c-brand-soft: rgb(179 70 20 / 0.09);
  --bp-c-brand: #b34614;

  --bp-c-bg: #f3f5ef;
  --bp-c-bg-alt: #e8ede0;
  --bp-c-bg-soft: #e8ede0;
  --bp-c-bg-elv: #ffffff;

  --bp-c-border: #d5ddc9;
  --bp-c-divider: #e4e9db;
  --bp-c-gutter: #e4e9db;

  --bp-c-text-1: #10160d;
  --bp-c-text-2: #4c5745;
  --bp-c-text-3: #525d4a;

  --bp-c-tip-1: var(--bp-c-brand-1);
  --bp-c-tip-2: var(--bp-c-brand-2);
  --bp-c-tip-3: var(--bp-c-brand-3);
  --bp-c-tip-soft: var(--bp-c-brand-soft);
  --bp-c-note-1: var(--bp-c-brand-1);
  --bp-c-note-2: var(--bp-c-brand-2);
  --bp-c-note-3: var(--bp-c-brand-3);
  --bp-c-note-soft: var(--bp-c-brand-soft);

  --bp-font-family-base: 'Satoshi', system-ui, -apple-system, 'Segoe UI', sans-serif;
  --bp-font-family-mono: ui-monospace, SFMono-Regular, 'SF Mono', Menlo, Consolas, monospace;
}

.dark {
  --bp-c-brand-1: #f0762f;
  --bp-c-brand-2: #ff8b48;
  --bp-c-brand-3: #ff8b48;
  --bp-c-brand-soft: rgb(240 118 47 / 0.14);
  --bp-c-brand: #f0762f;

  --bp-c-bg: #0c0f0b;
  --bp-c-bg-alt: #11150f;
  --bp-c-bg-soft: #11150f;
  --bp-c-bg-elv: #151a13;

  --bp-c-border: #29321f;
  --bp-c-divider: #1f2619;
  --bp-c-gutter: #1f2619;

  --bp-c-text-1: #e9eee4;
  --bp-c-text-2: #a3b09a;
  --bp-c-text-3: #8e9b84;
}

.dark .BPButton-brand {
  color: #180a03 !important;
}

/*
 * Satoshi is the site's typeface, served from this project's own public/fonts.
 * The documentation build does not copy that directory, but the docs are on
 * the same origin as the site, so an absolute path reaches it.
 */
@font-face {
  font-family: 'Satoshi';
  src: url('/fonts/satoshi/Satoshi-Variable.e739aff9b4.woff2') format('woff2-variations'),
       url('/fonts/satoshi/Satoshi-Variable.e739aff9b4.woff2') format('woff2');
  font-weight: 300 900;
  font-style: normal;
  font-display: swap;
}

@font-face {
  font-family: 'Satoshi';
  src: url('/fonts/satoshi/Satoshi-VariableItalic.e7b4e0ec5f.woff2') format('woff2-variations'),
       url('/fonts/satoshi/Satoshi-VariableItalic.e7b4e0ec5f.woff2') format('woff2');
  font-weight: 300 900;
  font-style: italic;
  font-display: swap;
}

body,
.bp-doc {
  font-family: var(--bp-font-family-base);
}

/*
 * The screenshots are of a light interface on a light page. A border and a
 * radius stop them dissolving into it, and matter more in dark mode, where an
 * unbounded white rectangle is a flashbang.
 */
.bp-doc img {
  border: 1px solid var(--bp-c-divider);
  border-radius: 10px;
}

/*
 * BunPress message previews (email, email-html, sms) and inline badges styled
 * with Open Farming's terracotta accent and field-stone borders.
 */
.bp-doc .bp-message {
  border-color: var(--bp-c-border);
  border-radius: 12px;
  box-shadow: 0 1px 2px rgb(16 22 13 / 0.06);
}

.bp-doc .bp-email-button {
  background: var(--bp-c-brand-1);
  color: #ffffff !important;
  border-radius: 8px;
  font-weight: 600;
}

.dark .bp-doc .bp-email-button {
  color: #180a03 !important;
}

.bp-doc .bp-message-var {
  background: var(--bp-c-brand-soft);
  color: var(--bp-c-brand-1);
  border-radius: 5px;
  padding: 0.08rem 0.35rem;
  font-family: var(--bp-font-family-mono);
  font-size: 0.85em;
}

.dark .BPNavBarTitle-logo {
  content: url('/docs/images/logos/mark-dark.svg');
}

/* The page color of the emails themselves (resources/components/Email/MailLayout.stx). */
.bp-doc .bp-email-rendered {
  width: 100%;
  height: 860px;
  border: 0;
  background: #f3f5ef;
}

.dark .bp-doc .bp-email-rendered {
  background: #0c0f0b;
}

.bp-doc .bp-email-dots i {
  background: var(--bp-c-text-3);
  opacity: 0.35;
}

/* The email is the picture; its words stay one click away. */
.bp-doc .bp-email-copy > summary {
  color: var(--bp-c-text-2);
}

.bp-doc .badge {
  display: inline-flex;
  align-items: center;
  padding: 0.12rem 0.55rem;
  font-size: 0.74rem;
  font-weight: 600;
  line-height: 1.4;
  border-radius: 999px;
  vertical-align: middle;
}

.bp-doc .badge-tip {
  background: var(--bp-c-brand-soft);
  color: var(--bp-c-brand-1);
}

.bp-doc .badge-info {
  background: var(--bp-c-bg-soft);
  color: var(--bp-c-text-2);
}

.bp-doc .badge-warning {
  background: rgb(180 83 9 / 0.14);
  color: #9a3412;
}

.dark .bp-doc .badge-warning {
  color: #fdba74;
}

.bp-doc .badge-danger {
  background: rgb(153 27 27 / 0.14);
  color: #991b1b;
}

.dark .bp-doc .badge-danger {
  color: #fca5a5;
}
`

/**
 * Documentation, served at openfarm.ing/docs.
 *
 * bunpress renders `docsDir` into `<outDir>/.bunpress` and prefixes every
 * internal link and asset with the deploy path, so the pages are written for
 * `/docs` rather than for the site root. `config/cloud.ts` ships that rendered
 * directory as the `docs` static site; see the note there for why `root`
 * points inside `dist/docs`.
 *
 * The sidebar is the table of contents for the whole product: 21 capabilities,
 * 16 use cases across 5 segments, and the build guide. A capability added to
 * `app/Support/content/features.ts` needs a page here too - the dashboard
 * lists every marketed capability whether or not a farm has switched it on, so
 * an undocumented one becomes visible immediately.
 */
/** The site the docs sit under. Head links are absolute: bunpress puts `/docs` in front of every root-relative one. */
const SITE = 'https://openfarm.ing'

const config: BunPressOptions = {
  // Browser tabs and search results. The header says `siteTitle`.
  title: 'Open Farming Documentation',
  verbose: false,
  docsDir: './docs',
  outDir: './dist/docs',

  // The site's own icons, as its layout declares them.
  head: [
    ['link', { rel: 'icon', href: `${SITE}/favicon.ico`, sizes: 'any' }],
    ['link', { rel: 'icon', href: `${SITE}/favicon.svg`, type: 'image/svg+xml', media: '(prefers-color-scheme: light)' }],
    ['link', { rel: 'icon', href: `${SITE}/favicon-dark.svg`, type: 'image/svg+xml', media: '(prefers-color-scheme: dark)' }],
    ['link', { rel: 'apple-touch-icon', sizes: '180x180', href: `${SITE}/apple-touch-icon.png` }],
  ],

  nav: [
    { text: 'Guide', link: '/guide/introduction' },
    { text: 'Capabilities', link: '/features/' },
    { text: 'Use cases', link: '/use-cases/' },
    { text: 'Build', link: '/build/' },
    { text: 'Robotics', link: '/robotics/' },
    {
      text: 'More',
      mega: true,
      columns: 2,
      items: [
        { text: 'Notifications & alerts', link: '/guide/notifications', description: 'Push, Live Activities, SSE, quiet hours, and webhooks' },
        { text: 'Every email', link: '/guide/emails', description: 'Each email as it arrives, light and dark' },
        { text: 'Farm security', link: '/guide/farm-security', description: 'Modes, lone-worker timers, and deputy escalation' },
        { text: 'Cyber-physical security', link: '/guide/cyber-physical-security', description: 'Zero-trust edge hardware, SIEM, and GDPR governance' },
        { text: 'Compliance matrix', link: '/guide/regulatory-compliance', description: 'EU aviation, agronomy, and livestock rules mapped to code' },
        { text: 'HTTP API', link: '/guide/api', description: 'OpenAPI 3.1 endpoints, scopes, and TypeScript SDK' },
        { text: 'Costs', link: '/build/costs', description: '2026 EU/US hardware bills of materials' },
        { text: 'Robotics BOM', link: '/robotics/costs-and-bom', description: 'OFR-1 modular ground rover parts and pricing' },
        { text: 'Suppliers', link: '/build/suppliers', description: 'EU and US hardware sourcing directory' },
        { text: 'Regulation', link: '/build/regulation', description: 'EU drone flight categories and legal boundaries' },
        { text: 'openfarm.ing', link: 'https://openfarm.ing', description: 'Live farmer console and demonstration field' },
        { text: 'GitHub', link: 'https://github.com/theopenfarm/openfarm.ing', description: 'Source code, migrations, and issue tracker' },
      ],
      footer: {
        text: 'Open Notification Center',
        link: 'https://openfarm.ing/dashboard/notifications',
        note: 'Configure Web Push, email preferences, and Live Activities',
      },
    },
  ],

  search: {
    enabled: true,
    provider: 'local',
    placeholder: 'Search Open Farming docs...',
    keyboardShortcuts: true,
    maxResults: 12,
    options: {
      fuzzy: true,
      boost: {
        title: 3,
        headings: 2,
        content: 1,
      },
    },
    resultOptions: {
      showDescription: true,
      highlightMatches: true,
      showPath: true,
    },
  },

  markdown: {
    title: 'Open Farming Documentation',
    // Each page carries its own description in front matter; this is the
    // fallback for one that does not, and the share card every page uses.
    meta: {
      'description': 'How the Open Farming platform works, how each capability and prototype is built, and what the hardware costs.',
      'author': 'Open Farming',
      'og:image': `${SITE}/images/og/home.jpg`,
      'og:image:width': '1200',
      'og:image:height': '630',
      'og:image:alt': 'Open Farming documentation',
      'twitter:card': 'summary_large_image',
    },
    syntaxHighlightTheme: 'github-dark',
    css: theme,
    features: {
      inlineFormatting: true,
      containers: true,
      githubAlerts: true,
      codeBlocks: {
        lineHighlighting: true,
        lineNumbers: false,
        focus: true,
        diffs: true,
        errorWarningMarkers: true,
      },
      codeGroups: true,
      messagePreviews: true,
      customAnchors: true,
      badges: true,
      externalLinks: {
        autoTarget: true,
        autoRel: true,
        showIcon: false,
      },
      tables: {
        alignment: true,
        enhancedStyling: true,
        responsive: true,
      },
    },
    toc: {
      enabled: true,
      minDepth: 2,
      maxDepth: 3,
    },
    sidebar: {
      '/': [
        {
          text: 'Guide',
          collapsed: false,
          items: [
            { text: 'Introduction', link: '/guide/introduction' },
            { text: 'The interface', link: '/guide/interface' },
            { text: 'Quickstart', link: '/guide/quickstart' },
            { text: 'The farmer console', link: '/guide/dashboard' },
            { text: 'Farm pages', link: '/guide/farm-pages' },
            { text: 'Notifications & alerts', link: '/guide/notifications' },
            { text: 'Every email', link: '/guide/emails' },
            { text: 'The field map', link: '/guide/field-map' },
            { text: 'Agronomy & EU compliance', link: '/guide/agronomy-compliance' },
            { text: 'Regulatory compliance matrix', link: '/guide/regulatory-compliance' },
            { text: 'Farm and property security', link: '/guide/farm-security' },
            { text: 'Cyber-physical security', link: '/guide/cyber-physical-security' },
            { text: 'Integrations & team access', link: '/guide/integrations' },
            { text: 'Architecture', link: '/guide/architecture' },
            { text: 'Content model', link: '/guide/content' },
            { text: 'HTTP API', link: '/guide/api' },
            { text: 'Commands', link: '/guide/commands' },
            { text: 'Testing', link: '/guide/testing' },
            { text: 'Deployment', link: '/guide/deployment' },
            { text: 'Operations & backups', link: '/guide/operations' },
            { text: 'SQLite migration rehearsal', link: '/guide/migration-rehearsal' },
          ],
        },
        {
          text: 'Capabilities',
          collapsed: false,
          items: [
            { text: 'Overview', link: '/features/' },
            { text: 'Targeted weed control', link: '/features/targeted-weed-control' },
            { text: 'Early disease detection', link: '/features/plant-disease-detection' },
            { text: 'Automated pest monitoring', link: '/features/pest-monitoring' },
            { text: 'Precision fertilisation', link: '/features/precision-fertilisation' },
            { text: 'Irrigation analysis', link: '/features/irrigation-analysis' },
            { text: 'Yield forecasting', link: '/features/yield-forecasting' },
            { text: 'Automated field mapping', link: '/features/field-mapping' },
            { text: 'Wildlife detection', link: '/features/wildlife-rescue' },
            { text: 'Drone seeding', link: '/features/drone-seeding' },
            { text: 'Frost protection', link: '/features/frost-protection' },
            { text: 'Pollination support', link: '/features/pollination-support' },
            { text: 'Livestock and fences', link: '/features/livestock-and-fences' },
            { text: 'Automated herding', link: '/features/automated-herding' },
            { text: 'Non-lethal protection', link: '/features/non-lethal-protection' },
            { text: 'Perimeter and intruder detection', link: '/features/intruder-detection' },
            { text: 'Bird deterrence', link: '/features/bird-deterrence' },
            { text: 'Soil compaction', link: '/features/soil-compaction' },
            { text: 'Sustainability reporting', link: '/features/sustainability-dashboard' },
            { text: 'Flights as a service', link: '/features/drone-service' },
            { text: 'Autonomous drone network', link: '/features/autonomous-network' },
            { text: 'Field decision assistant', link: '/features/field-assistant' },
          ],
        },
        {
          text: 'Use cases',
          collapsed: false,
          items: [
            { text: 'Overview', link: '/use-cases/' },
            { text: 'Arable', link: '/use-cases/arable' },
            { text: 'Permanent crops', link: '/use-cases/permanent' },
            { text: 'Protected crops', link: '/use-cases/protected' },
            { text: 'Grassland and livestock', link: '/use-cases/livestock' },
            { text: 'Operators', link: '/use-cases/operators' },
          ],
        },
        {
          text: 'Build',
          collapsed: false,
          items: [
            { text: 'Overview', link: '/build/' },
            { text: 'Airframes', link: '/build/airframes' },
            { text: 'Sensors', link: '/build/sensors' },
            { text: 'Positioning', link: '/build/positioning' },
            { text: 'Compute', link: '/build/compute' },
            { text: 'Docks', link: '/build/docks' },
            { text: 'Payloads', link: '/build/payloads' },
            { text: 'Costs', link: '/build/costs' },
            { text: 'Suppliers', link: '/build/suppliers' },
            { text: 'Regulation', link: '/build/regulation' },
          ],
        },
        {
          text: 'Software stack',
          collapsed: false,
          items: [
            { text: 'Overview', link: '/build/software/' },
            { text: 'Flight stack', link: '/build/software/flight-stack' },
            { text: 'Ingest and photogrammetry', link: '/build/software/ingest' },
            { text: 'Perception models', link: '/build/software/perception' },
            { text: 'Prescriptions', link: '/build/software/prescriptions' },
            { text: 'Platform', link: '/build/software/platform' },
          ],
        },
        {
          text: 'Robotics',
          collapsed: false,
          items: [
            { text: 'Overview', link: '/robotics/' },
            { text: 'Chassis and powertrain', link: '/robotics/chassis' },
            { text: 'Modular toolheads', link: '/robotics/toolheads' },
            { text: 'Sensors and compute', link: '/robotics/sensors-and-compute' },
            { text: 'Safety and regulation', link: '/robotics/safety-and-regulation' },
            { text: 'Software stack', link: '/robotics/software-stack' },
            { text: 'Wiring and pinouts', link: '/robotics/wiring-and-pinouts' },
            { text: 'Configs and bring-up', link: '/robotics/configs-and-bringup' },
            { text: 'Costs and BOM', link: '/robotics/costs-and-bom' },
            { text: 'Prototype roadmap', link: '/robotics/roadmap' },
          ],
        },
      ],
    },

  },

  themeConfig: {
    // The site's mark (resources/partials/nav.stx). The stylesheet swaps in the dark one.
    logo: '/images/logos/mark.svg',
    siteTitle: 'Documentation',
    editLink: {
      pattern: 'https://github.com/theopenfarm/openfarm.ing/edit/main/docs/:path',
      text: 'Edit this page on GitHub',
    },
    lastUpdated: {
      text: 'Last updated',
    },
    footer: {
      message: 'Released under the MIT License.',
      copyright: 'Copyright 2026-present Open Farming',
    },
    socialLinks: [
      { icon: 'github', link: 'https://github.com/theopenfarm/openfarm.ing' },
    ],
  },

  sitemap: {
    enabled: true,
    baseUrl: 'https://openfarm.ing/docs',
  },

  robots: {
    enabled: true,
  },
}

export default config
