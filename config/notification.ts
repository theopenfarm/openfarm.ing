import type { NotificationConfig } from '@stacksjs/types'
import { env } from '@stacksjs/env'

/**
 * **Notification Configuration**
 *
 * This configuration defines all of your notification options. Because Stacks is fully-typed,
 * you may hover any of the options below and the definitions will be provided. In case
 * you have any questions, feel free to reach out via Discord or GitHub Discussions.
 */
export default {
  default: 'email',

  /**
   * Who hears about a failed nightly backup or restore test, and about a
   * broken Key Transparency log (`ops:readiness`). `OPS_ALERT_EMAIL` takes one
   * address or several with commas; without it, alerts go to the address the
   * site already answers.
   */
  alerts: {
    email: env.OPS_ALERT_EMAIL || 'hello@openfarm.ing',
  },
} satisfies NotificationConfig
