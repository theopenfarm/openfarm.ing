import process from 'node:process'
import { defineCommand, log } from '@stacksjs/cli'
import { buildProjectCycloneDxSbom } from '../Support/security/cra-sbom-slsa'

export default defineCommand({
  name: 'ops:sbom',
  description: 'Generate an EU Cyber Resilience Act (CRA) CycloneDX v1.5 JSON Software Bill of Materials summary',

  async handle() {
    try {
      const sbom = buildProjectCycloneDxSbom()
      log.info(`[ops:sbom] CycloneDX ${sbom.specVersion} application=${sbom.metadata.component.name}@${sbom.metadata.component.version} components=${sbom.components.length} sha256=${sbom.digestSha256.slice(0, 20)}...`)
    }
    catch (error) {
      log.error(`[ops:sbom] Fatal error: ${error instanceof Error ? error.message : String(error)}`)
      process.exitCode = 1
    }
    finally {
      await log.flush()
    }
  },
})
