import type { FarmAmenity, FarmOffer, FarmPractice, OpeningHours, PostKind, ProductInput } from '../farms/fields'
import { DEMO_ARABLE_FARM } from './demo-arable'
import { DEMO_FARM } from './demo-field'
import { DEMO_LIVESTOCK_FARM } from './demo-livestock'

/**
 * The public pages of the three made-up demonstration farms.
 *
 * They show what a farm can do with its page and are labelled as examples
 * wherever they appear. So nothing here looks like a way to reach somebody:
 * no address, phone number or website, and no reviews. On the map they are an
 * area around the town they name.
 */

export interface DemoFarmPage {
  farmSlug: string
  slug: string
  name: string
  tagline: string
  about: string
  foundedYear: number
  region: string
  town: string
  practices: readonly FarmPractice[]
  offers: readonly FarmOffer[]
  products: string
  amenities: readonly FarmAmenity[]
  /** The middle of the town. */
  position: { latitude: number, longitude: number }
  catalog: readonly ProductInput[]
  hours: OpeningHours | null
  hoursNote: string
  /** A photograph in `public/images/photos/`. */
  cover: { file: string, caption: string }
  gallery: readonly { file: string, caption: string }[]
  /** Oldest first. */
  posts: readonly { kind: PostKind, title: string, body: string, daysAgo: number }[]
  /** Comes back every year on its day, `06-14`. */
  event?: { title: string, body: string, day: string, startsAt: string, endsAt: string }
  /** Closed every year from the one day to the other. */
  yearlyBreak?: { from: string, until: string, note: string }
}

export const DEMO_FARM_PAGES: readonly DemoFarmPage[] = [
  {
    farmSlug: DEMO_ARABLE_FARM.slug,
    slug: 'landgut-weidenhof',
    name: DEMO_ARABLE_FARM.name,
    tagline: 'Wheat, rape and old apple varieties above the brook meadow',
    about: 'We grow winter wheat, oilseed rape and winter barley on three fields, and look after a small orchard of standard trees that nobody else wanted to keep.\n\nThe trees are what most visitors come for. Each one can be adopted: you follow it through the year and get two boxes from its harvest.\n\nWe fly over the fields before we spray, and treat only the patches that need it.',
    foundedYear: 1921,
    region: DEMO_ARABLE_FARM.region,
    town: 'Demmin',
    practices: ['integrated', 'heritage', 'biodiversity'],
    offers: ['farm_shop', 'box', 'visits'],
    products: 'Apples, Pears, Apple juice, Rapeseed oil, Wheat flour, Honey',
    amenities: ['parking', 'bike', 'dogs', 'self_service', 'cash'],
    position: { latitude: 53.905, longitude: 13.034 },
    catalog: [
      { name: 'Boskoop apples', category: 'fruit', description: 'Tart and firm. They keep until spring in a cool cellar and turn sweeter as they lie.', price_cents: 280, unit: 'kg', season: '10,11,12,1,2,3', availability: 'available' },
      { name: 'Cloudy apple juice', category: 'drinks', description: 'Pressed from windfalls and the apples that are too small for the crate. Nothing added.', price_cents: 240, unit: '1 litre bottle', season: '', availability: 'available' },
      { name: 'Rapeseed oil', category: 'other', description: 'Cold pressed from our own rape, with a nutty taste. Best for salads.', price_cents: 690, unit: '0.5 litre bottle', season: '', availability: 'available' },
      { name: 'Wheat flour, wholemeal', category: 'grain', description: 'Stone-ground every second week from the wheat of our own fields.', price_cents: 390, unit: '2.5 kg bag', season: '', availability: 'available' },
      { name: 'Orchard honey', category: 'honey', description: 'From the hives between the apple trees.', price_cents: 750, unit: '500 g jar', season: '6,7,8,9,10,11,12', availability: 'soon' },
      { name: 'Pears for cooking', category: 'fruit', description: 'An old, hard variety that turns red when it simmers.', price_cents: 260, unit: 'kg', season: '9,10,11', availability: 'out' },
    ],
    hours: [[], [], [], [['14:00', '18:00']], [['09:00', '12:00'], ['14:00', '18:00']], [['09:00', '13:00']], []],
    hoursNote: 'During the apple harvest in October also open on Sundays.',
    cover: { file: 'orchard-frost-dawn.jpg', caption: 'The orchard on a frosty morning' },
    gallery: [
      { file: 'drone-over-wheat.jpg', caption: 'Looking for weeds before we spray' },
      { file: 'farm-patchwork.jpg', caption: 'Our fields from above' },
      { file: 'dock-field-sunrise.jpg', caption: 'The dock at sunrise' },
    ],
    posts: [
      { kind: 'harvest', title: 'The Boskoop apples are in', body: 'Picked dry after a week of cool nights. They need until December to turn sweet, so the second box is worth the wait.', daysAgo: 58 },
      { kind: 'news', title: 'Winter pruning has begun', body: 'We start with the oldest trees and leave the cuttings along the hedge for the birds.', daysAgo: 9 },
    ],
    event: { title: 'Pruning day in the orchard', body: 'We show how to prune an old standard tree so that it carries for another thirty years. Bring gloves; we have the saws and warm apple juice.', day: '02-20', startsAt: '10:00', endsAt: '15:00' },
    yearlyBreak: { from: '12-24', until: '01-06', note: 'Christmas break' },
  },
  {
    farmSlug: DEMO_LIVESTOCK_FARM.slug,
    slug: 'weidehof-sonnenau',
    name: DEMO_LIVESTOCK_FARM.name,
    tagline: 'Suckler cows, heifers and sheep on permanent pasture',
    about: 'Our 28 suckler cows, 46 heifers and 118 ewes live on four paddocks of permanent pasture and are moved on before the grass gets short.\n\nWe search every meadow for fawns before we mow it. Last summer we carried two to safety.',
    foundedYear: 1954,
    region: DEMO_LIVESTOCK_FARM.region,
    town: 'Peiting',
    practices: ['pasture', 'regenerative', 'biodiversity'],
    offers: ['box', 'visits', 'school', 'events'],
    products: 'Beef, Lamb, Sheepskins, Hay',
    amenities: ['parking', 'playground', 'toilets', 'card', 'cash'],
    position: { latitude: 47.796, longitude: 10.925 },
    catalog: [
      { name: 'Mixed beef box', category: 'meat', description: 'A bit of everything from one animal: roast, mince, soup meat and a few steaks.', price_cents: 14900, unit: '10 kg box', season: '3,6,9,12', availability: 'soon' },
      { name: 'Lamb box', category: 'meat', description: 'About five kilograms, cut and packed, from lambs that grew up on the paddocks.', price_cents: 9500, unit: '5 kg box', season: '2,3,4,10,11', availability: 'soon' },
      { name: 'Sheepskins', category: 'wool', description: 'Tanned with plant extracts. Each one looks different.', price_cents: 8900, unit: 'piece', season: '', availability: 'available' },
      { name: 'Meadow hay', category: 'other', description: 'Late cut with plenty of herbs, in small bales for rabbits and horses.', price_cents: 600, unit: 'small bale', season: '', availability: 'available' },
    ],
    hours: null,
    hoursNote: 'We sell by the box after each slaughter date. New dates are posted here.',
    cover: { file: 'herding-pasture-dawn.jpg', caption: 'The heifers on the brook meadow' },
    gallery: [
      { file: 'grassland-aerial.jpg', caption: 'The paddocks in June' },
      { file: 'wildlife-dawn-meadow.jpg', caption: 'Searching for fawns before mowing' },
    ],
    posts: [
      { kind: 'news', title: 'The heifers have moved to the brook meadow', body: 'Twelve minutes and one short pause, then all 46 were through the gate.', daysAgo: 47 },
      { kind: 'offer', title: 'Lamb boxes before the spring', body: 'We pack boxes of about five kilograms with a bit of everything.', daysAgo: 13 },
    ],
  },
  {
    farmSlug: DEMO_FARM.slug,
    slug: 'hofgut-lindenbach',
    name: DEMO_FARM.name,
    tagline: 'Winter wheat, treated only where it needs it',
    about: 'This is the farm behind the example field on this website. On its 24.6 hectares of winter wheat you can see how a flight finds the weeds, and how a treatment map turns that into fewer treated hectares.',
    foundedYear: 1898,
    region: DEMO_FARM.region,
    town: 'Straubing',
    practices: ['integrated'],
    offers: ['wholesale'],
    products: 'Winter wheat',
    amenities: [],
    position: { latitude: 48.882, longitude: 12.569 },
    catalog: [
      { name: 'Winter wheat', category: 'grain', description: 'Sold to a mill after the harvest. Farms nearby can ask for smaller lots.', price_cents: null, unit: '', season: '7,8,9', availability: 'out' },
    ],
    hours: null,
    hoursNote: '',
    cover: { file: 'field-aerial.jpg', caption: 'Lindenbach Nord from above' },
    gallery: [{ file: 'tractor-prescription-cab.jpg', caption: 'The treatment map in the cab' }],
    posts: [
      { kind: 'news', title: 'The weed map is ready', body: 'The flight over Lindenbach Nord shows where the sprayer has to go, and where it can stay off.', daysAgo: 25 },
    ],
  },
]
