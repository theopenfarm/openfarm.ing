import { describe, expect, it } from 'bun:test'
import { runDocsCompletenessAudit } from '../../app/Commands/DocsAudit'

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
})
