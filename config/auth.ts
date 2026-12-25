import type { AuthConfig } from '@stacksjs/types'
import { env } from '@stacksjs/env'
import { isImpersonationAccountEligible, resolveImpersonationWorkspaceId } from '../app/Support/impersonation'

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
   * For native and API clients, which keep the token somewhere it can leak
   * (logs, proxies, app storage): a leaked one is usable for an hour, not a
   * month. They exchange the refresh token from sign-in at
   * `POST /api/auth/refresh`, which replaces both. A browser uses neither:
   * see `browserSession`.
   */
  tokenExpiry: env.AUTH_TOKEN_EXPIRY || 60 * 60 * 1000,

  /**
   * A browser's session is one HttpOnly cookie, out of reach of page scripts,
   * so it lasts through normal work: two weeks at most from sign-in, and it
   * ends sooner when left unused (`idleTimeout`). Signing out, changing the
   * password and "sign out other sessions" end it at once, and what matters
   * most asks for the password or code again anyway (`app/Support/step-up.ts`).
   */
  browserSession: {
    baselineLifetime: 14 * 24 * 60 * 60 * 1000,
    withRefreshToken: false,
  },

  /** Any session unused for this long ends (7 days). */
  idleTimeout: 7 * 24 * 60 * 60 * 1000,

  /** The longest a native or API client can keep refreshing before it must sign in again (30 days). */
  sessionLifetime: 30 * 24 * 60 * 60 * 1000,

  /**
   * Refresh-token expiry in milliseconds (default: 30 days). Each refresh
   * token works once; the exchange answers the next one.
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
   * address, so `SendSignUpEmail` mails the link straight away and the account page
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
    // Queued by the sign-up action, so the page answers a new address as fast as a known one.
    sendOnRegister: false,
  },

  /**
   * Changing the address from the account page. The link goes to the new
   * address and is served by `Actions/Account/AccountEmailConfirmAction`; the
   * old address is told once the change is made.
   */
  emailChange: {
    expire: 24 * 60,
    url: '/api/account/email/confirm/{token}',
  },

  /**
   * Stacks native audited support viewing ("View as user").
   *
   * Lets verified platform administrators (`super-admin` in guard `platform`)
   * inspect any eligible farmer, adopter, or demo farm account in strictly
   * read-only mode (`GET`-only, 15-minute revocable credential, hash-chained
   * audit log in `auth_privileged_audits`) without sharing passwords.
   */
  impersonation: {
    enabled: true,
    eligible: isImpersonationAccountEligible,
    workspaceId: resolveImpersonationWorkspaceId,
  },
} satisfies AuthConfig
