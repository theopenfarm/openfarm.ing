import { twoFactorQrCode } from '@stacksjs/auth'
import { escapeXml, toAtomIso } from '../trees/catalog'
import { publicFarmPage } from './profiles'

/** A farm's page in other forms: a news feed and a code to print on a sign. */

export const farmUrl = (slug: string): string => `https://openfarm.ing/farms/${encodeURIComponent(slug)}`

/** An RFC 4287 Atom feed of what a farm posted, or null when there is no such page. */
export async function buildFarmPostsAtomXml(slug: unknown): Promise<string | null> {
  const farm = await publicFarmPage(slug)
  if (!farm)
    return null
  const pageUrl = farmUrl(farm.slug)
  const feedUrl = `https://openfarm.ing/api/farm-profiles/${encodeURIComponent(farm.slug)}/updates.xml`
  // A farm that has posted nothing yet was last changed when its page went up.
  const fallback = toAtomIso(farm.publishedAt, '2026-01-01T00:00:00.000Z')
  const entries = farm.posts.map((post) => {
    const url = `${pageUrl}#post-${post.id}`
    return [
      '  <entry>',
      `    <id>${escapeXml(url)}</id>`,
      `    <title>${escapeXml(post.title)}</title>`,
      `    <updated>${escapeXml(toAtomIso(post.createdAt, fallback))}</updated>`,
      `    <link rel="alternate" href="${escapeXml(url)}"/>`,
      `    <category term="${escapeXml(post.kind)}"/>`,
      `    <summary type="text">${escapeXml(post.body)}</summary>`,
      '  </entry>',
    ].join('\n')
  })
  return [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<feed xmlns="http://www.w3.org/2005/Atom">',
    `  <id>${escapeXml(feedUrl)}</id>`,
    `  <title>${escapeXml(farm.name)}</title>`,
    ...(farm.tagline ? [`  <subtitle>${escapeXml(farm.tagline)}</subtitle>`] : []),
    `  <updated>${escapeXml(toAtomIso(farm.posts[0]?.createdAt, fallback))}</updated>`,
    `  <link rel="self" type="application/atom+xml" href="${escapeXml(feedUrl)}"/>`,
    `  <link rel="alternate" type="text/html" href="${escapeXml(pageUrl)}"/>`,
    `  <author><name>${escapeXml(farm.name)}</name></author>`,
    ...entries,
    '</feed>',
    '',
  ].join('\n')
}

/**
 * The address of a farm's page as a QR code, for a sign at the gate or the
 * farm shop. The framework draws it for two-factor setup and titles it so;
 * here it says where it leads.
 */
export function farmQrSvg(slug: string): string {
  const url = farmUrl(slug)
  return twoFactorQrCode(url, 480)
    .replace(/aria-label="[^"]*"/, `aria-label="${escapeXml(url)}"`)
    .replace(/<title>[^<]*<\/title>/, `<title>${escapeXml(url)}</title>`)
}
