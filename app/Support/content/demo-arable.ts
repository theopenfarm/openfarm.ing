import type { LonLat } from '../geospatial/parcel-import'
import type { TreeSpecies, TreeStage } from '../trees/catalog'
import { DEMO_GROUND } from './demo-ground'

/**
 * The arable and heritage orchard demonstration holding: three surveyed
 * parcels on Mecklenburg-Vorpommern farmland (using the official aerial
 * outlines in `DEMO_GROUND`), a full year of scouting and spot-spray flights,
 * multi-severity findings, confirmed applications with before-and-after
 * follow-ups, and an active orchard tree adoption program.
 *
 * Everything here is made up and fixed so `buddy demo:fill` is idempotent.
 */

export const DEMO_ARABLE_FARM = {
  name: 'Landgut Weidenhof',
  slug: 'landgut-weidenhof-demo',
  region: 'Mecklenburg-Vorpommern',
  segment: 'mixed',
} as const

export type ArableFieldKey = 'oberer' | 'kirchweg' | 'bachlauf'

export const DEMO_ARABLE_FIELDS: ReadonlyArray<{
  key: ArableFieldKey
  name: string
  crop: string
  eppoCode: string
  ring: readonly LonLat[]
}> = [
  {
    key: 'oberer',
    name: 'Oberer Acker',
    crop: 'winter wheat',
    eppoCode: 'TRZAW',
    ring: DEMO_GROUND['Landgut Weidenhof']!['Oberer Acker']!,
  },
  {
    key: 'kirchweg',
    name: 'Kirchweg',
    crop: 'oilseed rape',
    eppoCode: 'BRSNN',
    ring: DEMO_GROUND['Landgut Weidenhof']!['Kirchweg']!,
  },
  {
    key: 'bachlauf',
    name: 'Am Bachlauf',
    crop: 'winter barley',
    eppoCode: 'HORVW',
    ring: DEMO_GROUND['Landgut Weidenhof']!['Am Bachlauf']!,
  },
]

export interface DemoArableFinding {
  kind: 'weed' | 'disease' | 'pest' | 'nutrient' | 'moisture'
  label: string
  severity: 'low' | 'medium' | 'high'
  status: 'open' | 'review' | 'treated' | 'dismissed'
  confidence: number
  area_m2: number
  x: number
  y: number
}

export interface DemoArableFlight {
  key: string
  field: ArableFieldKey
  purpose: string
  droneIndex: 0 | 1
  /** Days before `now` when the flight took place. */
  daysAgo: number
  hourUtc: number
  minutes: number
  summary: string
  findings: readonly DemoArableFinding[]
}

/**
 * Spread across the past 10 months so the 12-month flights chart, detection
 * queue, replay player, and before/after spray comparisons all show realistic
 * seasonal progression.
 */
export const DEMO_ARABLE_FLIGHTS: readonly DemoArableFlight[] = [
  {
    key: 'oberer-weed-pre',
    field: 'oberer',
    purpose: 'targeted-weed-control',
    droneIndex: 0,
    daysAgo: 48,
    hourUtc: 7,
    minutes: 18,
    summary: 'Headland blackgrass and cleavers mapped ahead of spot treatment.',
    findings: [
      { kind: 'weed', label: 'Blackgrass', severity: 'high', status: 'treated', confidence: 0.94, area_m2: 680, x: 0.24, y: 0.28 },
      { kind: 'weed', label: 'Blackgrass', severity: 'high', status: 'treated', confidence: 0.91, area_m2: 520, x: 0.72, y: 0.34 },
      { kind: 'weed', label: 'Cleavers', severity: 'medium', status: 'treated', confidence: 0.87, area_m2: 310, x: 0.48, y: 0.61 },
      { kind: 'weed', label: 'Charlock', severity: 'low', status: 'dismissed', confidence: 0.78, area_m2: 90, x: 0.62, y: 0.74 },
    ],
  },
  {
    key: 'oberer-weed-post',
    field: 'oberer',
    purpose: 'targeted-weed-control',
    droneIndex: 0,
    daysAgo: 18,
    hourUtc: 8,
    minutes: 16,
    summary: 'Follow-up pass confirmed 76% reduction across the treated tramlines.',
    findings: [
      { kind: 'weed', label: 'Blackgrass', severity: 'medium', status: 'open', confidence: 0.86, area_m2: 210, x: 0.27, y: 0.31 },
      { kind: 'weed', label: 'Cleavers', severity: 'low', status: 'open', confidence: 0.81, area_m2: 140, x: 0.51, y: 0.58 },
    ],
  },
  {
    key: 'kirchweg-pest-pre',
    field: 'kirchweg',
    purpose: 'pest-monitoring',
    droneIndex: 1,
    daysAgo: 38,
    hourUtc: 9,
    minutes: 21,
    summary: 'Flea beetle feeding notches along the sheltered western headland.',
    findings: [
      { kind: 'pest', label: 'Cabbage stem flea beetle', severity: 'high', status: 'treated', confidence: 0.92, area_m2: 540, x: 0.31, y: 0.42 },
      { kind: 'pest', label: 'Cabbage stem flea beetle', severity: 'medium', status: 'treated', confidence: 0.88, area_m2: 320, x: 0.58, y: 0.39 },
      { kind: 'disease', label: 'Phoma stem canker', severity: 'medium', status: 'open', confidence: 0.83, area_m2: 240, x: 0.67, y: 0.68 },
    ],
  },
  {
    key: 'kirchweg-pest-post',
    field: 'kirchweg',
    purpose: 'pest-monitoring',
    droneIndex: 1,
    daysAgo: 11,
    hourUtc: 10,
    minutes: 19,
    summary: 'Canopy recovered cleanly after border spot spray; one minor pocket remains.',
    findings: [
      { kind: 'pest', label: 'Cabbage stem flea beetle', severity: 'low', status: 'open', confidence: 0.79, area_m2: 180, x: 0.35, y: 0.46 },
      { kind: 'disease', label: 'Light leaf spot', severity: 'medium', status: 'review', confidence: 0.54, area_m2: 190, x: 0.54, y: 0.52 },
    ],
  },
  {
    key: 'bachlauf-disease',
    field: 'bachlauf',
    purpose: 'plant-disease-detection',
    droneIndex: 0,
    daysAgo: 7,
    hourUtc: 7,
    minutes: 24,
    summary: 'Early net blotch and damp depression on the eastern brook margin.',
    findings: [
      { kind: 'disease', label: 'Net blotch', severity: 'high', status: 'open', confidence: 0.91, area_m2: 610, x: 0.44, y: 0.36 },
      { kind: 'moisture', label: 'Waterlogging', severity: 'high', status: 'open', confidence: 0.95, area_m2: 740, x: 0.64, y: 0.44 },
      { kind: 'disease', label: 'Powdery mildew', severity: 'medium', status: 'open', confidence: 0.84, area_m2: 280, x: 0.38, y: 0.62 },
      { kind: 'nutrient', label: 'Nitrogen deficiency', severity: 'low', status: 'review', confidence: 0.58, area_m2: 330, x: 0.52, y: 0.51 },
    ],
  },
  {
    key: 'oberer-fertilisation',
    field: 'oberer',
    purpose: 'precision-fertilisation',
    droneIndex: 0,
    daysAgo: 78,
    hourUtc: 8,
    minutes: 17,
    summary: 'Multispectral NDVI map split into three variable nitrogen zones.',
    findings: [
      { kind: 'nutrient', label: 'Nitrogen deficiency', severity: 'medium', status: 'treated', confidence: 0.89, area_m2: 490, x: 0.61, y: 0.44 },
      { kind: 'nutrient', label: 'Magnesium deficiency', severity: 'low', status: 'dismissed', confidence: 0.72, area_m2: 160, x: 0.34, y: 0.67 },
    ],
  },
  {
    key: 'kirchweg-mapping',
    field: 'kirchweg',
    purpose: 'field-mapping',
    droneIndex: 1,
    daysAgo: 112,
    hourUtc: 9,
    minutes: 22,
    summary: 'Baseline parcel outline and drainage verification flight.',
    findings: [
      { kind: 'moisture', label: 'Waterlogging', severity: 'medium', status: 'treated', confidence: 0.88, area_m2: 410, x: 0.48, y: 0.72 },
    ],
  },
  {
    key: 'bachlauf-yield',
    field: 'bachlauf',
    purpose: 'yield-forecasting',
    droneIndex: 0,
    daysAgo: 148,
    hourUtc: 10,
    minutes: 25,
    summary: 'Mid-season canopy density and ear-count sampling pass.',
    findings: [
      { kind: 'nutrient', label: 'Nitrogen deficiency', severity: 'low', status: 'treated', confidence: 0.81, area_m2: 220, x: 0.46, y: 0.49 },
    ],
  },
  {
    key: 'oberer-disease-autumn',
    field: 'oberer',
    purpose: 'plant-disease-detection',
    droneIndex: 0,
    daysAgo: 195,
    hourUtc: 8,
    minutes: 16,
    summary: 'Leaf rust check along southern tree line; two small foci flagged.',
    findings: [
      { kind: 'disease', label: 'Yellow rust', severity: 'high', status: 'treated', confidence: 0.93, area_m2: 450, x: 0.42, y: 0.76 },
      { kind: 'disease', label: 'Septoria tritici', severity: 'medium', status: 'treated', confidence: 0.85, area_m2: 260, x: 0.56, y: 0.38 },
    ],
  },
  {
    key: 'bachlauf-weed-spring',
    field: 'bachlauf',
    purpose: 'targeted-weed-control',
    droneIndex: 1,
    daysAgo: 245,
    hourUtc: 7,
    minutes: 23,
    summary: 'Early spring broad-leaf weed survey across the brook terrace.',
    findings: [
      { kind: 'weed', label: 'Cleavers', severity: 'medium', status: 'treated', confidence: 0.86, area_m2: 340, x: 0.55, y: 0.56 },
    ],
  },
]

export const DEMO_UPCOMING_FLIGHTS: ReadonlyArray<{
  field: ArableFieldKey
  purpose: string
  droneIndex: 0 | 1
  daysAheadFrom: number
  daysAheadUntil: number
}> = [
  { field: 'oberer', purpose: 'plant-disease-detection', droneIndex: 0, daysAheadFrom: 3, daysAheadUntil: 5 },
  { field: 'bachlauf', purpose: 'targeted-weed-control', droneIndex: 1, daysAheadFrom: 8, daysAheadUntil: 11 },
]

export interface DemoTreeSpec {
  slug: string
  name: string
  species: TreeSpecies
  variety: string
  treeCode: string
  field: ArableFieldKey
  plantedYear: number
  latitude: number
  longitude: number
  annualPriceCents: number
  shipmentsPerYear: number
  harvestMonths: string
  boxWeightKg: number
  boxContents: string
  capacity: number
  story: string
  updates: ReadonlyArray<{
    stage: TreeStage
    title: string
    body: string
    canopyHealthPct: number
    rainfallMm: number
    daysAgo: number
  }>
  adoption?: {
    nickname: string
    dedication: string
    shippingName: string
    shippingAddress: string
    shipments: ReadonlyArray<{
      seasonLabel: string
      status: 'scheduled' | 'packed' | 'shipped' | 'delivered'
      scheduledFor: string
      weightKg: number
      carrier: string
      trackingCode: string
      notes: string
    }>
  }
}

export const DEMO_ARABLE_TREES: readonly DemoTreeSpec[] = [
  {
    slug: 'weidenhof-boskoop-apple-04',
    name: 'Boskoop Heritage Apple #04',
    species: 'apple',
    variety: 'Schoener aus Boskoop',
    treeCode: 'ORCH-A-04',
    field: 'bachlauf',
    plantedYear: 1998,
    latitude: 53.9248,
    longitude: 12.9395,
    annualPriceCents: 8900,
    shipmentsPerYear: 2,
    harvestMonths: 'Oct, Dec',
    boxWeightKg: 6.0,
    boxContents: '6 kg hand-picked Boskoop storage apples and 1 L unfiltered orchard juice',
    capacity: 4,
    story: 'Standard-trunk heritage Boskoop standing above the brook meadow. Pollinated by farm bees and monitored with multispectral drone flights so treatments stay strictly targeted.',
    updates: [
      {
        stage: 'drone_scan',
        title: 'Multispectral canopy check: 95% vigor',
        body: 'Late-season aerial pass showed even chlorophyll across the crown and zero scab pressure on the sunlit outer branches.',
        canopyHealthPct: 95,
        rainfallMm: 18.4,
        daysAgo: 12,
      },
      {
        stage: 'harvest',
        title: 'First autumn picking crate packed',
        body: 'Picked dry at 13.8 Brix after cool nights brought crisp acidity and deep russet colour.',
        canopyHealthPct: 93,
        rainfallMm: 11.2,
        daysAgo: 42,
      },
    ],
    adoption: {
      nickname: 'Alte Linde Boskoop',
      dedication: 'For Sunday apple strudel all winter long',
      shippingName: 'Hannah Weber',
      shippingAddress: 'Lindenallee 14, 18055 Rostock, Germany',
      shipments: [
        {
          seasonLabel: 'Box 1 of 2 (Oct 2026)',
          status: 'delivered',
          scheduledFor: 'Oct 2026',
          weightKg: 6.2,
          carrier: 'DHL GoGreen',
          trackingCode: '00340434161094015201',
          notes: 'Picked from south crown; chilled 48 h before dispatch.',
        },
        {
          seasonLabel: 'Box 2 of 2 (Dec 2026)',
          status: 'shipped',
          scheduledFor: 'Dec 2026',
          weightKg: 6.0,
          carrier: 'DHL GoGreen',
          trackingCode: '00340434161094018842',
          notes: 'Cellar-rested batch with sweet winter aroma.',
        },
      ],
    },
  },
  {
    slug: 'weidenhof-sweet-cherry-07',
    name: 'Mecklenburg Sweet Cherry #07',
    species: 'cherry',
    variety: 'Kordia',
    treeCode: 'ORCH-C-07',
    field: 'oberer',
    plantedYear: 2012,
    latitude: 53.9271,
    longitude: 12.9312,
    annualPriceCents: 9800,
    shipmentsPerYear: 2,
    harvestMonths: 'Jun, Jul',
    boxWeightKg: 3.5,
    boxContents: '3.5 kg dark Kordia sweet cherries picked at dawn plus 2 jars cherry preserve',
    capacity: 3,
    story: 'Deep-rooted Kordia cherry along the sheltered south hedgerow. Frost-watched through April blossom using automated temperature alerts.',
    updates: [
      {
        stage: 'pruning',
        title: 'Winter air-flow crown pruning complete',
        body: 'Opened the inner scaffold branches to speed morning dew drying next summer and keep fruit size uniform.',
        canopyHealthPct: 96,
        rainfallMm: 22.0,
        daysAgo: 8,
      },
    ],
    adoption: {
      nickname: 'Sommerkirsche',
      dedication: 'Family summer harvest share',
      shippingName: 'Lukas Brandt',
      shippingAddress: 'Elbchaussee 82, 22763 Hamburg, Germany',
      shipments: [
        {
          seasonLabel: 'Box 1 of 2 (Jun 2027)',
          status: 'scheduled',
          scheduledFor: 'Jun 2027',
          weightKg: 3.5,
          carrier: 'DHL GoGreen',
          trackingCode: '',
          notes: 'Scheduled for early morning cool-chain dispatch.',
        },
      ],
    },
  },
  {
    slug: 'weidenhof-heritage-walnut-11',
    name: 'Weidenhof Walnut Grove #11',
    species: 'walnut',
    variety: 'Mars',
    treeCode: 'ORCH-W-11',
    field: 'kirchweg',
    plantedYear: 2006,
    latitude: 53.9224,
    longitude: 12.9331,
    annualPriceCents: 11500,
    shipmentsPerYear: 1,
    harvestMonths: 'Nov',
    boxWeightKg: 4.5,
    boxContents: '4.5 kg air-dried whole walnuts and 250 ml cold-pressed walnut oil',
    capacity: 5,
    story: 'Wide-canopy Mars walnut tree on deep loamy soil by Kirchweg. Harvested by hand, washed and slow-dried in warm barn air to preserve sweet nut oils.',
    updates: [
      {
        stage: 'ripening',
        title: 'Air-drying complete at 8% kernel moisture',
        body: 'Nuts cracked cleanly with bright golden kernels; cold-pressing scheduled next week.',
        canopyHealthPct: 92,
        rainfallMm: 14.5,
        daysAgo: 19,
      },
    ],
    adoption: {
      nickname: 'Kirchweg Nussbaum',
      dedication: 'Autumn walnut and oil box',
      shippingName: 'Miriam Lindner',
      shippingAddress: 'Kastanienallee 29, 10435 Berlin, Germany',
      shipments: [
        {
          seasonLabel: 'Box 1 of 1 (Nov 2026)',
          status: 'packed',
          scheduledFor: 'Nov 2026',
          weightKg: 4.6,
          carrier: 'DHL GoGreen',
          trackingCode: '00340434161094021019',
          notes: 'Packed with fresh cold-pressed bottle from autumn pressing.',
        },
      ],
    },
  },
  {
    slug: 'weidenhof-vineyard-peach-02',
    name: 'Sonnenhang Vineyard Peach #02',
    species: 'peach',
    variety: 'Roter Weinbergpfirsich',
    treeCode: 'ORCH-P-02',
    field: 'bachlauf',
    plantedYear: 2017,
    latitude: 53.9259,
    longitude: 12.9372,
    annualPriceCents: 9400,
    shipmentsPerYear: 2,
    harvestMonths: 'Aug, Sep',
    boxWeightKg: 4.0,
    boxContents: '4 kg aromatic red-fleshed vineyard peaches in cushioned orchard trays',
    capacity: 2,
    story: 'Hardy heirloom red-fleshed vineyard peach thriving on the warm south bank. Rich aroma, low input, zero cosmetic spraying.',
    updates: [
      {
        stage: 'dormant',
        title: 'Resting cleanly under winter cover crop',
        body: 'Buds tightly sealed after first frosts; clover understorey protects soil moisture and overwintering beneficials.',
        canopyHealthPct: 91,
        rainfallMm: 16.0,
        daysAgo: 5,
      },
    ],
  },
]
