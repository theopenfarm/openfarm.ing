import { describe, expect, test } from 'bun:test'
import { claimHosts, maskedEmail, websiteHasToken } from '../../app/Support/farms/claims'
import { cleanLine, cleanText, completeness, isCalendarDay, openingHours, publicPersonName, readDayHours, readEmail, readPhone, readPost, readProducts, readProfileSection, readSocial, readWebsite, slugBase } from '../../app/Support/farms/fields'
import { farmStructuredDataNodes } from '../../app/Support/structured-data'

const form = (values: Record<string, unknown>) => (key: string) => values[key]

describe('what a farm types into its page', () => {
  test('text loses control characters and cannot be taken for a translation', () => {
    expect(cleanLine('  Hof\u0000 \n Sonne  ', 20)).toBe('Hof Sonne')
    expect(cleanText('One\r\n\r\n\r\n\r\nTwo', 100)).toBe('One\n\nTwo')
    expect(cleanLine('{t:nav.trees}', 40)).not.toContain('{t:')
    expect(cleanText('{T:nav.trees}', 40).toLowerCase()).not.toContain('{t:')
    expect(cleanLine('x'.repeat(200), 160)).toHaveLength(160)
  })

  test('a website is completed, and anything that is not one is refused', () => {
    expect(readWebsite('hof-sonne.de')).toBe('https://hof-sonne.de')
    expect(readWebsite('http://hof-sonne.de/laden/')).toBe('http://hof-sonne.de/laden')
    expect(readWebsite('')).toBe('')
    for (const bad of ['javascript:alert(1)', 'data:text/html,x', 'https://user:secret@hof.de', 'localhost', 'no spaces allowed', 'ftp://hof.de'])
      expect(readWebsite(bad), bad).toBeNull()
  })

  test('a social page is on that network and nowhere else', () => {
    expect(readSocial('instagram', '@hofsonne')).toBe('https://www.instagram.com/hofsonne')
    expect(readSocial('facebook', 'https://www.facebook.com/hofsonne')).toBe('https://www.facebook.com/hofsonne')
    expect(readSocial('youtube', 'youtube.com/@hofsonne')).toBe('https://youtube.com/@hofsonne')
    for (const bad of ['https://instagram.com.evil.example/x', 'https://evil.example/instagram.com', 'http://instagram.com/x', 'https://instagram.com'])
      expect(readSocial('instagram', bad), bad).toBeNull()
  })

  test('email addresses and phone numbers', () => {
    expect(readEmail(' Info@Hof-Sonne.DE ')).toBe('info@hof-sonne.de')
    for (const bad of ['info@hof', 'one,two@hof.de', 'Hof <info@hof.de>', 'info@hof.de;x@y.de'])
      expect(readEmail(bad), bad).toBeNull()
    expect(readEmail('a@b.de,c@d.de')).toBeNull()
    expect(readPhone('+49 (0)861 123-45')).toBe('+49 (0)861 123-45')
    expect(readPhone('call me')).toBeNull()
    expect(readPhone('12')).toBeNull()
  })

  test('opening hours the way people write them', () => {
    expect(readDayHours('9-12, 14:00-18:30')).toEqual([['09:00', '12:00'], ['14:00', '18:30']])
    expect(readDayHours('14-18 und 9-12')).toEqual([['09:00', '12:00'], ['14:00', '18:00']])
    expect(readDayHours('8.30 bis 12 Uhr')).toEqual([['08:30', '12:00']])
    expect(readDayHours('0-24')).toEqual([['00:00', '24:00']])
    expect(readDayHours('')).toEqual([])
    for (const bad of ['18-9', '9-25', '9:75-12', 'mornings', '9-12, 11-14', '9'])
      expect(readDayHours(bad), bad).toBeNull()
    expect(openingHours('not json')).toBeNull()
    expect(openingHours('[[],[],[],[],[],[],[]]')).toBeNull()
  })

  test('products are listed once and fit their column', () => {
    expect(readProducts('Eggs, eggs;  Apple  juice\nHoney,,')).toBe('Eggs, Apple juice, Honey')
    expect(readProducts(Array.from({ length: 60 }, (_, i) => `Product number ${i} with a long name`).join(',')).length).toBeLessThanOrEqual(600)
  })

  test('each section reads only its own fields and says what is wrong', () => {
    expect(readProfileSection('basics', form({ name: 'Hof Sonne', hectares: '12,34', founded_year: '1921', email: 'x' }))).toEqual({ ok: true, values: { name: 'Hof Sonne', tagline: '', about: '', founded_year: 1921, hectares: 12.3 } })
    expect(readProfileSection('basics', form({ name: 'x' }))).toEqual({ ok: false, reason: 'name' })
    expect(readProfileSection('basics', form({ name: 'Hof', founded_year: '2999' }))).toEqual({ ok: false, reason: 'year' })
    expect(readProfileSection('basics', form({ name: 'Hof', hectares: '-1' }))).toEqual({ ok: false, reason: 'hectares' })
    expect(readProfileSection('contact', form({ website: 'javascript:x' }))).toEqual({ ok: false, reason: 'website' })
    expect(readProfileSection('hours', form({ day_0: 'whenever' }))).toEqual({ ok: false, reason: 'hours' })
    const ticked = readProfileSection('offer', form({ practice_organic: '1', offer_box: '1', offer_nonsense: '1' }))
    expect(ticked).toEqual({ ok: true, values: { practices: 'organic', offers: 'box', amenities: '', products: '' } })
    expect(readProfileSection('offer', form({ practices: ['pasture', 'organic', 'made-up'], offers: [] }))).toEqual({ ok: true, values: { practices: 'organic,pasture', offers: '', amenities: '', products: '' } })
  })

  test('a post needs a title and a text, and an event its day', () => {
    expect(readPost(form({ kind: 'news', title: 'Open day', body: 'Come by' }))).toEqual({ kind: 'news', title: 'Open day', body: 'Come by', happensOn: null, startsAt: null, endsAt: null })
    expect(readPost(form({ kind: 'event', title: 'Open day', body: 'Come by' }))).toBeNull()
    expect(readPost(form({ kind: 'event', title: 'Open day', body: 'Come by', happens_on: '2027-05-01' }))?.happensOn).toBe('2027-05-01')
    const event = (values: Record<string, string>) => readPost(form({ kind: 'event', title: 'Open day', body: 'Come by', happens_on: '2027-05-01', ...values }))
    expect(event({ starts_at: '10:00', ends_at: '16:00' })).toMatchObject({ startsAt: '10:00', endsAt: '16:00' })
    for (const bad of [{ ends_at: '16:00' }, { starts_at: '16:00', ends_at: '10:00' }, { starts_at: '25:00' }, { starts_at: 'noon' }])
      expect(event(bad as Record<string, string>), JSON.stringify(bad)).toBeNull()
    expect(readPost(form({ kind: 'news', title: 'Open day', body: 'Come by', starts_at: '10:00' }))?.startsAt).toBeNull()
    expect(isCalendarDay('2027-02-30')).toBeFalse()
    expect(isCalendarDay('2027-13-01')).toBeFalse()
  })

  test('addresses of pages keep to letters every keyboard has', () => {
    expect(slugBase('Hof Grünwald & Söhne')).toBe('hof-gruenwald-soehne')
    expect(slugBase('Ferme de l\'Étoile')).toBe('ferme-de-l-etoile')
    expect(slugBase('農場')).toBe('farm')
  })

  test('a reviewer is a first name and an initial', () => {
    expect(publicPersonName('Anna Maria Huber')).toBe('Anna H.')
    expect(publicPersonName('Anna')).toBe('Anna')
    expect(publicPersonName('anna@example.test')).toBe('')
  })

  test('completeness counts what is there', () => {
    const empty = { tagline: '', about: '', town: '', region: '', email: '', phone: '', website: '', products: [], practices: [], offers: [], hours: null, hoursNote: '', cover: null, logo: null, gallery: [], posts: 0, location: null, catalog: [] }
    expect(completeness(empty).percent).toBe(0)
    const full = { ...empty, tagline: 'x', about: 'x'.repeat(80), town: 'A', region: 'B', phone: '1', products: ['x'], offers: ['x'], hoursNote: 'x', cover: {}, logo: {}, gallery: [1, 2, 3], posts: 1, location: {}, catalog: [{}] }
    expect(completeness(full)).toEqual({ percent: 100, open: [] })
    expect(completeness({ ...full, logo: null }).open).toEqual(['logo'])
  })
})

describe('proof that a farm is somebody\'s', () => {
  test('the address on the listing is only hinted at', () => {
    expect(maskedEmail('kontakt@hof-sonne.de')).toBe('k***@hof-sonne.de')
  })

  test('the file is looked for with and without www, and nowhere else', async () => {
    expect(claimHosts('https://www.hof.example/laden')).toEqual(['www.hof.example', 'hof.example'])
    expect(claimHosts('https://hof.example:8443')).toEqual([])
    const asked: string[] = []
    const answers = (body: string, status = 200) => async (url: string) => {
      asked.push(url)
      return new Response(body, { status })
    }
    expect(await websiteHasToken('https://hof.example/x', 'openfarm-claim-abc', answers('openfarm-claim-abc\n'))).toBeTrue()
    expect(asked).toEqual(['https://hof.example/.well-known/openfarm-claim.txt'])
    expect(await websiteHasToken('https://hof.example', 'openfarm-claim-abc', answers('openfarm-claim-abcdef'))).toBeFalse()
    expect(await websiteHasToken('https://hof.example', 'openfarm-claim-abc', answers('openfarm-claim-abc', 404))).toBeFalse()
    expect(await websiteHasToken('https://hof.example', 'openfarm-claim-abc', async () => { throw new Error('no answer') })).toBeFalse()
  })
})

test('search engines are told what the page says and nothing more', () => {
  const [business] = farmStructuredDataNodes({ slug: 'hof', name: 'Hof', tagline: 'Good', about: '', foundedYear: null, region: 'Bayern', town: '', postalCode: '', street: '', phone: '', website: '', instagram: '', facebook: '', youtube: '', hours: [[['09:00', '12:00']], [], [], [], [], [], []], cover: null, logo: null, rating: null, reviewCount: 0 })
  expect(business).toMatchObject({ '@type': 'LocalBusiness', 'name': 'Hof', 'address': { addressRegion: 'Bayern' }, 'openingHoursSpecification': [{ dayOfWeek: 'https://schema.org/Monday', opens: '09:00', closes: '12:00' }] })
  for (const absent of ['aggregateRating', 'telephone', 'sameAs', 'image', 'foundingDate'])
    expect(business).not.toHaveProperty(absent)
})
