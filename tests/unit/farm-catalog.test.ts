import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { boundedFileCache } from '../../app/Support/bounded-file-cache'
import { coverArt, sceneOf } from '../../app/Support/farms/cover-art'
import { readPosition, readPrice, readProduct } from '../../app/Support/farms/fields'
import { distanceKm, publicLocation } from '../../app/Support/farms/location'
import { directoryMap, farmMap } from '../../app/Support/farms/map-page'
import { isServedTile } from '../../app/Support/farms/map-tiles'
import { PHOTO_WIDTHS, photoHref, photoSrcset, photoWidth, smallPhoto } from '../../app/Support/farms/photo-sizes'
import { directionsHref, priceField, priceText, seasonText } from '../../app/Support/farms/present'
import { ratingScore, readFarmSearch } from '../../app/Support/farms/profiles'
import { readReviewQuery } from '../../app/Support/farms/reviews'
import { farmStructuredDataNodes } from '../../app/Support/structured-data'
import { kilometres, nearestPins } from '../../resources/functions/farm-map'
import { farmMapSource } from '../../scripts/build-farm-map'

const form = (values: Record<string, unknown>) => (key: string) => values[key]

describe('photos in the size they are shown at', () => {
  const file = () => Bun.file('public/images/photos/farm-patchwork.jpg').bytes()
  const measure = async (bytes: Uint8Array) => {
    const { width, height, format } = await new Bun.Image(bytes).metadata()
    return { width, height, format }
  }

  test('only the known widths have an address', () => {
    expect(photoHref('hof', 7)).toBe('/api/farm-profiles/hof/photos/7')
    expect(photoSrcset('hof', 7).split(', ')[1]).toBe('/api/farm-profiles/hof/photos/7?width=640 640w')
    expect(PHOTO_WIDTHS.map(width => photoWidth(String(width)))).toEqual([...PHOTO_WIDTHS])
    for (const other of [undefined, null, '', '1', '641', '0640', '640px', ['640'], '99999'])
      expect(photoWidth(other)).toBeNull()
  })

  test('a small one keeps its shape, is much lighter, and is made once', async () => {
    let reads = 0
    const read = async () => {
      reads++
      return file()
    }
    const [first, second] = await Promise.all([smallPhoto('patchwork', 320, read), smallPhoto('patchwork', 320, read)])
    const third = await smallPhoto('patchwork', 320, read)
    expect(reads).toBe(1)
    expect(second).toEqual(first)
    expect(third).toEqual(first)
    expect(await measure(first!)).toEqual({ width: 320, height: 240, format: 'webp' })
    expect(first!.length).toBeLessThan((await file()).length / 10)
  })

  test('a picture is never enlarged', async () => {
    const narrow = await new Bun.Image(await file()).resize(400, 300).jpeg({ quality: 95 }).bytes()
    expect(await measure((await smallPhoto('narrow', 1280, async () => narrow))!)).toEqual({ width: 400, height: 300, format: 'webp' })
  })

  test('what cannot be made smaller is sent whole, and not tried again', async () => {
    const whole = await file()
    // The same small file, saying it is 65000 pixels each way.
    const huge = new Uint8Array(whole)
    let at = 2
    while (huge[at + 1]! < 0xC0 || huge[at + 1]! > 0xC2)
      at += 2 + (huge[at + 2]! << 8 | huge[at + 3]!)
    huge.set([0xFD, 0xE8, 0xFD, 0xE8], at + 5)
    expect((await new Bun.Image(huge, { maxPixels: 2 ** 32 }).metadata()).width).toBe(65000)
    for (const [name, bytes] of [['huge', huge], ['broken', whole.slice(0, 40)]] as const) {
      let reads = 0
      for (let i = 0; i < 2; i++) {
        expect(await smallPhoto(name, 640, async () => {
          reads++
          return bytes
        })).toBeNull()
      }
      expect(reads).toBe(1)
    }
  })

  test('a picture that is gone is not remembered', async () => {
    expect(await smallPhoto('later', 320, async () => null)).toBeNull()
    expect(await smallPhoto('later', 320, file)).not.toBeNull()
  })
})

describe('what a farm sells', () => {
  test('a price is read the way people write it', () => {
    expect(['3,50', '3.5', '€ 3', '12 EUR', ''].map(readPrice)).toEqual([350, 350, 300, 1200, null])
    for (const wrong of ['cheap', '-1', '0', '1.234,50', '3,505'])
      expect(readPrice(wrong)).toBeUndefined()
    for (const locale of ['en', 'de', 'nl'] as const)
      expect(readPrice(priceField(123456, locale))).toBe(123456)
  })

  test('a product needs a name; anything unknown becomes something known', () => {
    expect(readProduct(form({ name: 'E' }))).toEqual({ ok: false, reason: 'product_name' })
    expect(readProduct(form({ name: 'Eggs', category: 'gold', availability: 'maybe', month_12: '1', month_1: '1' }))).toEqual({ ok: true, values: { name: 'Eggs', category: 'other', description: '', price_cents: null, unit: '', season: '1,12', availability: 'available' } })
  })

  test('prices and seasons are written in the reader\'s language', () => {
    expect(priceText(null, 'kg', 'en')).toBe('')
    expect(priceText(280, 'kg', 'en')).toBe('€2.80 / kg')
    expect(priceText(280, '', 'de').replace(/\s/g, ' ')).toBe('2,80 €')
    expect(seasonText([], 'en')).toBe('')
    expect(seasonText([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], 'en')).toBe('')
    expect(seasonText([6], 'en')).toBe('June')
    expect(seasonText([1, 2, 11, 12], 'en')).toBe('November to February')
    expect(seasonText([4, 5, 9], 'de')).toBe('April bis Mai, September')
  })

  test('few ratings do not beat many good ones', () => {
    expect(ratingScore(5, 1)).toBeLessThan(ratingScore(4.5, 40))
    expect(ratingScore(5, 40)).toBeGreaterThan(ratingScore(4.5, 40))
  })

  test('nonsense in an address is left out', () => {
    expect(readReviewQuery(form({ sort: 'x', stars: '9', product: '-1', page: 'two' }))).toEqual({ sort: 'newest', words: '', page: 1 })
    expect(readReviewQuery(form({ sort: 'helpful', stars: '4', product: '0', page: '2' }))).toEqual({ sort: 'helpful', stars: 4, product: 0, words: '', page: 2 })
    expect(readFarmSearch(form({ sort: 'x', rating: '99' }))).toMatchObject({ sort: 'newest' })
  })
})

describe('where a farm is', () => {
  const spot = { latitude: 47.97123, longitude: 11.78456 }

  test('a position is two real numbers on the map', () => {
    expect(readPosition('47,97123', '11.784561')).toEqual(spot)
    for (const wrong of [['', '11'], ['95', '11'], ['x', 'y'], ['0', '0'], ['47', '181']])
      expect(readPosition(wrong[0], wrong[1])).toBeNull()
  })

  test('an area holds the farm and is the same for its neighbours', () => {
    const area = publicLocation({ ...spot, mapPrecision: 'area' })!
    expect(area).toMatchObject({ precision: 'area' })
    expect(distanceKm(area, spot) * 1000).toBeLessThanOrEqual(area.radius)
    expect(publicLocation({ latitude: 47.9611, longitude: 11.7651, mapPrecision: 'area' })).toEqual(area)
    expect(publicLocation({ latitude: null, longitude: null, mapPrecision: 'exact' })).toBeNull()
    expect(publicLocation({ ...spot, mapPrecision: 'exact' })).toEqual({ ...spot, precision: 'exact', radius: 0 })
  })

  test('directions lead to the spot only when the farm shows it', () => {
    const address = { street: 'Am Anger 4', postalCode: '85653', town: 'Aying' }
    expect(decodeURIComponent(directionsHref({ ...address, location: publicLocation({ ...spot, mapPrecision: 'exact' }) }))).toEndWith('route=;47.97123,11.78456')
    expect(directionsHref({ ...address, location: publicLocation({ ...spot, mapPrecision: 'area' }) })).toContain('/search?')
  })

  test('the page puts its pins on the drawing', () => {
    const location = publicLocation({ ...spot, mapPrecision: 'exact' })!
    const own = farmMap({ slug: 'hof', name: 'Hof', location })!
    expect([Math.round(own.spots[0]!.left), Math.round(own.spots[0]!.top), own.circle]).toEqual([50, 50, null])
    const around = farmMap({ slug: 'hof', name: 'Hof', location: publicLocation({ ...spot, mapPrecision: 'area' }) })!
    expect(around.spots).toEqual([])
    expect(around.circle!.width).toBeGreaterThan(5)
    const place = (slug: string, latitude: number) => ({ slug, name: slug, place: '', rating: null, reviewCount: 0, location: { ...location, latitude } })
    const both = directoryMap([place('south', 48), place('north', 52)], new Map([['north', 1]]), 'q=x', () => '')!
    expect(both.spots.map(pin => [pin.name, pin.mark])).toEqual([['south', ''], ['north', '1']])
    expect(both.spots[1]!.top).toBeLessThan(both.spots[0]!.top)
    expect(both.light).toStartWith('/api/farm-map/overview.svg?q=x&at=')
    expect(directoryMap([], new Map(), '', () => '')).toBeNull()
  })

  test('only tiles that exist, and of our part of the world', () => {
    expect([[0, 0, 0], [10, 545, 355]].map(([z, x, y]) => isServedTile(z!, x!, y!))).toEqual([true, true])
    expect([[10, 1, 1], [15, 1, 1], [3, 8, 0], [-1, 0, 0], [1.5, 0, 0]].map(([z, x, y]) => isServedTile(z!, x!, y!))).toEqual([false, false, false, false, false])
  })

  test('the browser finds the nearest farms itself', () => {
    expect(kilometres([48.137, 11.575], [52.52, 13.405])).toBeCloseTo(504, -1)
    const pin = (name: string, latitude: number) => ({ latitude, longitude: 11, mark: '', name, detail: '', href: '' })
    expect(nearestPins([pin('far', 52), pin('near', 48), pin('mid', 50)], [47.9, 11], 2).map(item => item.pin.name)).toEqual(['near', 'mid'])
  })

  test('search engines get the spot only of a farm that shows it, and prices as numbers', () => {
    const farm = { slug: 'hof', name: 'Hof', tagline: '', about: '', foundedYear: null, region: '', town: '', postalCode: '', street: '', phone: '', website: '', instagram: '', facebook: '', youtube: '', hours: null, cover: null, logo: null, rating: null, reviewCount: 0 }
    const goods = { name: 'Eggs', description: '', priceCents: 350, availability: 'out', hidden: false, photo: null, rating: 4.5, reviewCount: 2 }
    expect(farmStructuredDataNodes({ ...farm, location: publicLocation({ ...spot, mapPrecision: 'area' }) })[0]).not.toHaveProperty('geo')
    expect(farmStructuredDataNodes({ ...farm, location: publicLocation({ ...spot, mapPrecision: 'exact' }), catalog: [goods, { ...goods, hidden: true }] })[0]).toMatchObject({ geo: spot, makesOffer: [{ price: '3.50', availability: 'https://schema.org/OutOfStock', itemOffered: { name: 'Eggs', aggregateRating: { ratingValue: 4.5 } } }] })
  })
})

test('a farm without a cover gets the same landscape every time, and its own', () => {
  const farm = { slug: 'hof-eins', name: 'Hof <Eins>', tagline: '', products: ['Apples'], practices: [] }
  expect(sceneOf(farm)).toBe('orchard')
  expect(coverArt(farm)).toBe(coverArt({ ...farm }))
  expect(coverArt(farm)).not.toBe(coverArt({ ...farm, slug: 'hof-zwei' }))
  expect(coverArt(farm)).not.toContain('<Eins>')
})

test('public/farm-map.js is built from resources/maps (bun run build:farm-map)', async () => {
  const [first] = readFileSync('public/farm-map.js', 'utf8').split('\n', 1)
  expect(first).toBe(`/*! farm-map ${await farmMapSource()} */`)
})

test('the map cache forgets the oldest files when it is full', async () => {
  const cache = boundedFileCache(`cache-test-${crypto.randomUUID()}`, 100)
  for (const key of ['one', 'two', 'three']) {
    await cache.write(key, new Uint8Array(40))
    await Bun.sleep(5)
  }
  expect(await Promise.all(['one', 'two', 'three', 'four'].map(async key => (await cache.read(key))?.length ?? null))).toEqual([null, null, 40, null])
})
