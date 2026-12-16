export interface BlogConfig {
  subdomain: string
  title: string
  description: string
  postsPerPage: number
  enableComments: boolean
  enableRss: boolean
  enableSitemap: boolean
  enableSearch: boolean
  /** Short title used in the blog layout nav; defaults to `title`. */
  siteTitle?: string
  /** Fallback post author when frontmatter has none. */
  author?: string
  /** Canonical site origin for feed/sitemap URLs when no request origin exists. */
  url?: string
  nav?: { text: string, link: string }[]
  /** Which modes the blog theme toggle offers. */
  themes?: ('colored' | 'light' | 'dark')[]
  defaultTheme?: 'colored' | 'light' | 'dark'
  /** Raw HTML for the blog footer colophon line. */
  colophon?: string
  social: {
    twitter?: string
    github?: string
  }
  theme: {
    primaryColor: string
    logo?: string
  }
}

const config: BlogConfig = {
  subdomain: 'blog',
  title: 'Open Farming Field Notes',
  description: 'Engineering notes, seasonal field reports, and autonomy updates from Open Farming.',
  postsPerPage: 10,
  enableComments: false,
  enableRss: true,
  enableSitemap: true,
  enableSearch: true,
  siteTitle: 'Open Farming',
  author: 'Open Farming',
  url: 'https://openfarm.ing',
  nav: [
    { text: 'Home', link: '/' },
    { text: 'Docs', link: '/docs' },
    { text: 'Field Report', link: '/field-report' },
  ],
  themes: ['light', 'dark'],
  defaultTheme: 'light',
  colophon: 'Open Farming · <a href="/blog/feed.xml">RSS</a>',
  social: {
    github: 'theopenfarm',
  },
  theme: {
    primaryColor: '#2d5a3d',
    logo: '/images/logos/logo-transparent.svg',
  },
}

export default config
