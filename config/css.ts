import type { CssOptions } from '@stacksjs/ts-css/engine'
import process from 'node:process'
import { selectPreflight } from '@stacksjs/ts-css/engine'

/**
 * ts-css (utility CSS) - content globs for STX views.
 *
 * @see https://github.com/stacksjs/ts-css
 */
export default {
  content: [
    './resources/views/**/*.{stx,html}',
    './resources/**/*.{stx,html}',
  ],
  // Our own caret on every dropdown: the browser's sits against the border whatever the padding is.
  preflights: [selectPreflight],
  minify: process.env.APP_ENV === 'production' || process.env.NODE_ENV === 'production',
} satisfies CssOptions
