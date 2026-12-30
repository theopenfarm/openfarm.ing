import type { CloudConfig } from '@stacksjs/types'
import type { CloudConfig as TsCloudConfig } from '@stacksjs/ts-cloud'
import { env } from '@stacksjs/env'
import email from './email'

// Each atomic release owns its runtime. The shared server keeps its own Bun.
const appRuntime = './pantry/.bin/bun'
const installAppRuntime = 'bun node_modules/ts-pantry/dist/bin/cli.js install bun.sh@1.4.5 --install-dir pantry --quiet'
const activateAppRuntime = 'export PATH="$PWD/pantry/.bin:/usr/local/bin:/usr/bin:/bin"'
const checkAppRuntime = `${appRuntime} --eval 'if (Bun.version !== "1.4.5") throw new Error("Application requires Bun 1.4.5"); const child = Bun.spawnSync(["bun", "--version"], { stdout: "pipe", stderr: "pipe", timeout: 10000 }); if (child.exitCode !== 0 || child.stdout.toString().trim() !== "1.4.5") throw new Error("Application child commands require Bun 1.4.5"); console.log("Application Bun " + Bun.version + " including child commands")'`
const appRuntimePath = './pantry/.bin:/usr/local/bin:/usr/bin:/bin'
// Inside the release, relative to it as every path here is, so the herding
// runs the deploy stores are always the ones this release's code computed.
const herdingRunsDir = 'storage/framework/runtime/herding-runs'
// The gateway and the app's own /api proxy both connect from this machine.
const gatewayAddresses = '127.0.0.1,::1'

/**
 * Stacks Cloud Configuration
 *
 * This file defines your cloud infrastructure configuration for Stacks.
 * Supports both server mode (Forge-style) and serverless mode (Vapor-style).
 *
 * There is one environment, production, deployed from `main` (see
 * .github/scripts/deploy/resolve-target.ts). There is no staging box.
 *
 * @see https://github.com/stacksjs/ts-cloud
 */

// ts-cloud configuration for deployment
export const tsCloud: TsCloudConfig = {
  /**
   * Project configuration
   */
  project: {
    name: 'openfarming',
    slug: 'openfarming',
    region: 'eu-central-1', // Default AWS region
  },

  /**
   * Where ts-cloud keeps its machine-local state: the dashboard credentials
   * and session key, the auth encryption key, the control-plane database, the
   * staged dashboard release, cached templates. Stacks keeps every
   * runtime-owned directory under storage/ rather than a `.ts-cloud` in the
   * project root - see `cloudStatePath()` in @stacksjs/path, which also
   * exports this as TS_CLOUD_STATE_DIR for processes that never read a config.
   *
   * This is also where the drivers already record the provisioned box
   * (`storage/cloud/state/<stack>.json`), so all cloud state now sits together.
   */
  stateDir: 'storage/cloud',

  // This project does NOT own a server. It attaches to the shared Hetzner box
  // owned by the `stacks` project: the deploy targets `stacks-production-app`,
  // ships only the sites below, and adds an additive rpx gateway fragment at
  // /etc/rpx/sites.d/openfarming.json. The owner keeps managing the box, the
  // firewall and TLS.
  cloud: {
    provider: 'hetzner',
    attachTo: 'stacks',
  },

  /**
   * Deployment Mode
   *
   * - 'server': a long-running Bun process on a server (used here)
   * - 'serverless': containers plus static sites on AWS (not used here)
   */
  mode: 'server',

  /**
   * Environment configurations
   * Each environment can have its own settings
   *
   * Note: Deployment mode is automatically determined by your infrastructure configuration.
   * Simply define the resources you need below (functions, servers, storage, etc.) and
   * ts-cloud will deploy them accordingly. You can mix and match any resources.
   */
  environments: {
    production: {
      type: 'production',
      // Branch that deploys here (main = prod). `domainPrefix` is omitted, so
      // production sites keep their bare apex domains.
      deployBranch: 'main',
      region: 'eu-central-1',
      variables: {
        NODE_ENV: 'production',
        LOG_LEVEL: 'info',
      },
    },
  },

  /**
   * Infrastructure configuration
   * Define your cloud resources here
   */
  infrastructure: {
    /**
     * Compute Configuration
     *
     * This project attaches to the shared Hetzner box (`cloud.attachTo`), so
     * these settings describe that box: its size, disk, firewall ports, swap
     * and the rpx reverse proxy, which issues TLS certificates on demand.
     * There is no load balancer, container fleet, S3 bucket or SQS queue:
     * TLS ends at rpx behind Cloudflare, and jobs run on the database queue.
     */
    compute: {
      instances: 1,
      size: 'small', // Provider-agnostic: 'nano', 'micro', 'small', 'medium', 'large', 'xlarge', '2xlarge' (small = 2GB RAM, needed for bun install)
      disk: {
        size: 20,
        type: 'ssd', // Provider-agnostic: 'standard', 'ssd', 'premium'
        encrypted: true,
      },
      // This shared box also hosts mail.stacksjs.com. Hetzner firewalls are
      // reconciled to this declaration on every deploy, so omitting these
      // ports silently removes public mail access even while mail.service is
      // healthy. Keep the mail and DAV listeners explicit and source-owned.
      firewall: {
        enabled: true,
        allowedPorts: [25, 143, 465, 587, 993, 8008, 8443],
      },
      // Deploy-time Bun installs can briefly exceed physical headroom on this
      // shared host. Low-swappiness swap prevents a box-wide OOM cascade.
      swapGb: 2,
      webServer: 'rpx',
      proxy: {
        engine: 'rpx',
        onDemandTls: true,
        onDemandTlsEmail: env.LETSENCRYPT_EMAIL || 'hello@openfarm.ing',
        // rpx normally stays below 100M. Contain abnormal growth in its own
        // cgroup so it cannot compete with the mail server for the last RAM.
        memoryHigh: '512M',
        memoryMax: '768M',
      },
    },

    /**
     * Server Definitions
     * Empty: the box comes from `cloud.attachTo`, not from this project.
     */
    servers: {} as NonNullable<TsCloudConfig['infrastructure']>['servers'],

    /**
     * DNS Configuration
     *
     * openfarm.ing is registered at Porkbun and served by Cloudflare
     * nameservers with orange-cloud proxying on the apex and www. Declaring
     * `provider: 'cloudflare'` with `registrar.proxied` lets `buddy deploy`
     * reconcile DNS and mail records in the authoritative Cloudflare zone,
     * enforce Full (strict) TLS, and automatically purge the Cloudflare edge
     * cache on every deploy via Stacks' native `purgeCloudflareDnsCache`.
     */
    dns: {
      provider: 'cloudflare',
      domain: env.APP_DOMAIN || 'openfarm.ing',
      registrar: {
        provider: 'porkbun',
        proxied: ['openfarm.ing', 'www.openfarm.ing'],
      },
      zone: {
        ssl: 'strict',
      },
    },

    /**
     * Functions Configuration (optional)
     * Lambda functions for specific serverless workloads
     *
     * Note: Stacks uses Bun-based routing (./routes) for APIs, not Lambda functions.
     * Only add functions here for specific use cases like:
     * - Background job processing
     * - Event-driven tasks
     * - Image processing
     * - Scheduled tasks
     */
    functions: {},

    /**
     * Database Configuration (optional)
     */
    databases: {},

    /**
     * CDN Configuration
     * CloudFront distribution for global content delivery
     */
    cdn: {},

    /**
     * Monitoring Configuration (optional)
     */
    monitoring: {},
  },

  /**
   * Sites Configuration (optional)
   * For multi-site deployments
   *
   * Site kinds (resolved by ts-cloud's `resolveSiteKind`):
   *  - `server` + `start`  → server-app  (systemd service behind the reverse proxy)
   *  - `server` + no `start` (has `root`) → server-static (built locally, shipped
   *    to `/var/www/<siteName>`, served by the reverse proxy's `file_server`)
   *  - `bucket`            → upload built `root` to object storage + CDN
   *
   * This project defines four: `main` (the stx app server at `/`), `api` (the
   * loopback API it proxies to), `docs` (server-static, the bunpress build
   * served at `/docs`) and `www` (a redirect to the apex). `buddy deploy`'s
   * Hetzner path (`deployAllComputeSites`) builds each static site's `root`,
   * tars it and ships it to the box. The root is served by `main`; do not add
   * a second static `/` site for openfarm.ing or it will compete with the app.
   */
  /**
   * ts-cloud prefixes each site directory with the project slug on a shared
   * box (`/var/www/openfarming-main`), so the keys stay plain and cannot
   * collide with the owner's or another tenant's.
   *
   * Ports 3060/3068 are picked clear of every tenant already on this box
   * (stacks 3000/3008, adblock 3010, analyticshq 3024/3025, training
   * 3032/3033, chrisbreuer 3040/3048, wildloop 3049/3050). Both services bind
   * loopback and are reachable only through the rpx gateway.
   *
   * Entry points are `node_modules/@stacksjs/*` paths rather than the vendored
   * `storage/framework/core/*` ones the owner uses: this project runs on the
   * published packages (see `buddy unpublish:core --all`), so the vendored
   * directory does not exist here.
   */
  sites: {
    // The stx app server (`buddy serve`): renders the views and proxies /api
    // to the loopback API service below. The sqlite database lives OUTSIDE the
    // atomic release directories (/var/lib/openfarming) so the catalog and any
    // enquiries survive a deploy; preStart migrates and seeds it in place.
    main: {
      root: '.',
      exclude: ['cloud/drone-worker'],
      path: '/',
      domain: 'openfarm.ing',
      // Native ts-cloud resolves this release-local executable for systemd.
      start: `${appRuntime} storage/framework/runtime/production/serve.js`,
      // One scheduler owns app/Scheduler.ts for both main and API.
      scheduler: true,
      // One worker drains both sites' shared SQLite queues.
      queues: [{ connection: 'database', queue: 'emails,default' }],
      backgroundBun: 'pantry/.bin/bun',
      port: 3060,
      /*
       * This site's share of a shared box.
       *
       * 512M/768M was measured when this served stx views out of SQLite and
       * sat around 280 MB. It no longer does: the herding playground computes
       * and caches six simulations, and startup peaks well above 512M before
       * settling near 200M. That is not a leak, it is what the app now is.
       *
       * Living at the soft limit is the dangerous part, and it is worth being
       * precise about why. `memoryHigh` does not kill - it throttles, and a
       * thread throttled in `mem_cgroup_handle_over_high` goes into
       * uninterruptible sleep. It cannot then answer a request, and it cannot
       * answer SIGTERM either, so systemd waits out `stopTimeout` before
       * escalating while the replacement starts into a slice that is already
       * over budget. The site was down twice this way.
       *
       * 1G/1.4G restores headroom for the startup peak while staying well
       * under ts-cloud's own 2G default - and under the `MemoryHigh=2G`
       * drop-in every other tenant on this box already carries. This site was
       * the only one running on a self-imposed ceiling a quarter that size,
       * which is why it was the only one that fell over when the box filled.
       */
      memoryHigh: '1G',
      memoryMax: '1400M',
      /*
       * How long systemd waits for SIGTERM before SIGKILL.
       *
       * systemd's default is 90 seconds, written for a worker that drains.
       * This is a stateless HTTP server with nothing to finish, so the only
       * thing 90 seconds buys is a deploy that waits a minute and a half for a
       * process that is never going to answer - and, worse, starts its
       * replacement inside the same over-budget slice while it waits. Ten
       * seconds is longer than a healthy stop needs and short enough that a
       * wedged one is cleared before the next release lands on top of it.
       */
      stopTimeout: '10s',
      healthCheck: {
        path: '/',
      },
      // Runs after the repo and the resolved production env are in place and
      // before the systemd service starts. Migrate runs ONLY here: the API
      // site shares the same SQLite file, so migrating from both would put two
      // writers on one file. `catalog:sync` restores the reserved demo records
      // with stable identities, preserves published imagery metadata, and
      // refuses customer-owned identifier conflicts before changing the catalog.
      // It is deliberately
      // NOT `|| true`, because a deploy that silently ships an empty catalog
      // is worse than one that fails loudly.
      preStart: [
        'bun install --frozen-lockfile',
        installAppRuntime,
        activateAppRuntime,
        checkAppRuntime,
        // Refuse a release the service would refuse to boot (a missing or
        // short APP_KEY, a missing signing key) before it touches the database.
        `${appRuntime} cloud/check-production-posture.ts`,
        `${appRuntime} node_modules/@stacksjs/buddy/dist/cli.js site:discovery`,
        // Everything that can fail without touching the database runs first:
        // both server bundles and the herding runs. Only then the snapshot,
        // its verification and the steps that change the live database, so a
        // release that breaks while building never leaves it migrated.
        'mkdir -p storage/framework/runtime/production',
        `${appRuntime} build --production --target=bun --packages=external app/ProductionServer.ts --outdir storage/framework/runtime/production --entry-naming serve.js`,
        // The api site builds this bundle again in its own release; compiling
        // it here as well means a source that cannot build stops the deploy
        // before the migration rather than after it.
        `${appRuntime} build --production --target=bun --packages=external app/ProductionApiServer.ts --outdir storage/framework/runtime/api-preflight --entry-naming api.js`,
        'rm -rf storage/framework/runtime/api-preflight',
        // Simulates the herding playground's built-in scenarios in this
        // process, before the server starts, into the release itself; the
        // server reads them through OPENFARM_HERDING_RUNS_DIR below. Doing the
        // same inside the running server is what wedged it in 26883d6.
        `${appRuntime} node_modules/@stacksjs/buddy/dist/cli.js herding:precompute --dir ${herdingRunsDir}`,
        'mkdir -p /var/lib/openfarming /var/lib/openfarming/backups',
        // A snapshot holds every account and farm record, so nobody else on the
        // box may read one. New ones are created that way below.
        'find /var/lib/openfarming/backups -maxdepth 1 -type f -name "pre-deploy-*" -exec chmod 600 {} +',
        // The newest 14 stay, and none for longer than 30 days: a deleted
        // account must not live on in old copies.
        // A snapshot that fills the disk would stop the live site from writing.
        `if [ -f /var/lib/openfarming/stacks.sqlite ]; then ${appRuntime} cloud/check-backup-space.ts; fi`,
        'if [ -f /var/lib/openfarming/stacks.sqlite ]; then if command -v sqlite3 >/dev/null 2>&1; then BACKUP="/var/lib/openfarming/backups/pre-deploy-$(date -u +%Y%m%dT%H%M%SZ).sqlite"; (umask 077 && sqlite3 -cmd ".timeout 5000" /var/lib/openfarming/stacks.sqlite ".backup \'$BACKUP\'") && (sha256sum "$BACKUP" > "$BACKUP.sha256" 2>/dev/null || shasum -a 256 "$BACKUP" > "$BACKUP.sha256") && ls -1t /var/lib/openfarming/backups/pre-deploy-*.sqlite 2>/dev/null | tail -n +15 | while read -r stale; do rm -f "$stale" "$stale.sha256"; done && find /var/lib/openfarming/backups -maxdepth 1 -type f -name "pre-deploy-*" -mtime +30 ! -name "$(basename "$BACKUP")*" -exec rm -f {} +; else echo "sqlite3 binary missing; aborting pre-deploy backup" >&2; exit 1; fi; fi',
        // Prove the snapshot restores (checksum, integrity, foreign keys)
        // before anything is changed that it would have to undo.
        `if [ -f /var/lib/openfarming/stacks.sqlite ]; then ${appRuntime} node_modules/@stacksjs/buddy/dist/cli.js db:verify-snapshot; fi`,
        // The documented pre-deploy gate: production posture, the Key
        // Transparency logs and security.txt, against the live database.
        // Opening the operational store may write to it, so this runs once the
        // snapshot is proven; a first deploy has no database to read yet.
        `if [ -f /var/lib/openfarming/stacks.sqlite ]; then ${appRuntime} node_modules/@stacksjs/buddy/dist/cli.js ops:readiness; fi`,
        `${appRuntime} node_modules/@stacksjs/buddy/dist/cli.js migrate`,
        `${appRuntime} node_modules/@stacksjs/buddy/dist/cli.js queue:table`,
        `${appRuntime} node_modules/@stacksjs/buddy/dist/cli.js catalog:sync`,
        `${appRuntime} node_modules/@stacksjs/buddy/dist/cli.js demo:fill`,
      ],
      env: {
        PATH: appRuntimePath,
        HOST: '127.0.0.1',
        APP_ENV: 'production',
        NODE_ENV: 'production',
        APP_NAME: 'Open Farming',
        APP_URL: 'https://openfarm.ing',
        APP_KEY: env.APP_KEY || '',
        STRIPE_SECRET_KEY: env.STRIPE_SECRET_KEY || '',
        STRIPE_WEBHOOK_SECRET: process.env.STRIPE_WEBHOOK_SECRET || '',
        QUEUE_DRIVER: 'database',
        PORT_API: '3068',
        OPENFARM_HERDING_RUNS_DIR: herdingRunsDir,
        DB_CONNECTION: 'sqlite',
        DB_DATABASE_PATH: '/var/lib/openfarming/stacks.sqlite',
        // The scheduler's nightly dumps: beside the database, never inside a
        // release folder the deploy rotates away.
        DB_BACKUP_DIR: '/var/lib/openfarming/backups/nightly',
        TRUSTED_PROXY_IPS: gatewayAddresses,
        DB_QUERY_LOGGING_ENABLED: 'false',
      },
    },

    // API (bun-router). Intentionally NO `domain`/`path`: the rpx gateway
    // skips domain-less sites, so this stays loopback-only and is reached
    // exclusively through the app's same-origin /api proxy.
    api: {
      root: '.',
      start: `${appRuntime} storage/framework/runtime/production/api.js`,
      port: 3068,
      // The API is the same runtime serving JSON, planning previews and
      // survey downloads, so it carries the same headroom as `main`.
      memoryHigh: '1G',
      memoryMax: '1400M',
      stopTimeout: '15s',
      healthCheck: {
        path: '/api/health/ready',
      },
      preStart: [
        'bun install --frozen-lockfile',
        installAppRuntime,
        activateAppRuntime,
        checkAppRuntime,
        `${appRuntime} cloud/check-production-posture.ts`,
        'mkdir -p storage/framework/runtime/production',
        `${appRuntime} build --production --target=bun --packages=external app/ProductionApiServer.ts --outdir storage/framework/runtime/production --entry-naming api.js`,
        `${appRuntime} cloud/qualify-planning-worker.ts`,
        // The API answers for the playground's robustness proofs, each of which
        // is seconds of simulation; stored here as `main` stores its runs.
        `${appRuntime} node_modules/@stacksjs/buddy/dist/cli.js herding:precompute --robustness --dir ${herdingRunsDir}`,
      ],
      env: {
        PATH: appRuntimePath,
        FARM_DRONE_WORKER_BUNDLE: '1',
        HOST: '127.0.0.1',
        APP_ENV: 'production',
        NODE_ENV: 'production',
        APP_NAME: 'Open Farming',
        APP_URL: 'https://openfarm.ing',
        APP_KEY: env.APP_KEY || '',
        STRIPE_SECRET_KEY: env.STRIPE_SECRET_KEY || '',
        STRIPE_WEBHOOK_SECRET: process.env.STRIPE_WEBHOOK_SECRET || '',
        QUEUE_DRIVER: 'database',
        OPENFARM_HERDING_RUNS_DIR: herdingRunsDir,
        DB_CONNECTION: 'sqlite',
        DB_DATABASE_PATH: '/var/lib/openfarming/stacks.sqlite',
        DB_QUERY_LOGGING_ENABLED: 'false',
        STACKS_CSP: "default-src 'none'; frame-ancestors 'none'",
        TRUSTED_PROXY_IPS: gatewayAddresses,
      },
    },

    // The documentation, served at openfarm.ing/docs.
    //
    // A `server-static` site: no `start`, so `buddy deploy` runs `build`
    // locally, tars `root`, and ships it to /var/www/openfarming-docs on the
    // box, where the rpx gateway's file_server answers /docs from it. The
    // `main` app keeps `/`; rpx matches the longer route first, which is the
    // same arrangement stacksjs.com uses for its own /docs.
    //
    // `root` points INSIDE dist/docs because bunpress writes its rendered
    // output to `<outDir>/.bunpress` (outDir is ./dist/docs in config/docs.ts).
    // Shipping ./dist/docs would put the whole site one directory deeper than
    // the gateway looks. Every page is self-contained HTML with its CSS
    // inlined, so there is no asset directory to ship alongside it.
    //
    // The build runs on the CI runner, which already has node_modules and the
    // same Bun the tests ran on, so a docs build that fails fails the deploy
    // rather than shipping a stale site.
    // `deploy: 'server'` is load bearing. A site with no `start` and no
    // explicit target resolves to `bucket`, and the Hetzner deploy path skips
    // bucket sites entirely: the docs would build locally and never ship.
    //
    // `bun run buddy`, not `./buddy`. The build action shells out to
    // `bunpress build`, and the only thing that puts that binary on PATH is
    // `bun run`, which prepends node_modules/.bin. Invoking ./buddy directly
    // gives the CI runner a PATH without it, and the failure is silent:
    // "Executable not found" is logged and the process still exits 0, so the
    // deploy walks on to tar a directory that was never written. The `test -d`
    // is the guard against exactly that, so a build that quietly produces
    // nothing fails here rather than three steps later.
    // BunPress stages into an `mkdtemp` directory (`0700`) and renames it to
    // `.bunpress`, so without `chmod -R a+rX` the extracted root on the server
    // stays `0700` and the reverse proxy answers `/docs/` with 403.
    docs: {
      root: './dist/docs/.bunpress',
      path: '/docs',
      domain: 'openfarm.ing',
      deploy: 'server',
      build: 'bun run buddy build:docs && test -d dist/docs/.bunpress && chmod -R a+rX dist/docs/.bunpress',
      // Ensure the unprivileged rpx gateway user can traverse both the site
      // base/releases directories and every extracted docs file before `current` flips.
      // Pruning goes by age and spares only the live release. With the default
      // of 4, a row of failed deploys would delete the one to go back to.
      keepReleases: 20,
      preStart: [
        'chmod 0755 /var/www/openfarming-docs /var/www/openfarming-docs/releases . && chmod -R a+rX .',
      ],
    },

    // www → apex redirect (the gateway answers with a 301; nothing is shipped).
    www: { domain: 'www.openfarm.ing', redirect: 'https://openfarm.ing' },

    // Webmail for @openfarm.ing mailboxes, served by the shared mail server on localhost:8099.
    mail: { domain: 'mail.openfarm.ing', proxyTo: 'localhost:8099' },
  },
}

// The SMTP driver signs in as the from address with MAIL_PASSWORD_<LOCALPART>,
// so that mailbox's password is needed on the server; every other one is read
// only while provisioning. `hello` is named too because a deploy that cannot
// decrypt MAIL_FROM_ADDRESS sees ciphertext here, and must not hold it back.
const mailPasswordKey = (address: string) => `MAIL_PASSWORD_${address.split('@')[0]!.toUpperCase().replace(/[^A-Z0-9]/g, '_')}`
const sendingMailboxKeys = ['hello', email.from.address].map(mailPasswordKey)

// Stacks cloud configuration (for existing Stacks cloud features)
const config: CloudConfig = {
  /**
   * Other projects whose env namespace must never appear in this one.
   *
   * Mostly the tenants sharing this box - they deploy from their own
   * repositories with `cloud.attachTo: 'stacks'` and their own env files, so
   * none of their values belong here. `bughq` runs its own box and `ghost` is
   * what `analyticshq` used to be called; both are listed because their keys
   * did leak in, and the list is a guard, not an inventory.
   *
   * This is what lets the framework recognise an `ANALYTICSHQ_…` key in
   * `.env.*` as somebody else's. Such keys have no reader here, and
   * `buddy deploy` ships this project's env file to every site it deploys - so
   * left in place they write another project's secrets into stacksjs.com's
   * `.env` on disk. Deploy drops them before shipping; `buddy env:check` lists
   * them so they can be moved back to the project that owns them.
   *
   * Adding a slug is cheap and safe as long as its prefix does not collide
   * with a key the app reads; tests/unit/cloud-config.test.ts checks every
   * slug against the keys in .env.example.
   */
  tenants: [
    'stacks',
    'ghost',
    'pantry',
    'reveal',
    'training',
    'verygoodadblock',
    'whitepaper',
    'wildloop',
    'zigutils',
  ],

  /**
   * Keys in `.env.production` that sign a release or set up a mailbox. The
   * running server reads none of them, so the deploy keeps them off it (the
   * framework already holds back its own, such as CLOUDFLARE_API_TOKEN and
   * PANTRY_TOKEN).
   *
   * APPLE_CLIENT_ID, APPLE_TEAM_ID, APPLE_KEY_ID, APPLE_PRIVATE_KEY and
   * APPLE_REDIRECT_URL are not here: Sign in with Apple needs them on the
   * server (config/services.ts).
   */
  deployOnlyEnv: [
    'APP_STORE_CONNECT_API_KEY_ID',
    'APP_STORE_CONNECT_ISSUER_ID',
    'APP_STORE_CONNECT_PRIVATE_KEY',
    'APPLE_APP_CERTIFICATE_BASE64',
    'APPLE_CERTIFICATE_PASSWORD',
    'APPLE_INSTALLER_CERTIFICATE_BASE64',
    'APPLE_IOS_CERTIFICATE_BASE64',
    'APPLE_IOS_CERTIFICATE_PASSWORD',
    'APPLE_IOS_PROVISIONING_PROFILE_BASE64',
    'APPLE_MACOS_PROVISIONING_PROFILE_BASE64',
    'DEVELOPER_ID_CERTIFICATE_BASE64',
    ...email.mailboxes.map(box => mailPasswordKey(typeof box === 'string' ? box : box.email)).filter(key => !sendingMailboxKeys.includes(key)),
  ],
}

export default config
