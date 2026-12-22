

/**
 * Privacy-preserving anonymised Rural Watch advisory for neighbouring farms
 * (zero imagery, zero exact coordinates, district-level direction & threat class only).
 */
export function buildCooperativeAdvisory(incident: {
  threatKind: string
  subject: string
  severity: string
  createdAt: string
}, regionLabel = 'Local district') {
  return {
    region: regionLabel,
    threatClass: incident.threatKind,
    subject: incident.subject,
    severity: incident.severity,
    observedWindow: incident.createdAt.slice(0, 16),
    containsPersonalData: false,
    advisory: incident.threatKind === 'predator'
      ? `Verified ${incident.subject.replace(/_/g, ' ')} activity reported in ${regionLabel}. Consider elevated night sensitivity on outlying pastures.`
      : `Verified ${incident.threatKind.replace(/_/g, ' ')} alert reported in ${regionLabel}. Verify yard gates and machinery security.`,
  }
}
