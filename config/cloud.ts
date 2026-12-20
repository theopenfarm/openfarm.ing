import type { CloudConfig } from '@stacksjs/types'
import type { CloudConfig as TsCloudConfig } from '@stacksjs/ts-cloud'
import { env } from '@stacksjs/env'

// Each atomic release owns its runtime. The shared server keeps its own Bun.
const appRuntime = './pantry/.bin/bun'
const installAppRuntime = 'bun node_modules/ts-pantry/dist/bin/cli.js install bun.sh@1.4.5 --install-dir pantry --quiet'
const activateAppRuntime = 'export PATH="$PWD/pantry/.bin:/usr/local/bin:/usr/bin:/bin"'
const checkAppRuntime = `${appRuntime} --eval 'if (Bun.version !== "1.4.5") throw new Error("Application requires Bun 1.4.5"); const child = Bun.spawnSync(["bun", "--version"], { stdout: "pipe", stderr: "pipe", timeout: 10000 }); if (child.exitCode !== 0 || child.stdout.toString().trim() !== "1.4.5") throw new Error("Application child commands require Bun 1.4.5"); console.log("Application Bun " + Bun.version + " including child commands")'`
const appRuntimePath = './pantry/.bin:/usr/local/bin:/usr/bin:/bin'

/**
 * Stacks Cloud Configuration
 *
 * This file defines your cloud infrastructure configuration for Stacks.
 * Supports both server mode (Forge-style) and serverless mode (Vapor-style).
 *
 * Environment variables:
 * - CLOUD_ENV: Set the active environment (production, staging, development)
 * - NODE_ENV: Fallback for CLOUD_ENV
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
   * - 'server': Traditional EC2-based deployment (Forge-style)
   * - 'serverless': Container + static site deployment (Vapor-style)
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
    staging: {
      type: 'staging',
      // Push to `stage` → deploy here. Sites are served at `staging.<domain>`
      // (own Hetzner box `stacks-staging-app`, provisioned on first deploy).
      deployBranch: 'stage',
      domainPrefix: 'staging',
      region: 'eu-central-1',
      variables: {
        NODE_ENV: 'staging',
        LOG_LEVEL: 'debug',
      },
    },
    development: {
      type: 'development',
      // Push to `dev` → deploy here, served at `dev.<domain>`. Set
      // `server: 'staging'` to share the staging box instead of a separate one.
      deployBranch: 'dev',
      domainPrefix: 'dev',
      region: 'eu-central-1',
      variables: {
        NODE_ENV: 'development',
        LOG_LEVEL: 'debug',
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
     * For mode: 'server'
     * Defines the EC2 instances running your Stacks/Bun application.
     * When instances > 1, load balancer is automatically enabled.
     *
     * For mode: 'serverless'
     * These settings are not used. See 'containers' configuration instead.
     *
     * @example Single instance (development/staging)
     * compute: { instances: 1, size: 'micro' }
     *
     * @example Multiple instances with auto-scaling (production)
     * compute: {
     *   instances: 3,
     *   size: 'small',
     *   autoScaling: { min: 2, max: 10, scaleUpThreshold: 70 },
     * }
     *
     * @example Mixed instance fleet for cost optimization
     * compute: {
     *   instances: 3,
     *   fleet: [
     *     { size: 'small', weight: 1 },
     *     { size: 'medium', weight: 2 },
     *     { size: 'small', weight: 1, spot: true },
     *   ],
     *   spotConfig: {
     *     baseCapacity: 1,           // Always keep 1 on-demand
     *     onDemandPercentage: 50,    // 50% on-demand, 50% spot
     *     strategy: 'capacity-optimized',
     *   },
     * }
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
     * EC2 instances for server mode deployment
     */
    servers: {} as NonNullable<TsCloudConfig['infrastructure']>['servers'],

    /**
     * Container Configuration (for serverless mode only)
     *
     * Defines ECS Fargate containers running your Bun API.
     * Only used when mode: 'serverless'.
     *
     * @example Basic API container
     * containers: {
     *   api: {
     *     cpu: 256,    // 0.25 vCPU
     *     memory: 512, // 512 MB
     *     port: 3000,
     *     healthCheck: '/health',
     *   }
     * }
     *
     * @example Production API with auto-scaling
     * containers: {
     *   api: {
     *     cpu: 512,
     *     memory: 1024,
     *     port: 3000,
     *     desiredCount: 2,
     *     autoScaling: {
     *       min: 2,
     *       max: 10,
     *       targetCpuUtilization: 70,
     *     },
     *   }
     * }
     */
    containers: {
      api: {
        cpu: 512, // 256, 512, 1024, 2048, 4096
        memory: 1024, // Must be compatible with CPU (512 MB - 16 GB)
        port: 3068,
        healthCheck: '/api/health/ready',
        desiredCount: 2,
        autoScaling: {
          min: 1,
          max: 10,
          targetCpuUtilization: 70,
          targetMemoryUtilization: 80,
        },
      },
    },

    /**
     * Load Balancer Configuration
     *
     * Controls whether to use an Application Load Balancer (ALB) for traffic distribution.
     * Automatically enabled when compute.instances > 1.
     *
     * Benefits of ALB:
     * - SSL termination with ACM certificates (free)
     * - Health checks and automatic failover
     * - HTTP to HTTPS redirect
     * - Multiple target support
     *
     * When to disable:
     * - Cost optimization (ALB costs ~$16/month minimum)
     * - Simple single-instance deployments
     * - Using Let's Encrypt for SSL instead of ACM
     */
    loadBalancer: {
      enabled: true,
      type: 'application',
      healthCheck: {
        path: '/api/health/ready',
        interval: 30,
        healthyThreshold: 2,
        unhealthyThreshold: 5,
      },
    },

    /**
     * SSL/TLS Configuration
     *
     * Supports two providers:
     * - 'acm': AWS Certificate Manager (free, requires ALB or CloudFront)
     * - 'letsencrypt': Free certificates (works without ALB, runs on EC2)
     *
     * When loadBalancer.enabled = true:
     *   - Uses ACM by default (recommended)
     *   - Certificates are automatically requested and validated via DNS
     *   - HTTP to HTTPS redirect handled by ALB
     *
     * When loadBalancer.enabled = false:
     *   - Uses Let's Encrypt by default
     *   - Certificates are obtained and renewed automatically on EC2
     *   - Requires port 80 for HTTP-01 challenge or DNS for DNS-01
     */
    ssl: {
      enabled: true,
      provider: 'acm', // 'acm' | 'letsencrypt'
      domains: env.SSL_DOMAINS?.split(',') || ['openfarm.ing', 'www.openfarm.ing'],
      redirectHttp: true,
      // Let's Encrypt configuration (used when provider: 'letsencrypt' or loadBalancer.enabled: false)
      letsEncrypt: {
        email: env.LETSENCRYPT_EMAIL || 'hello@openfarm.ing',
        staging: false, // Set to true for testing
        autoRenew: true,
      },
    },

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
      hostedZoneId: env.AWS_HOSTED_ZONE_ID || '',
      registrar: {
        provider: 'porkbun',
        proxied: ['openfarm.ing', 'www.openfarm.ing'],
      },
      zone: {
        ssl: 'strict',
      },
    },

    /**
     * Storage Configuration
     * S3 buckets for frontend, assets, uploads, etc.
     *
     * Mirrors the old CDK StorageStack defaults:
     * - public: website-hosting bucket for frontend (index.html)
     * - private: locked-down bucket for uploads, secrets, etc.
     * - docs: website-hosting bucket for documentation (conditional)
     * - logs: access-log bucket (retained on delete for audit)
     *
     * NOTE: The `public`, `docs`, and `blog` website-hosting buckets below are
     * being SUPERSEDED by the server-static `sites` entries (see `sites` at the
     * bottom of this file), which build each static site locally and ship it to
     * `/var/www/<site>` on the Hetzner box (served by the reverse proxy's
     * `file_server`). They are intentionally LEFT IN PLACE as the rollback path
     * and to keep their existing CloudFront distributions alive during the
     * migration. Once the Hetzner server-static sites are verified in
     * production, these three website-hosting buckets (and their CloudFront)
     * can be decommissioned.
     */
    storage: {
      'public': {
        public: true,
        encryption: true,
        versioning: true,
        website: {
          indexDocument: 'index.html',
          errorDocument: 'index.html',
        },
      },
      'private': {
        encryption: true,
        versioning: true,
      },
      'docs': {
        public: true,
        encryption: true,
        versioning: true,
        path: '/docs',
        pathRewriteStyle: 'flat',
        website: {
          indexDocument: 'index.html',
          errorDocument: '404.html',
        },
      },
      'blog': {
        public: true,
        encryption: true,
        versioning: true,
        path: '/blog',
        website: {
          indexDocument: 'index.html',
          errorDocument: '404.html',
        },
      },
      'logs': {
        encryption: true,
        versioning: false,
      },
      'backups': {
        encryption: true,
        versioning: true,
      },
      'email': {
        public: false,
        encryption: true,
        versioning: false,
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
     * Queue Configuration (SQS)
     * Background job processing, event-driven tasks, and scheduled work.
     *
     * Jobs defined in app/Jobs/*.ts are auto-discovered at deploy time
     * and scheduled via EventBridge rules targeting these queues.
     */
    queues: {
      jobs: {
        visibilityTimeout: 120,
        deadLetterQueue: true,
        maxReceiveCount: 3,
      },
    },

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
        'mkdir -p /var/lib/openfarming /var/lib/openfarming/backups',
        'if [ -f /var/lib/openfarming/stacks.sqlite ]; then if command -v sqlite3 >/dev/null 2>&1; then BACKUP="/var/lib/openfarming/backups/pre-deploy-$(date -u +%Y%m%dT%H%M%SZ).sqlite"; sqlite3 -cmd ".timeout 5000" /var/lib/openfarming/stacks.sqlite ".backup \'$BACKUP\'" && (sha256sum "$BACKUP" > "$BACKUP.sha256" 2>/dev/null || shasum -a 256 "$BACKUP" > "$BACKUP.sha256") && ls -1t /var/lib/openfarming/backups/pre-deploy-*.sqlite 2>/dev/null | tail -n +15 | while read -r stale; do rm -f "$stale" "$stale.sha256"; done; else echo "sqlite3 binary missing; aborting pre-deploy backup" >&2; exit 1; fi; fi',
        'mkdir -p storage/framework/runtime/production',
        `${appRuntime} build --production --target=bun --packages=external app/ProductionServer.ts --outdir storage/framework/runtime/production --entry-naming serve.js`,
        `${appRuntime} node_modules/@stacksjs/buddy/dist/cli.js migrate`,
        `${appRuntime} node_modules/@stacksjs/buddy/dist/cli.js queue:table`,
        `${appRuntime} node_modules/@stacksjs/buddy/dist/cli.js catalog:sync`,
      ],
      env: {
        PATH: appRuntimePath,
        HOST: '127.0.0.1',
        APP_ENV: 'production',
        NODE_ENV: 'production',
        APP_NAME: 'Open Farming',
        APP_URL: 'https://openfarm.ing',
        APP_KEY: env.APP_KEY || '',
        QUEUE_DRIVER: 'database',
        PORT_API: '3068',
        DB_CONNECTION: 'sqlite',
        DB_DATABASE_PATH: '/var/lib/openfarming/stacks.sqlite',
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
        QUEUE_DRIVER: 'database',
        DB_CONNECTION: 'sqlite',
        DB_DATABASE_PATH: '/var/lib/openfarming/stacks.sqlite',
        DB_QUERY_LOGGING_ENABLED: 'false',
        STACKS_CSP: "default-src 'none'; frame-ancestors 'none'",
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
    docs: {
      root: './dist/docs/.bunpress',
      path: '/docs',
      domain: 'openfarm.ing',
      deploy: 'server',
      build: 'bun run buddy build:docs && test -d dist/docs/.bunpress',
    },

    // www → apex redirect (the gateway answers with a 301; nothing is shipped).
    www: { domain: 'www.openfarm.ing', redirect: 'https://openfarm.ing' },
  },
}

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
   * with a real key here (this project uses APP_, DB_, MAIL_, AWS_, STRIPE_,
   * FRONTEND_, MEILISEARCH_, SEARCH_, HCLOUD_, TS_, DOTENV_, SUDO_, GITHUB_).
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
}

export default config
