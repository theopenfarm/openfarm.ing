import { describe, expect, test } from 'bun:test'
import { capabilityStructuredData } from '../../app/Support/structured-data'

const feature = { slug: 'wildlife-rescue', name: '{t:features.wildlife-rescue.name}', summary: '{t:features.wildlife-rescue.summary}' }

describe('capability structured data', () => {
  const nodes = JSON.parse(capabilityStructuredData(feature, '{t:groups.features.detect.label}')) as Record<string, unknown>[]

  test('describes the capability as a Service Open Farming provides', () => {
    expect(nodes[0]).toEqual({
      '@context': 'https://schema.org',
      '@type': 'Service',
      'name': feature.name,
      'description': feature.summary,
      'serviceType': '{t:groups.features.detect.label}',
      'url': 'https://openfarm.ing/{t:og.localePrefix}features/wildlife-rescue',
      'provider': { '@type': 'Organization', 'name': 'Open Farming', 'url': 'https://openfarm.ing' },
    })
  })

  test('keeps the breadcrumb trail ending at the same page', () => {
    const items = nodes[1]!.itemListElement as { item: string }[]
    expect(nodes[1]!['@type']).toBe('BreadcrumbList')
    expect(items.map(item => item.item)).toEqual([
      'https://openfarm.ing/{t:og.localePrefix}',
      'https://openfarm.ing/{t:og.localePrefix}features',
      'https://openfarm.ing/{t:og.localePrefix}features/wildlife-rescue',
    ])
  })

  test('cannot close its script element', () => {
    const json = capabilityStructuredData({ ...feature, summary: '</script><script>alert(1)</script>' }, 'x')
    expect(json).not.toContain('</script')
    expect((JSON.parse(json) as { description: string }[])[0]!.description).toBe('</script><script>alert(1)</script>')
  })
})
