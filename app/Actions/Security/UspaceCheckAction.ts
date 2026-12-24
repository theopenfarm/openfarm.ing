import { AssessmentRefusal, defineAssessment, maybe, need } from '../../Support/assessment'
import { evaluateUspaceZones, MAX_ED269_ZONES, parseEd269Zones } from '../../Support/security/uspace-ed269'

export const UspaceCheckAction = defineAssessment({
  name: 'UspaceCheckAction',
  description: 'Evaluate EUROCAE ED-269 European U-Space geographical airspace zones against flight points',
  path: '/api/security/uspace-check',
  limit: 'uspace-check',
  fields: {
    flightPoints: need.array(need.array(need.number({ min: -180, max: 180 }), { minItems: 2, maxItems: 3 }), { minItems: 1, maxItems: 500 }),
    zones: maybe.json(`An ED-269 document or a list of its zones, 1 to ${MAX_ED269_ZONES}. Required, here or as ed269.`),
    ed269: maybe.json('The same as zones.'),
    atIso: maybe.timestamp(),
  },
  evaluate: (input) => {
    const zones = input.zones ?? input.ed269
    if (zones === undefined)
      throw new AssessmentRefusal('Required: zones. Airspace is only clear of the zones it was checked against.', ['zones'])
    return evaluateUspaceZones(input.flightPoints.map(([lon, lat]) => [lon!, lat!]), parseEd269Zones(zones), input.atIso)
  },
})
