import type { AuthConfig } from '@stacksjs/types'
import { env } from '@stacksjs/env'

/**
 * **Authentication Configuration**
 *
 * This configuration defines all of your authentication options. Because Stacks is fully-typed,
 * you may hover any of the options below and the definitions will be provided. In case
 * you have any questions, feel free to reach out via Discord or GitHub Discussions.
 */
export default {
  enabled: true,

  /**
   * The authentication guard to use for your application.
   */
  default: 'api',

  /**
   * The authentication guards available for your application.
   */
  guards: {
    api: {
      driver: 'token',
      provider: 'users',
    },
  },

  /**
   * The authentication providers available for your application.
   */
  providers: {
    users: {
      driver: 'database',
      table: 'users',
    },
  },

  /**
   * The username field used for authentication.
   */
  username: env.AUTH_USERNAME_FIELD || 'email',

  /**
   * The password field used for authentication.
   */
  password: env.AUTH_PASSWORD_FIELD || 'password',

  /**
   * Access-token expiry in milliseconds (default: 1 hour).
   *
   * Access tokens are deliberately short-lived: a leaked bearer (logs,
   * proxy, browser storage) is then usable for an hour, not a month. The
   * paired refresh token (`refreshTokenExpiry`) carries the long-lived
   * session and is rotated on use, so UX is unaffected.
   */
  tokenExpiry: env.AUTH_TOKEN_EXPIRY || 60 * 60 * 1000,

  /**
   * Refresh-token expiry in milliseconds (default: 30 days). This is the
   * long-lived credential exchanged for fresh access tokens.
   */
  refreshTokenExpiry: env.AUTH_REFRESH_TOKEN_EXPIRY || 30 * 24 * 60 * 60 * 1000,

  /**
   * The token rotation time in hours (default: 24 hours).
   */
  tokenRotation: env.AUTH_TOKEN_ROTATION || 24,

  /**
   * The token abilities that are granted by default.
   */
  defaultAbilities: ['*'],

  /**
   * The token name used when creating new tokens.
   */
  defaultTokenName: 'auth-token',

  /**
   * Password reset configuration.
   */
  passwordReset: {
    /**
     * Token expiration time in minutes.
     * After this time, the reset link becomes invalid.
     *
     * @default 60
     */
    expire: env.AUTH_PASSWORD_RESET_EXPIRE || 60,

    /**
     * Throttle time in seconds between password reset requests.
     * Users must wait this long before requesting another reset email.
     *
     * @default 60
     */
    throttle: env.AUTH_PASSWORD_RESET_THROTTLE || 60,

    /**
     * Where the emailed link lands: the site's own reset page, which posts
     * to `/api/auth/password/reset`. The framework's default page is not
     * mounted here.
     */
    url: '/reset-password?token={token}&email={email}',
  },

  /**
   * Email verification for password accounts.
   *
   * A password sign-up proves nothing about the address it names, and three
   * things on this site lean on that address: the farmer's field-visit history
   * (`visitsFor`), delegated holding grants (`ownedFarmIds`) and linking a
   * Google or Apple sign-in onto the account. All three wait for a verified
   * address, so `register()` mails the link straight away and the account page
   * offers a resend until it is followed.
   *
   * The link is served by `Actions/Auth/VerifyEmailAction` under the API
   * prefix, and lands on the account page with the outcome in the query.
   */
  emailVerification: {
    /** Minutes a link stays valid: a farmer may only open the mail at night. */
    expire: 24 * 60,
    url: '/api/auth/verify-email/{id}/{token}',
    redirectTo: '/account',
    sendOnRegister: true,
  },
} satisfies AuthConfig
