import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { assessmentRefusal, bodyOrForm, defineAssessment, maybe, need, parseAssessmentInput, publishOperations } from '../../Support/assessment'
import { evaluateGermanAirspacePermits } from '../../Support/fleet/easa-airspace-permits'
import { evaluateBatteryChargingFireSafety } from '../../Support/fleet/easa-battery-charging-fire'
import { evaluateEasaCrossBorderCompliance } from '../../Support/fleet/easa-crossborder'
import { evaluateGeoCagingAndGrb } from '../../Support/fleet/easa-geo-caging-grb'
import { evaluateEasaLucAndOmCompliance } from '../../Support/fleet/easa-luc-om'
import { evaluateCampMaintenance } from '../../Support/fleet/easa-maintenance-camp'
import { buildEccairs2OccurrenceExport, EASA_OCCURRENCE_KINDS, listEasaOccurrences, markEasaOccurrenceReported, recordEasaOccurrence, releaseOccurrenceGrounding, summarizeEasaOccurrences } from '../../Support/fleet/easa-occurrence'
import { EASA_AIRSPACE_CLASSES, EASA_OPERATION_MODES, EASA_PILOT_CERTIFICATES, EASA_POPULATION_DENSITIES, EASA_UAS_CLASSES, evaluateEasaOperation } from '../../Support/fleet/easa-operations'
import { EASA_PREDEFINED_SCENARIOS, evaluateEasaPdraSts } from '../../Support/fleet/easa-pdra-sts'
import { evaluateWeatherIcingAndKp } from '../../Support/fleet/easa-weather-icing-notam'
import { evaluatePilotCurrency } from '../../Support/fleet/pilot-currency'
import { evaluateRedAndBatteryCompliance, RADIO_BANDS } from '../../Support/fleet/red-battery-compliance'
import { evaluateSoraOsoReadiness, SORA_ROBUSTNESS_LEVELS, SORA_SAILS } from '../../Support/fleet/sora-oso'
import { evaluateUspaceConformance } from '../../Support/fleet/uspace-conformance'
import { seeOther, wantsHtml } from '../../Support/formResponse'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { openFarmProblemResponse } from '../../Support/security/evidence-sanitizer'
import { recordHoldingAudit } from '../../Support/security/holding-audit'
import { enteredTime } from '../../Support/local-time'
import { requireScopedHolding } from '../../Support/session'

/**
 * `POST /api/fleet/easa-operation-check`
 * Strict EASA (EU) 2019/947 & 2019/945, LuftVO §21h, LuftVG §37/§43, and SORA 2.5
 * operation category, remote pilot competency, Remote ID, and insurance gate.
 */
export const EasaOperationCheckAction = defineAssessment({
  name: 'EasaOperationCheckAction',
  description: 'Evaluate EASA (EU) 2019/947 & 2019/945 category, remote pilot competency, SORA SAIL, Remote ID, LuftVO §21h zones, and aviation liability cover',
  path: '/api/fleet/easa-operation-check',
  limit: 'fleet-easa-operation-check',
  fields: {
    mtomKg: need.number({ min: 0.01, max: 1000 }),
    uasClassMark: need.oneOf(EASA_UAS_CLASSES),
    operationMode: need.oneOf(EASA_OPERATION_MODES),
    plannedAltitudeAglM: need.number({ min: 0, max: 5000 }),
    populationDensity: need.oneOf(EASA_POPULATION_DENSITIES),
    airspaceClass: need.oneOf(EASA_AIRSPACE_CLASSES),
    overUninvolvedPeople: need.boolean(),
    overAssembliesOfPeople: need.boolean(),
    horizontalDistanceToUninvolvedM: need.number({ min: 0, max: 100_000 }),
    distanceToResidentialAreaM: need.number({ min: 0, max: 100_000 }),
    dropsMaterialOrSprays: need.boolean(),
    isNightFlight: need.boolean(),
    greenAntiCollisionStrobeActive: need.boolean(),
    directRemoteIdActive: need.boolean(),
    geoAwarenessUpdated: need.boolean(),
    operatorRegistrationId: need.string({ maxLength: 60 }),
    pilotAgeYears: need.integer({ min: 0, max: 120 }),
    pilotCertificate: need.oneOf(EASA_PILOT_CERTIFICATES),
    pilotCertificateExpiresAtIso: maybe.timestamp(),
    insuranceExpiresAtIso: need.timestamp(),
    liabilityCoverEur: need.number({ min: 0, max: 1_000_000_000 }),
    specificAuthorisationRef: maybe.string({ maxLength: 120 }),
    specificAuthorisationExpiresAtIso: maybe.timestamp(),
    specificAuthorisationMaxAglM: maybe.number({ min: 1, max: 5000 }),
    c2LowSpeedModeActive: maybe.boolean(),
    distanceToAirfieldM: need.number({ min: 0, max: 100_000 }),
    distanceToFederalHighwayOrRailM: need.number({ min: 0, max: 100_000 }),
    distanceToHospitalOrEmergencyM: need.number({ min: 0, max: 100_000 }),
    insideNatureReserve: need.boolean(),
    natureReserveExemptionGranted: maybe.boolean(),
    overResidentialProperty: need.boolean(),
    residentialPropertyOwnerConsent: maybe.boolean(),
    uspaceFlightAuthorisationId: maybe.string({ maxLength: 120 }),
    evaluatedAtIso: maybe.timestamp(),
  },
  evaluate: evaluateEasaOperation,
})

const occurrenceRecordFields = {
  assetSerial: need.string({ maxLength: 64 }),
  kind: need.oneOf(EASA_OCCURRENCE_KINDS),
  occurredAtIso: need.timestamp(),
  becameAwareAtIso: maybe.timestamp(),
  summary: need.string({ maxLength: 1000 }),
  locationDescription: maybe.string({ maxLength: 240 }),
}

const occurrenceReportFields = {
  occurrenceId: need.string({ maxLength: 64 }),
  eccairsReference: need.string({ maxLength: 120 }),
  correctiveAction: maybe.string({ maxLength: 1000 }),
}

export const EasaOccurrenceListAction = new Action({
  name: 'EasaOccurrenceListAction',
  description: 'List Reg. (EU) 376/2014 & (EU) 2019/947 Art. 19(2) aviation occurrences and 72-hour ECCAIRS reporting deadlines',
  method: 'GET',

  async handle(request: RequestInstance) {
    await rateLimit('fleet-easa-occurrences-list', 60).per('minute')
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers }, 'security:read', { problemJson: true })
    if (!scoped.ok)
      return scoped.response
    const format = String(request.get('format') ?? 'json').trim().toLowerCase()
    if (format === 'eccairs') {
      const payload = buildEccairs2OccurrenceExport(scoped.farmId)
      return new Response(JSON.stringify(payload, null, 2), {
        status: 200,
        headers: {
          ...scoped.headers,
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Disposition': `attachment; filename="openfarming-eccairs2-farm-${scoped.farmId}.json"`,
          'X-Eccairs-Sha256': payload.exportSha256,
        },
      })
    }
    return Response.json({
      ok: true,
      data: {
        summary: summarizeEasaOccurrences(scoped.farmId),
        occurrences: listEasaOccurrences(scoped.farmId),
      },
    }, { headers: scoped.headers })
  },
})

const occurrenceReleaseFields = {
  occurrenceId: need.string({ maxLength: 64 }),
  evidence: need.string({ maxLength: 1000 }),
}

publishOperations('/api/fleet/occurrences', 'operation', { record: occurrenceRecordFields, mark_reported: occurrenceReportFields, release_grounding: occurrenceReleaseFields })

export const EasaOccurrenceRecordAction = new Action({
  name: 'EasaOccurrenceRecordAction',
  description: 'Record a Reg. (EU) 376/2014 aviation occurrence (72h ECCAIRS deadline), log authority filing reference, or release airframe grounding hold',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('fleet-easa-occurrences-write', 60).per('minute')
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers }, 'security:write', { problemJson: true })
    if (!scoped.ok)
      return scoped.response

    const htmlMode = wantsHtml(request)
    const entered = bodyOrForm(request, {
      operation: 'operation',
      assetSerial: 'asset_serial',
      kind: 'kind',
      occurredAtIso: 'occurred_at_iso',
      becameAwareAtIso: 'became_aware_at_iso',
      summary: 'summary',
      locationDescription: 'location_description',
      occurrenceId: 'occurrence_id',
      eccairsReference: 'eccairs_reference',
      correctiveAction: 'corrective_action',
      evidence: 'evidence',
    })
    const body = { ...entered, occurredAtIso: enteredTime(entered.occurredAtIso) }
    const op = parseAssessmentInput({ operation: maybe.oneOf(['record', 'mark_reported', 'release_grounding']) }, body)
    if (!op.ok)
      return htmlMode ? seeOther(`/dashboard/fleet?farm=${scoped.farmId}&e=occurrence`, request) : assessmentRefusal(op, scoped.headers)

    const actor = String(scoped.actor.email ?? (scoped.actor.apiKeyId ? `api_key:${scoped.actor.apiKeyId}` : `user:${scoped.actor.userId}`))
    if (op.input.operation === 'release_grounding') {
      const parsed = parseAssessmentInput(occurrenceReleaseFields, body)
      if (!parsed.ok)
        return htmlMode ? seeOther(`/dashboard/fleet?farm=${scoped.farmId}&e=occurrence`, request) : assessmentRefusal(parsed, scoped.headers)
      try {
        const updated = releaseOccurrenceGrounding({ ...parsed.input, farmId: scoped.farmId, inspector: actor })
        if (!updated) {
          if (htmlMode)
            return seeOther(`/dashboard/fleet?farm=${scoped.farmId}&e=occurrence`, request)
          return openFarmProblemResponse({
            status: 404,
            code: 'occurrence_not_found',
            title: 'Aviation occurrence not found',
            detail: `No occurrence "${parsed.input.occurrenceId}" exists on this holding.`,
          })
        }
        recordHoldingAudit(scoped.farmId, {
          actor,
          action: 'fleet.easa_occurrence.release_grounding',
          target: `occurrence:${updated.occurrenceId}`,
          metadata: { assetSerial: updated.assetSerial, recordSha256: updated.recordSha256 },
        })
        return htmlMode
          ? seeOther(`/dashboard/fleet?farm=${scoped.farmId}&ok=occurrence_released`, request)
          : Response.json({ ok: true, data: updated }, { headers: scoped.headers })
      }
      catch (error) {
        return htmlMode
          ? seeOther(`/dashboard/fleet?farm=${scoped.farmId}&e=occurrence`, request)
          : assessmentRefusal({ error: error instanceof Error ? error.message : 'Unable to release occurrence grounding.' }, scoped.headers)
      }
    }
    if (op.input.operation === 'mark_reported') {
      const parsed = parseAssessmentInput(occurrenceReportFields, body)
      if (!parsed.ok)
        return htmlMode ? seeOther(`/dashboard/fleet?farm=${scoped.farmId}&e=occurrence`, request) : assessmentRefusal(parsed, scoped.headers)
      try {
        const updated = markEasaOccurrenceReported({ ...parsed.input, farmId: scoped.farmId, actor })
        if (!updated) {
          if (htmlMode)
            return seeOther(`/dashboard/fleet?farm=${scoped.farmId}&e=occurrence`, request)
          return openFarmProblemResponse({
            status: 404,
            code: 'occurrence_not_found',
            title: 'Aviation occurrence not found',
            detail: `No occurrence "${parsed.input.occurrenceId}" exists on this holding.`,
          })
        }
        recordHoldingAudit(scoped.farmId, {
          actor,
          action: 'fleet.easa_occurrence.mark_reported',
          target: `occurrence:${updated.occurrenceId}`,
          metadata: { assetSerial: updated.assetSerial, eccairsReference: updated.eccairsReference },
        })
        return htmlMode
          ? seeOther(`/dashboard/fleet?farm=${scoped.farmId}&ok=occurrence_reported`, request)
          : Response.json({ ok: true, data: updated }, { headers: scoped.headers })
      }
      catch (error) {
        return htmlMode
          ? seeOther(`/dashboard/fleet?farm=${scoped.farmId}&e=occurrence`, request)
          : assessmentRefusal({ error: error instanceof Error ? error.message : 'Unable to update occurrence.' }, scoped.headers)
      }
    }

    const parsed = parseAssessmentInput(occurrenceRecordFields, body)
    if (!parsed.ok)
      return htmlMode ? seeOther(`/dashboard/fleet?farm=${scoped.farmId}&e=occurrence`, request) : assessmentRefusal(parsed, scoped.headers)
    try {
      const record = recordEasaOccurrence({ ...parsed.input, farmId: scoped.farmId, recordedBy: actor })
      recordHoldingAudit(scoped.farmId, {
        actor,
        action: 'fleet.easa_occurrence.record',
        target: `occurrence:${record.occurrenceId}`,
        metadata: { assetSerial: record.assetSerial, kind: record.kind, groundingRequired: record.groundingRequired, reportingDeadlineAt: record.reportingDeadlineAt },
      })
      return htmlMode
        ? seeOther(`/dashboard/fleet?farm=${scoped.farmId}&ok=occurrence_recorded`, request)
        : Response.json({ ok: true, data: record }, { status: 201, headers: scoped.headers })
    }
    catch (error) {
      return htmlMode
        ? seeOther(`/dashboard/fleet?farm=${scoped.farmId}&e=occurrence`, request)
        : assessmentRefusal({ error: error instanceof Error ? error.message : 'Unable to record occurrence.' }, scoped.headers)
    }
  },
})

export const SoraOsoCheckAction = defineAssessment({
  name: 'SoraOsoCheckAction',
  description: 'Verify EASA SORA 2.5 Operational Safety Objectives (OSO #01-#24), ERP, and Step #9 enhanced containment against SAIL I-VI',
  path: '/api/fleet/sora-oso-check',
  limit: 'fleet-sora-oso-check',
  fields: {
    sail: need.oneOf(SORA_SAILS),
    oso01OperatorCompetence: need.oneOf(SORA_ROBUSTNESS_LEVELS),
    oso02UasDesignAndManufacturing: need.oneOf(SORA_ROBUSTNESS_LEVELS),
    oso03MaintenanceProgram: need.oneOf(SORA_ROBUSTNESS_LEVELS),
    oso05SystemSafetyReliability: need.oneOf(SORA_ROBUSTNESS_LEVELS),
    oso06C3LinkPerformance: need.oneOf(SORA_ROBUSTNESS_LEVELS),
    oso08OperationsManual: need.oneOf(SORA_ROBUSTNESS_LEVELS),
    oso09RemoteCrewTraining: need.oneOf(SORA_ROBUSTNESS_LEVELS),
    oso10SafeRecoveryContainment: need.oneOf(SORA_ROBUSTNESS_LEVELS),
    oso16MultiCrewCoordination: need.oneOf(SORA_ROBUSTNESS_LEVELS),
    oso18FlightEnvelopeProtection: need.oneOf(SORA_ROBUSTNESS_LEVELS),
    oso23EnvironmentalConditions: need.oneOf(SORA_ROBUSTNESS_LEVELS),
    oso24AdverseWeatherQualification: need.oneOf(SORA_ROBUSTNESS_LEVELS),
    erpRobustness: need.oneOf(SORA_ROBUSTNESS_LEVELS),
    adjacentPopulatedOrControlledAirspace: need.boolean(),
    independentFtsVerified: need.boolean(),
    operationsManualVersion: need.string({ maxLength: 64 }),
  },
  evaluate: evaluateSoraOsoReadiness,
})

export const PilotCurrencyAction = defineAssessment({
  name: 'PilotCurrencyAction',
  description: 'Verify EASA remote pilot 90-day currency, annual emergency drill, zero-tolerance alcohol (LuftVO §4a), and ArbZG duty/rest limits',
  path: '/api/fleet/pilot-currency',
  limit: 'fleet-pilot-currency',
  fields: {
    pilotId: need.string({ maxLength: 64 }),
    operationCategory: need.oneOf(['open', 'sts', 'specific_sora'] as const),
    certificateExpiresAtIso: need.timestamp(),
    flightsLast90DaysOnType: need.integer({ min: 0, max: 10_000 }),
    hoursLast90DaysOnType: need.number({ min: 0, max: 2000 }),
    lastEmergencyDrillDateIso: need.timestamp(),
    bloodAlcoholPromille: need.number({ min: 0, max: 10 }),
    psychoactiveOrMedicalImpairment: need.boolean(),
    dutyHoursLast24h: need.number({ min: 0, max: 24 }),
    restHoursSinceLastDuty: need.number({ min: 0, max: 168 }),
    evaluatedAtIso: maybe.timestamp(),
  },
  evaluate: evaluatePilotCurrency,
})

export const RedBatteryCheckAction = defineAssessment({
  name: 'RedBatteryCheckAction',
  description: 'Verify EU RED 2014/53/EU radio bands & EIRP caps plus ADR UN 3480/3481, UN 38.3, and EU 2023/1542 Digital Battery Passport compliance',
  path: '/api/fleet/red-battery-check',
  limit: 'fleet-red-battery-check',
  fields: {
    radioLinks: need.array(need.object({
      label: need.string({ maxLength: 80 }),
      band: need.oneOf(RADIO_BANDS),
      eirpDbm: need.number({ min: -30, max: 60 }),
      dutyCyclePct: maybe.number({ min: 0, max: 100 }),
      ceMarkedAndRedDocOnFile: need.boolean(),
    }), { minItems: 1, maxItems: 16 }),
    batteryEnergyWh: need.number({ min: 1, max: 500_000 }),
    un383TestSummaryOnFile: need.boolean(),
    packSwollenOrDamaged: need.boolean(),
    adrP911ContainmentUsed: maybe.boolean(),
    storageStateOfChargePct: need.number({ min: 0, max: 100 }),
    roadTransportPlanned: need.boolean(),
    adrClass9DocsAndPackagingReady: maybe.boolean(),
    digitalBatteryPassportId: maybe.string({ maxLength: 120 }),
    evaluatedAtIso: maybe.timestamp(),
  },
  evaluate: evaluateRedAndBatteryCompliance,
})

export const UspaceConformanceAction = defineAssessment({
  name: 'UspaceConformanceAction',
  description: 'Evaluate EU U-Space Reg. (EU) 2021/664 Art. 4 DAR evacuation, Art. 8 NetRID heartbeat, Art. 10 4D conformance, and Art. 11 traffic link',
  path: '/api/fleet/uspace-conformance',
  limit: 'fleet-uspace-conformance',
  fields: {
    uspaceFlightAuthorisationId: need.string({ maxLength: 120 }),
    horizontalDeviationM: need.number({ min: 0, max: 100_000 }),
    verticalDeviationM: need.number({ min: 0, max: 10_000 }),
    authorisedWindowStartIso: need.timestamp(),
    authorisedWindowEndIso: need.timestamp(),
    telemetryAtIso: need.timestamp(),
    networkIdHeartbeatAgeSeconds: need.number({ min: 0, max: 86_400 }),
    trafficServiceAgeSeconds: need.number({ min: 0, max: 86_400 }),
    dynamicAirspaceReconfigurationActive: need.boolean(),
    estimatedEvacuationSeconds: maybe.number({ min: 0, max: 3600 }),
  },
  evaluate: evaluateUspaceConformance,
})

export const EasaLucOmAuditAction = defineAssessment({
  name: 'EasaLucOmAuditAction',
  description: 'Audit EASA Reg. (EU) 2019/947 Part C LUC SMS, Operations Manual currency, annual ERP drill, site survey, EU DoC, and 3-year logbook retention',
  path: '/api/fleet/luc-om-audit',
  limit: 'fleet-luc-om-audit',
  fields: {
    operatorName: need.string({ maxLength: 120 }),
    holdsOrAppliesForLuc: need.boolean(),
    accountableManagerNamed: need.boolean(),
    safetyManagerNamedAndIndependent: need.boolean(),
    operationsManualVersion: need.string({ maxLength: 80 }),
    operationsManualLastReviewedIso: need.timestamp(),
    erpCoversAllFiveEmergencyScenarios: need.boolean(),
    lastErpDrillDateIso: need.timestamp(),
    siteSurveyCompletedForParcel: need.boolean(),
    uninvolvedPersonBriefingDocumented: need.boolean(),
    euDeclarationOfConformityOnFile: need.boolean(),
    unapprovedAirframeModificationsPresent: need.boolean(),
    externalPilotAssigned: need.boolean(),
    externalPilotOmAcknowledgementSigned: maybe.boolean(),
    technicalLogbookRetentionYears: need.number({ min: 0, max: 30 }),
    evaluatedAtIso: maybe.timestamp(),
  },
  evaluate: evaluateEasaLucAndOmCompliance,
})

export const EasaCrossBorderAction = defineAssessment({
  name: 'EasaCrossBorderAction',
  description: 'Verify EU cross-border Specific-category Art. 13/12(4) host NAA confirmations, Art. 41 third-country registration, and Reg. (EC) 785/2004 liability insurance',
  path: '/api/fleet/crossborder-check',
  limit: 'fleet-crossborder-check',
  fields: {
    operatorRegistrationCountryIso2: need.string({ maxLength: 8 }),
    hostOperationCountryIso2: need.string({ maxLength: 8 }),
    operationCategory: need.oneOf(['open', 'specific_sts', 'specific_sora', 'specific_luc'] as const),
    hostNaaArt13ConfirmationReceived: maybe.boolean(),
    localMitigationsUpdatedForHost: maybe.boolean(),
    hostNaaStsNotificationSent: maybe.boolean(),
    registeredInFirstEuMemberState: maybe.boolean(),
    insuranceCoverEur: need.number({ min: 0, max: 500_000_000 }),
    insuranceTerritoriallyValidInHost: need.boolean(),
    commercialAerialWorkCovered: need.boolean(),
    insuranceCertificateCarriedOnSite: need.boolean(),
  },
  evaluate: evaluateEasaCrossBorderCompliance,
})

export const EasaPdraStsAction = defineAssessment({
  name: 'EasaPdraStsAction',
  description: 'Verify EASA Reg. (EU) 2019/947 Appendix 1 STS-01/STS-02 & PDRA-S01/S02/G01/G02/G03 Specific-category scenario eligibility and mitigations',
  path: '/api/fleet/pdra-sts-check',
  limit: 'fleet-pdra-sts-check',
  fields: {
    scenario: need.oneOf(EASA_PREDEFINED_SCENARIOS),
    mtomKg: need.number({ min: 0.01, max: 1000 }),
    characteristicDimensionM: need.number({ min: 0.05, max: 50 }),
    uasClassMark: need.oneOf(['C5', 'C6', 'none_specific_custom'] as const),
    plannedAltitudeAglM: need.number({ min: 0, max: 5000 }),
    operationMode: need.oneOf(['vlos', 'bvlos_with_observers', 'bvlos_without_observers'] as const),
    maxDistanceFromPilotM: need.number({ min: 0, max: 100_000 }),
    controlledGroundAreaVerified: need.boolean(),
    sparselyPopulatedAreaVerified: need.boolean(),
    reservedOrSegregatedAirspace: need.boolean(),
    uncontrolledAirspaceBelow150m: need.boolean(),
    independentFtsAndGeocagingVerified: need.boolean(),
    stsTheoreticalAndPracticalCertVerified: need.boolean(),
    declarationOrPdraAuthorisationRef: maybe.string({ maxLength: 120 }),
  },
  evaluate: evaluateEasaPdraSts,
})

export const EasaAirspacePermitsAction = defineAssessment({
  name: 'EasaAirspacePermitsAction',
  description: 'Evaluate German LuftVO §§ 21/21h(3), LuftVG §25 & BGB §905 CTR clearances, landowner takeoff/overflight consent, emergency-scene lockouts, and corridor setbacks',
  path: '/api/fleet/airspace-permit-check',
  limit: 'fleet-airspace-permit-check',
  fields: {
    takeoffLandownerConsentVerified: need.boolean(),
    insideControlledAirspaceCtr: need.boolean(),
    plannedAltitudeAglM: need.number({ min: 0, max: 5000 }),
    distanceToAirportFenceM: maybe.number({ min: 0, max: 100_000 }),
    dfsAtcClearanceRef: maybe.string({ maxLength: 120 }),
    overResidentialProperty: need.boolean(),
    residentialOwnerConsentVerified: maybe.boolean(),
    mtomKg: need.number({ min: 0.01, max: 1000 }),
    carriesOpticalOrAcousticSensor: need.boolean(),
    isLocalDaytime06To22: need.boolean(),
    activeEmergencyServiceSceneWithin100m: need.boolean(),
    incidentCommanderClearance: maybe.boolean(),
    within100mOfIndustrialSevesoOrPowerPlant: need.boolean(),
    facilityOperatorConsentVerified: maybe.boolean(),
    within100mOfFederalHighwayRailOrWaterway: need.boolean(),
    lateralDistanceToTransportCorridorM: maybe.number({ min: 0, max: 10_000 }),
    transportAuthorityExemptionVerified: maybe.boolean(),
  },
  evaluate: evaluateGermanAirspacePermits,
})

export const CampMaintenanceAction = defineAssessment({
  name: 'CampMaintenanceAction',
  description: 'Audit EASA AMC1 UAS.SPEC.050(1)(f) Life-Limited Parts (LLP), overdue AD/SB directives, dual-inspection sign-off, FCF, and corrosion intervals',
  path: '/api/fleet/camp-maintenance-check',
  limit: 'fleet-camp-maintenance',
  fields: {
    assetSerial: need.string({ maxLength: 64 }),
    lifeLimitedParts: need.array(need.object({
      partName: need.string({ maxLength: 80 }),
      currentHours: need.number({ min: 0, max: 100_000 }),
      maxHours: need.number({ min: 0.1, max: 100_000 }),
      currentCycles: need.integer({ min: 0, max: 1_000_000 }),
      maxCycles: need.integer({ min: 1, max: 1_000_000 }),
      monthsInstalled: need.number({ min: 0, max: 600 }),
      maxCalendarMonths: need.number({ min: 1, max: 600 }),
    }), { maxItems: 64 }),
    overdueMandatoryAdOrSbCount: need.integer({ min: 0, max: 500 }),
    flightCriticalMaintenancePerformed: need.boolean(),
    independentDualInspectionSignedOff: maybe.boolean(),
    functionalCheckFlightCompletedInSafeArea: maybe.boolean(),
    daysSinceCorrosionAndChemicalInspection: need.number({ min: 0, max: 3650 }),
    handlesCorrosiveAgPayloads: need.boolean(),
  },
  evaluate: evaluateCampMaintenance,
})

export const WeatherIcingKpAction = defineAssessment({
  name: 'WeatherIcingKpAction',
  description: 'Evaluate EASA SORA OSO #23/#24 rotor-icing lockout, AFM wind limits, density-altitude thrust margin, geomagnetic Kp GNSS storm risk, and twilight transition',
  path: '/api/fleet/weather-icing-check',
  limit: 'fleet-weather-icing',
  fields: {
    ambientTempC: need.number({ min: -60, max: 60 }),
    dewPointC: need.number({ min: -70, max: 50 }),
    visiblePrecipitationOrFreezingFog: need.boolean(),
    certifiedDeIcingEquipped: need.boolean(),
    measuredGustMs: need.number({ min: 0, max: 100 }),
    aircraftMaxDemonstratedWindMs: need.number({ min: 1, max: 60 }),
    densityAltitudeM: need.number({ min: -500, max: 10_000 }),
    hoverThrustMarginPct: need.number({ min: 0, max: 200 }),
    geomagneticKpIndex: need.number({ min: 0, max: 9 }),
    precisionRtkOrBvlosMission: need.boolean(),
    extendsPastCivilTwilight: need.boolean(),
    nightAuthAndGreenStrobeVerified: maybe.boolean(),
  },
  evaluate: evaluateWeatherIcingAndKp,
})

export const BatteryChargingSafetyAction = defineAssessment({
  name: 'BatteryChargingSafetyAction',
  description: 'Audit VdS 3103 & DGUV 205-041 lithium drone battery storage/charging fire safety, F90/Type 90 cabinets, sub-zero charge locks, and quarantine drums',
  path: '/api/fleet/battery-charging-safety',
  limit: 'fleet-battery-charging-safety',
  fields: {
    facilityName: need.string({ maxLength: 120 }),
    totalStoredEnergyKwh: need.number({ min: 0, max: 100_000 }),
    en14470Type90OrF90CompartmentUsed: need.boolean(),
    separationToCombustiblesM: need.number({ min: 0, max: 1000 }),
    chargingAmbientTempC: need.number({ min: -40, max: 70 }),
    smokeAndThermalDetectorWired: need.boolean(),
    liIonExtinguisherAndQuarantineDrumReady: need.boolean(),
    unattendedOvernightChargingInBarn: need.boolean(),
    damagedPacksQuarantinedOutdoors: need.boolean(),
  },
  evaluate: evaluateBatteryChargingFireSafety,
})

export const GeoCagingGrbAction = defineAssessment({
  name: 'GeoCagingGrbAction',
  description: 'Compute and validate EASA SORA 2.5 Contingency Volume, Ground Risk Buffer (1:1 / ballistic / parachute drift), and programmable geo-caging containment',
  path: '/api/fleet/geo-caging-grb-check',
  limit: 'fleet-geo-caging-grb',
  fields: {
    aircraftType: need.oneOf(['multirotor', 'fixed_wing'] as const),
    cruiseSpeedMs: need.number({ min: 0.1, max: 120 }),
    flightHeightAglM: need.number({ min: 1, max: 5000 }),
    reactionTimeSeconds: need.number({ min: 0, max: 60 }),
    gnssErrorMarginM: need.number({ min: 0, max: 500 }),
    declaredContingencyWidthM: need.number({ min: 0, max: 10_000 }),
    declaredGroundRiskBufferM: need.number({ min: 0, max: 10_000 }),
    ftsParachuteEquipped: need.boolean(),
    windSpeedMs: need.number({ min: 0, max: 60 }),
    parachuteSinkRateMs: maybe.number({ min: 0.1, max: 50 }),
    ftsTriggersInsideContingencyVolume: need.boolean(),
    grbClearOfUninvolvedPersonsAndRoads: need.boolean(),
  },
  evaluate: evaluateGeoCagingAndGrb,
})
