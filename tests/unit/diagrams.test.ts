import { describe, expect, test } from 'bun:test'
import {
  renderLoopDiagram,
  renderProtectionDiagram,
  renderThermalSearchDiagram,
} from '../../app/Support/diagrams'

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
})
