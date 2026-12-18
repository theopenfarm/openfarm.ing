import { defineCommand, log } from '@stacksjs/cli'
import { buildProjectCycloneDxSbom } from '../Support/security/cra-sbom-slsa'

export default defineCommand({
  name: 'ops:sbom',
  description: 'Generate an EU Cyber Resilience Act (CRA) CycloneDX v1.5 JSON Software Bill of Materials summary',

  async handle() {
    const sbom = buildProjectCycloneDxSbom()
    log.info(`[ops:sbom] CycloneDX ${sbom.specVersion} application=${sbom.metadata.component.name}@${sbom.metadata.component.version} components=${sbom.components.length} sha256=${sbom.digestSha256.slice(0, 20)}...`)
  },
})
