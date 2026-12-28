import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'
import { ownedFarmIds } from '../Support/farmer-ownership'

/**
 * The public page of a farm, at `/farms/<slug>`.
 *
 * Kept apart from `Farm`, which is a holding's private operating record:
 * everything here is meant to be read by anybody, and nothing there is. A
 * profile without `farm_id` is a listing nobody runs yet, which the farm can
 * claim (`FarmClaim`). `app/Support/farms/` holds the rules.
 */
export default defineModel({
  name: 'FarmProfile',
  table: 'farm_profiles',
  // Every index on this table is declared here, so a generated table rebuild
  // recreates it (tests/unit/declared-indexes.test.ts holds this).
  indexes: [
    { name: 'farm_unique', columns: ['farm_id'], unique: true },
    { name: 'status_region_index', columns: ['status', 'region'] },
  ],
  primaryKey: 'id',
  autoIncrement: true,
  ownership: { field: 'farm_id', resolve: ownedFarmIds },

  traits: {
    useUuid: true,
    useTimestamps: true,
  },

  belongsTo: ['Farm'],
  hasMany: ['FarmPhoto', 'FarmProduct', 'FarmPost', 'FarmFollow', 'FarmReview', 'FarmQuestion', 'FarmClaim', 'FarmReport', 'FarmPageDay'],

  attributes: {
    /** The holding that runs this page. Empty until the farm claims it. */
    farm_id: { required: false, order: 0, fillable: true, validation: { rule: schema.number().integer().min(1) } },
    slug: { required: true, unique: true, order: 1, fillable: true, validation: { rule: schema.string().min(2).max(90) } },
    name: { required: true, order: 2, fillable: true, validation: { rule: schema.string().min(2).max(160) } },
    /** One line under the name. */
    tagline: { required: false, order: 3, fillable: true, validation: { rule: schema.string().max(160) } },
    about: { required: false, order: 4, fillable: true, type: 'text', validation: { rule: schema.string().max(6000) } },
    founded_year: { required: false, order: 5, fillable: true, validation: { rule: schema.number().integer().min(1000).max(2100) } },
    /** The area the farm wants to show, never copied from the holding without being asked. */
    hectares: { required: false, order: 6, fillable: true, type: 'float', validation: { rule: schema.number().min(0) } },

    region: { required: false, order: 7, fillable: true, validation: { rule: schema.string().max(120) } },
    town: { required: false, order: 8, fillable: true, validation: { rule: schema.string().max(120) } },
    postal_code: { required: false, order: 9, fillable: true, validation: { rule: schema.string().max(16) } },
    street: { required: false, order: 10, fillable: true, validation: { rule: schema.string().max(160) } },

    email: { required: false, order: 11, fillable: true, validation: { rule: schema.string().max(254) } },
    phone: { required: false, order: 12, fillable: true, validation: { rule: schema.string().max(40) } },
    website: { required: false, order: 13, fillable: true, validation: { rule: schema.string().max(300) } },
    instagram: { required: false, order: 14, fillable: true, validation: { rule: schema.string().max(300) } },
    facebook: { required: false, order: 15, fillable: true, validation: { rule: schema.string().max(300) } },
    youtube: { required: false, order: 16, fillable: true, validation: { rule: schema.string().max(300) } },

    /** Comma-separated ids from `FARM_PRACTICES`. */
    practices: { required: false, order: 17, fillable: true, validation: { rule: schema.string().max(400) } },
    /** Comma-separated ids from `FARM_OFFERS`. */
    offers: { required: false, order: 18, fillable: true, validation: { rule: schema.string().max(400) } },
    /** What the farm grows and sells, in its own words, comma-separated. */
    products: { required: false, order: 19, fillable: true, validation: { rule: schema.string().max(600) } },
    /** JSON: seven days from Monday, each a list of `[from, until]` times. */
    opening_hours: { required: false, order: 20, fillable: true, type: 'text', validation: { rule: schema.string().max(1200) } },
    hours_note: { required: false, order: 21, fillable: true, validation: { rule: schema.string().max(300) } },

    /**
     * `pending` waits for a check by staff, `declined` did not pass it, and
     * `hidden` was taken down by staff. Only `published` is public.
     */
    status: { required: true, order: 22, fillable: true, default: 'draft', validation: { rule: schema.enum(['draft', 'pending', 'published', 'hidden', 'declined']) } },
    /** Who wrote the listing. `sample` marks the made-up farms of the demonstration. */
    source: { required: true, order: 23, fillable: true, default: 'owner', validation: { rule: schema.enum(['owner', 'community', 'staff', 'sample']) } },
    /** Where the details of a listing come from, for whoever checks it. */
    source_url: { required: false, order: 24, fillable: true, validation: { rule: schema.string().max(300) } },
    suggested_by: { required: false, order: 25, fillable: true, validation: { rule: schema.number().integer().min(1) } },

    published_at: { required: false, order: 26, fillable: true, validation: { rule: schema.string().max(64) } },
    claimed_at: { required: false, order: 27, fillable: true, validation: { rule: schema.string().max(64) } },
    /** Set when a claim proved who runs the page, with how. */
    verified_at: { required: false, order: 28, fillable: true, validation: { rule: schema.string().max(64) } },
    verified_via: { required: false, order: 29, fillable: true, validation: { rule: schema.enum(['email', 'website', 'review']) } },

    /** Where the farm is, as exactly as whoever set it gave it. Read it through `publicLocation`. */
    latitude: { required: false, order: 30, fillable: true, type: 'float', validation: { rule: schema.number().min(-90).max(90) } },
    longitude: { required: false, order: 31, fillable: true, type: 'float', validation: { rule: schema.number().min(-180).max(180) } },
    /** `area` shows everybody a circle of a few kilometres and never the coordinates. */
    map_precision: { required: false, order: 32, fillable: true, default: 'area', validation: { rule: schema.enum(['exact', 'area']) } },
    /** Comma-separated ids from `FARM_AMENITIES`. */
    amenities: { required: false, order: 33, fillable: true, validation: { rule: schema.string().max(400) } },
    /** JSON: days with other hours than usual, `[{ from, until, hours, note }]`. No hours: closed. */
    special_days: { required: false, order: 34, fillable: true, type: 'text', validation: { rule: schema.string().max(4000) } },
  },
})
