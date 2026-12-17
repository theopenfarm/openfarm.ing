import { route } from '@stacksjs/router'
import PlanningFieldsAction from '../app/Actions/Drone/PlanningFieldsAction'
import PlanningPreviewAction from '../app/Actions/Drone/PlanningPreviewAction'
import { SurveyEvidenceDetailAction, SurveyEvidenceDownloadAction, SurveyEvidenceListAction } from '../app/Actions/Drone/SurveyEvidenceActions'
import NativeCapabilityAction from '../app/Actions/Native/NativeCapabilityAction'
import NativeDashboardAction from '../app/Actions/Native/NativeDashboardAction'
import NativeDetectionAction from '../app/Actions/Native/NativeDetectionAction'
import { NativeFlightCancelAction, NativeFlightScheduleAction } from '../app/Actions/Native/NativeFlightAction'
import { ensureSqlitePragmas } from '../app/Support/sqlite-pragmas'

void ensureSqlitePragmas()

/**
 * This file is the entry point for your application's API routes.
 * The routes defined here are automatically registered. Last but
 * not least, you may also create any other `routes/*.ts` files.
 *
 * Framework routes (auth, dashboard, commerce, CMS, etc.) are loaded
 * automatically from storage/framework/defaults/routes/dashboard.ts.
 * You do NOT need to define them here — only add your own custom routes.
 *
 * @see https://docs.stacksjs.com/routing
 */

/**
 * The catalog, served publicly and unauthenticated.
 *
 * It is the same content the marketing pages render, so there is nothing here
 * worth gating, and publishing it keeps the site and the API reading one
 * source: if `/api/features` and `/features` ever disagree, that is a bug
 * rather than a stale copy.
 */
route.get('/features', 'Actions/Catalog/FeatureIndexAction').rateLimit(120, 'minute')
route.get('/features/{slug}', 'Actions/Catalog/FeatureShowAction').rateLimit(120, 'minute')
route.get('/use-cases', 'Actions/Catalog/UseCaseIndexAction').rateLimit(120, 'minute')
route.get('/use-cases/{slug}', 'Actions/Catalog/UseCaseShowAction').rateLimit(120, 'minute')

/**
 * The full flight record behind every map on the site. The payload carries
 * `sample: true` so nobody can present the figures as a customer's results.
 */
route.get('/field-report', 'Actions/Catalog/FieldReportAction').rateLimit(120, 'minute')

route.get('/agriculture/planning-fields', PlanningFieldsAction).rateLimit(120, 'minute')
route.post('/agriculture/planning-preview', PlanningPreviewAction).parseBody(false).requireCsrf().rateLimit(30, 'minute')
route.get('/agriculture/survey-evidence/fields/{farmId}/{fieldId}', SurveyEvidenceListAction).rateLimit(120, 'minute')
route.get('/agriculture/survey-evidence/{evidenceId}', SurveyEvidenceDetailAction).rateLimit(120, 'minute')
route.get('/agriculture/survey-evidence/{evidenceId}/files/{fileId}', SurveyEvidenceDownloadAction).rateLimit(60, 'minute')

/**
 * Herding.
 *
 * Authenticated and scoped to the caller's own holding, like everything else
 * that touches a customer's operation. Three phases rather than one endpoint,
 * because the thing being automated moves live animals: `plan` is free and
 * reversible, `authorise` is the human act that freezes the welfare envelope
 * and opens a window, and only an authorised move inside its window may fly.
 *
 * `abort` is deliberately the most generously rate limited endpoint on this
 * site. A farmer pressing it repeatedly is a farmer watching something go
 * wrong, and it is the one request that must never be refused.
 *
 * The generated REST for `herds` and `herd-moves` comes from the models'
 * `useApi` traits and needs nothing here.
 */
route.get('/herding', 'Actions/Herding/IndexAction').rateLimit(120, 'minute')
route.post('/herding/preflight', 'Actions/Herding/PreflightAction').skipCsrf()
route.post('/herding/plan', 'Actions/Herding/PlanAction').skipCsrf()
route.post('/herding/{id}/authorise', 'Actions/Herding/AuthoriseAction').skipCsrf()
route.post('/herding/{id}/start', 'Actions/Herding/StartAction').skipCsrf()
route.post('/herding/{id}/complete', 'Actions/Herding/CompleteAction').skipCsrf()
route.post('/herding/{id}/reject', 'Actions/Herding/RejectAction').skipCsrf()
route.post('/herding/{id}/abort', 'Actions/Herding/AbortAction').skipCsrf()

/**
 * The only write accepted from the public internet. Rate limited per IP and
 * narrow about what it stores; see the action for the reasoning.
 *
 * `skipCsrf()` because the form is server rendered as plain HTML with no
 * session and no token round-trip. CSRF protects a logged-in user from having
 * their own authority used against them, and there is no authority here: the
 * endpoint appends a lead and returns nothing an attacker could not post
 * directly. The rate limit is what actually guards it.
 */
route.post('/demo-requests', 'Actions/Leads/DemoRequestAction').skipCsrf()

/*
 * Dashboard mutations.
 *
 * Server-rendered forms, so they answer with a 303 back to the page rather
 * than JSON. Each one re-derives the holding from the signed-in farmer and
 * ignores any farm the request names, which is what keeps one customer's
 * console off another's data. `skipCsrf` matches the other form posts on this
 * site: the session cookie is SameSite=Lax, so a cross-site form post carries
 * no session at all.
 */
route.post('/dashboard/capability', 'Actions/Dashboard/CapabilityUpdateAction').skipCsrf()
route.post('/dashboard/flight', 'Actions/Dashboard/FlightScheduleAction').skipCsrf()
route.post('/dashboard/flight-cancel', 'Actions/Dashboard/FlightCancelAction').skipCsrf()
route.post('/dashboard/detection', 'Actions/Dashboard/DetectionResolveAction').skipCsrf()

/**
 * Native desktop & iOS JSON endpoints.
 *
 * Accepts Bearer tokens issued by `/api/auth/sign-in` (or the standard session
 * cookie) so the Craft AppKit macOS app and iOS TestFlight app share the same
 * holding-scoped authorisation and data layer without scraping HTML forms.
 */
route.get('/native/dashboard', NativeDashboardAction).rateLimit(120, 'minute')
route.post('/native/detections/{id}', NativeDetectionAction).skipCsrf()
route.post('/native/flights', NativeFlightScheduleAction).skipCsrf()
route.post('/native/flights/{id}/cancel', NativeFlightCancelAction).skipCsrf()
route.post('/native/capabilities', NativeCapabilityAction).skipCsrf()

// `/coming-soon` is served as an STX view from
// `storage/framework/defaults/resources/views/coming-soon.stx`. The
// view auto-resolves through stx-serve, so no route registration is
// needed here. To activate the holding page across the whole app:
//
//   ./buddy coming-soon [--secret=my-magic-token]
//
// Launch the site with `./buddy launch`. Maintenance mode (503 page,
// distinct cookie + state file) is the separate `./buddy down` /
// `./buddy up` pair.

/**
 * The farmer's own session.
 *
 * These are the site's forms, not the API: they answer a browser post with a
 * cookie and a redirect. The framework's own token endpoints (`/login`,
 * `/register`, `/auth/*`) stay registered and unchanged for API clients.
 *
 * `skipCsrf()` for the same reason the other public forms do: the pages are
 * server-rendered HTML with no token round-trip. Sign-in and sign-up carry no
 * authority to borrow — a forged cross-site post can only sign someone in as
 * themselves — and both are rate limited per IP and per email. Sign-out is
 * POST-only so a prefetched link cannot trigger it.
 */
route.post('/auth/sign-in', 'Actions/Auth/SignInAction').skipCsrf()
route.post('/auth/sign-up', 'Actions/Auth/SignUpAction').skipCsrf()
route.post('/auth/sign-out', 'Actions/Auth/SignOutAction').skipCsrf()

/**
 * Google and Apple sign-in.
 *
 * GET on both halves because that is what an OAuth redirect is. The CSRF
 * defence here is the `state` cookie the redirect sets and the callback
 * checks, not a form token: the provider posts the farmer back from another
 * origin, where a token from this site could not travel.
 */
route.get('/auth/{provider}/redirect', 'Actions/Auth/SocialRedirectAction').skipCsrf()
route.get('/auth/{provider}/callback', 'Actions/Auth/SocialCallbackAction').skipCsrf()
// Sign in with Apple posts `response_mode=form_post` when name/email scopes are requested.
route.post('/auth/{provider}/callback', 'Actions/Auth/SocialCallbackAction').skipCsrf()
