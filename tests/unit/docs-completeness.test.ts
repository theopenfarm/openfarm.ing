import { describe, expect, it } from 'bun:test'
import { countWord, runDocsCompletenessAudit } from '../../app/Commands/DocsAudit'

describe('Documentation Wholeness, Accuracy & Link Integrity Gate', () => {
  it('verifies 1:1 parity across all CLI commands, models, jobs, capability counts, links, and copy hygiene', () => {
    const report = runDocsCompletenessAudit()

    expect(report.missingCommands).toEqual([])
    expect(report.missingModels).toEqual([])
    expect(report.missingJobs).toEqual([])
    expect(report.orphanGuides).toEqual([])
    expect(report.brokenLinks).toEqual([])
    expect(report.emDashFiles).toEqual([])
    expect(report.accuracyMismatches).toEqual([])
    expect(report.passed).toBe(true)
    expect(report.markdownFilesChecked).toBeGreaterThanOrEqual(70)
    expect(report.commandsChecked).toBeGreaterThanOrEqual(23)
    expect(report.modelsChecked).toBeGreaterThanOrEqual(19)
    expect(report.jobsChecked).toBeGreaterThanOrEqual(11)
  })

  it('writes counts the way the prose does', () => {
    expect([0, 7, 12, 16, 20, 21, 22, 40, 99].map(countWord)).toEqual(['zero', 'seven', 'twelve', 'sixteen', 'twenty', 'twenty-one', 'twenty-two', 'forty', 'ninety-nine'])
    expect(() => countWord(100)).toThrow(RangeError)
    expect(() => countWord(1.5)).toThrow(RangeError)
  })
})
