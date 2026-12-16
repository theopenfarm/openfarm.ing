import { describe, expect, test } from 'bun:test'
import { features } from '../../app/Support/content/features'
import {
  renderCapabilityDiagram,
  renderLoopDiagram,
  renderPayloadMatrixDiagram,
  renderProtectionDiagram,
  renderSafetyGateDiagram,
  renderThermalSearchDiagram,
} from '../../app/Support/diagrams'
import { DEMO_FIELD, demoDetections, demoTreatedHectares, demoZones } from '../../app/Support/content/demo-field'
import { renderConfidenceHistogram, renderSeverityBar } from '../../app/Support/fieldmap'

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
      farm: DEMO_FIELD.farm,
      region: DEMO_FIELD.region,
      field: DEMO_FIELD.name,
      crop: DEMO_FIELD.crop,
      hectares: DEMO_FIELD.hectares,
      boundary: DEMO_FIELD.boundary,
      flownAt: DEMO_FIELD.flownAt,
      durationMinutes: DEMO_FIELD.durationMinutes,
      resolutionCm: DEMO_FIELD.resolutionCm,
      treatedHectares: demoTreatedHectares(zones),
      treatedPercent: Number(((demoTreatedHectares(zones) / DEMO_FIELD.hectares) * 100).toFixed(1)),
      detections,
      zones,
      speciesBreakdown: [],
    }

    const hist = renderConfidenceHistogram(report)
    expect(hist).toContain('td-bar-review')
    expect(hist).toContain('td-bar-pass')
    expect(hist).toContain('<75%')

    const bar = renderSeverityBar(report)
    expect(bar).toContain('fill="var(--accent)"')
    expect(bar).toContain('fill="var(--crop)"')
  })
})
