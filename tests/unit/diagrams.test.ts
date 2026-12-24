import { describe, expect, test } from 'bun:test'
import { features } from '../../app/Support/content/features'
import {
  renderCapabilityDiagram,
  renderIntruderDetectionDiagram,
  renderLoopDiagram,
  renderPayloadMatrixDiagram,
  renderProtectionDiagram,
  renderSafetyGateDiagram,
  renderThermalSearchDiagram,
} from '../../app/Support/diagrams'
import { DEMO_BOUNDARY, DEMO_FARM, DEMO_FIELD, demoDetections, demoTreatedHectares, demoZones } from '../../app/Support/content/demo-field'
import { renderConfidenceHistogram, renderSeverityBar } from '../../app/Support/fieldmap'
import {
  renderAcousticBudgetDiagram,
  renderBraceGeometryDiagram,
  renderControlLoopDiagram,
  renderSafetyLadderDiagram,
  renderScoreGauge,
  renderVerticalPressureDiagram,
} from '../../app/Support/herding/diagrams'
import { ENVELOPES } from '../../app/Support/herding/envelope'

describe('marketing technical schematics', () => {
  test('loop diagrams render accessible SVG for all three stages', () => {
    for (const stage of ['scan', 'mark', 'treat'] as const) {
      const svg = renderLoopDiagram(stage, `Stage ${stage}`)
      expect(svg).toContain('<svg')
      expect(svg).toContain('role="img"')
      expect(svg).toContain(`<title>Stage ${stage}</title>`)
      expect(svg).not.toContain('—')
      expect(svg).not.toContain('–')
    }
  })

  test('thermal search diagram renders accessible SVG', () => {
    const svg = renderThermalSearchDiagram('Dawn thermal search')
    expect(svg).toContain('td-thermal-bg')
    expect(svg).toContain('<title>Dawn thermal search</title>')
  })

  test('non-lethal protection diagram renders standoff and sensory-only cues', () => {
    const svg = renderProtectionDiagram('Non-lethal protection <test>')
    expect(svg).toContain('td-standoff')
    expect(svg).toContain('td-wave')
    expect(svg).toContain('td-beam')
    expect(svg).toContain('&lt;test&gt;')
    expect(svg).not.toContain('—')
    expect(svg).not.toContain('–')
  })

  test('perimeter and intruder detection diagram renders geofence, privacy mask and observation standoff', () => {
    const svg = renderIntruderDetectionDiagram('Perimeter security <test>')
    expect(svg).toContain('GEOFENCED HOLDING')
    expect(svg).toContain('PRIVACY MASK')
    expect(svg).toContain('OBSERVE STANDOFF')
    expect(svg).toContain('td-standoff')
    expect(svg).toContain('&lt;test&gt;')
    expect(svg).not.toContain('—')
    expect(svg).not.toContain('–')
  })

  test('payload matrix and safety gate diagrams render valid accessible SVGs', () => {
    const payload = renderPayloadMatrixDiagram('Payload matrix')
    expect(payload).toContain('SHARED RTK AIRFRAME')
    expect(payload).toContain('AUDIO + SPOT')
    expect(payload).not.toContain('—')

    const gate = renderSafetyGateDiagram('Human gate')
    expect(gate).toContain('HUMAN GATE')
    expect(gate).toContain('LOGGED ACTION')
    expect(gate).not.toContain('—')
  })

  test('the safety gate, intruder and capability schematics speak the page\'s language', () => {
    // Every English label the three renderers draw, so a German or Dutch
    // diagram that still shows one of them is caught.
    const english = new Set<string>()
    const labels = (svg: string) => [...svg.matchAll(/<text[^>]*>([^<]+)<\/text>/g)].map(match => match[1]!)
    const render = (locale: 'en' | 'de' | 'nl') => [
      renderSafetyGateDiagram('Gate', locale),
      renderIntruderDetectionDiagram('Intruder', locale),
      ...features.map(feature => renderCapabilityDiagram(feature.slug, feature.name, locale)),
    ]
    for (const svg of render('en')) {
      for (const label of labels(svg)) {
        // Codes, band names and file formats read the same in every language.
        if (/[a-z]/i.test(label) && !/^(?:\d+|DOCK|RED-EDGE \/ NIR|EXPORT: PDF \/ CSV(?: \/ CAP)?|ALARM \+ CLIP)$/.test(label))
          english.add(label)
      }
    }
    expect(english.size).toBeGreaterThan(40)

    for (const locale of ['de', 'nl'] as const) {
      const leaked = render(locale).flatMap(labels).filter(label => english.has(label))
      expect({ locale, leaked }).toEqual({ locale, leaked: [] })
    }
  })

  test('every capability in the catalog gets a valid accessible technical schematic', () => {
    for (const feature of features) {
      const svg = renderCapabilityDiagram(feature.slug, feature.name)
      expect(svg).toContain('<svg')
      expect(svg).toContain('role="img"')
      expect(svg).not.toContain('—')
      expect(svg).not.toContain('–')
    }
  })

  test('field report confidence histogram and severity bar reflect the seeded detections', () => {
    const detections = demoDetections()
    const zones = demoZones(detections)
    const report = {
      sample: true as const,
      farm: DEMO_FARM.name,
      region: DEMO_FARM.region,
      field: DEMO_FIELD.name,
      crop: DEMO_FIELD.crop,
      hectares: DEMO_FIELD.hectares,
      boundary: DEMO_BOUNDARY,
      imagery: null,
      flownAt: '2026-04-14T06:40:00Z',
      durationMinutes: 28,
      resolutionCm: 1.0,
      treatedHectares: demoTreatedHectares(zones),
      treatedPercent: Number(((demoTreatedHectares(zones) / DEMO_FIELD.hectares) * 100).toFixed(1)),
      detections,
      zones,
      speciesBreakdown: [],
    }

    const hist = renderConfidenceHistogram(report)
    expect(hist).toContain('td-bar-review')
    expect(hist).toContain('td-bar-pass')
    expect(hist).toContain('&lt;60%')
    expect(hist).toContain('60% GATE')
    expect(hist).toContain('90-100%')

    const bar = renderSeverityBar(report)
    expect(bar).toContain('fill="var(--accent)"')
    expect(bar).toContain('fill="var(--crop)"')
  })

  test('herding engineering schematics render accessible SVGs with live figures and zero em-dashes', () => {
    const loop = renderControlLoopDiagram()
    expect(loop).toContain('VISION + KALMAN')
    expect(loop).toContain('STOCKDOG PILOT')
    expect(loop).toContain('EASA SETPOINT')
    expect(loop).toContain('TIERSCHG SEC. 3')

    const vertical = renderVerticalPressureDiagram(ENVELOPES.shy, 68, 44.2)
    expect(vertical).toContain('START 35 M')
    expect(vertical).toContain('PEAK 68 M')
    expect(vertical).toContain('SLANT &gt;= 40 M')
    expect(vertical).toContain('44.2 DB(A)')

    const acoustic = renderAcousticBudgetDiagram('sheep', ENVELOPES.shy, 44.2)
    expect(acoustic).toContain('SHEEP (+3.0 DB)')
    expect(acoustic).toContain('LIMIT 47 DB')
    expect(acoustic).toContain('PEAK 44.2 DB')

    const brace = renderBraceGeometryDiagram()
    expect(brace).toContain('OPEN ESCAPE')
    expect(brace).toContain('CONE')
    expect(brace).toContain('MAX PINCER &lt;= 120 DEG')

    const ladderOk = renderSafetyLadderDiagram(ENVELOPES.standard, 'arrived', 0, 24)
    expect(ladderOk).toContain('ZERO EASE-OFFS NEEDED')

    const ladderAbort = renderSafetyLadderDiagram(ENVELOPES.shy, 'aborted', 4, 82)
    expect(ladderAbort).toContain('REACHED RUNG 05')

    const gauge = renderScoreGauge(98, 'arrived')
    expect(gauge).toContain('>98<')
    expect(gauge).toContain('herd-gauge-arc-ok')

    for (const svg of [loop, vertical, acoustic, brace, ladderOk, ladderAbort, gauge]) {
      expect(svg).toContain('<svg')
      expect(svg).toContain('role="img"')
      expect(svg).not.toContain('—')
      expect(svg).not.toContain('–')
    }
  })
})
