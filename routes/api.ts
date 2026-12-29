import { route } from '@stacksjs/router'
import { ApiKeyManageAction, FarmProfileUpdateAction, GdprErasureAction } from '../app/Actions/Account/FarmProfileAction'
import AccountDeleteAction from '../app/Actions/Account/AccountDeleteAction'
import GdprExportAction from '../app/Actions/Account/GdprExportAction'
import {
  LiveActivityDemoAction,
  LiveActivityIndexAction,
  LiveActivityRegisterAction,
  LiveActivityUnregisterAction,
} from '../app/Actions/Account/LiveActivityActions'
import {
  NotificationDeleteAction,
  NotificationExportAction,
  NotificationIndexAction,
  NotificationMarkReadAction,
  NotificationOutboxFlushAction,
  NotificationPreferencesAction,
  NotificationSnoozeAction,
  NotificationTestAction,
  PushSubscribeAction,
  PushUnsubscribeAction,
  PushVapidKeyAction,
} from '../app/Actions/Account/NotificationActions'
import { WorkspaceSearchAction } from '../app/Actions/Account/WorkspaceSearchAction'
import OnboardingHoldingAction from '../app/Actions/Account/OnboardingHoldingAction'
import { HoldingAuditListAction, RevokeOtherSessionsAction } from '../app/Actions/Account/SecurityConsoleAction'
import FieldScienceAction from '../app/Actions/Agronomy/FieldScienceAction'
import { DockEnergyAction, MissionSplitAction, PrescriptionEvidenceAction, SprayJournalAction, SprayJournalRecordAction, WeatherWindowAction } from '../app/Actions/Agronomy/SprayComplianceAction'
import { BbchForecastAction } from '../app/Actions/Agronomy/CropPlanningActions'
import { BufferCheckAction, ResistanceCheckAction } from '../app/Actions/Agronomy/CropProtectionActions'
import { NutrientBalanceAction } from '../app/Actions/Agronomy/NutrientActions'
import { DiseaseRiskAction } from '../app/Actions/Agronomy/CropProtectionActions'
import { GapSubsidyAction, GrossMarginAction } from '../app/Actions/Agronomy/FarmFinanceActions'
import { WaterBalanceAction } from '../app/Actions/Agronomy/WaterActions'
import { DamageClaimAction, GroundedBriefingAction, SpectralPassAction } from '../app/Actions/Agronomy/CropPlanningActions'
import { PhiReiClearanceCheckAction, PhiReiLockoutCreateAction, PhiReiLockoutVoidAction } from '../app/Actions/Agronomy/CropProtectionActions'
import { SoilLabAction } from '../app/Actions/Agronomy/SoilActions'
import { HarvestLotListAction, HarvestLotRecordAction } from '../app/Actions/Agronomy/TraceabilityActions'
import { ThermalWelfareAction } from '../app/Actions/Herding/LivestockWelfareActions'
import { SeedingPlanAction } from '../app/Actions/Agronomy/CropPlanningActions'
import { TankMixAction } from '../app/Actions/Agronomy/CropProtectionActions'
import { OrchardFrostAction } from '../app/Actions/Agronomy/SpecialtyCropActions'
import { EudrCarbonAction } from '../app/Actions/Agronomy/TraceabilityActions'
import { WaterPermitListAction, WaterPermitRecordAction } from '../app/Actions/Agronomy/WaterActions'
import { SlurrySpreadingAction } from '../app/Actions/Agronomy/NutrientActions'
import { CropRotationAction } from '../app/Actions/Agronomy/SoilActions'
import { DairyTankPickupAction, GrainDryingAction, SilageBiogasAction } from '../app/Actions/Agronomy/StorageActions'
import { ParametricInsuranceAction } from '../app/Actions/Agronomy/FarmFinanceActions'
import { DrainageNitrateAction } from '../app/Actions/Agronomy/NutrientActions'
import { ApiaryPollinatorAction, GreenhouseVpdAction } from '../app/Actions/Agronomy/SpecialtyCropActions'
import { HofladenRecallAction, OrganicAuditAction } from '../app/Actions/Agronomy/TraceabilityActions'
import { StripTrialAction } from '../app/Actions/Agronomy/CropPlanningActions'
import { FertigationAction } from '../app/Actions/Agronomy/NutrientActions'
import { SoilErosionAction } from '../app/Actions/Agronomy/SoilActions'
import { ForestryWildfireAction, ViticultureAction } from '../app/Actions/Agronomy/SpecialtyCropActions'
import { TypeScriptSdkAction } from '../app/Actions/Integrations/TypeScriptSdkAction'
import { CompostBiocharAction, SoilCompactionAction } from '../app/Actions/Agronomy/SoilActions'
import { ColdStorageTuberAction } from '../app/Actions/Agronomy/StorageActions'
import { SeedPassportAction } from '../app/Actions/Agronomy/TraceabilityActions'
import { FloodHydrologyAction, IrrigationSalinityAction } from '../app/Actions/Agronomy/WaterActions'
import { MycotoxinGuardAction, WeedThresholdAction } from '../app/Actions/Agronomy/CropProtectionActions'
import { DecarbonizationScope3Action, GrainHedgingAction } from '../app/Actions/Agronomy/FarmFinanceActions'
import { CoverCropBiologyAction } from '../app/Actions/Agronomy/SoilActions'
import { ColdChainReeferAction } from '../app/Actions/Agronomy/StorageActions'
import { CsaFarmBoxAction, LandValuationAction } from '../app/Actions/Agronomy/FarmFinanceActions'
import { HopsTrellisAction, SugarBeetClampAction } from '../app/Actions/Agronomy/SpecialtyCropActions'
import { RainwaterHarvestAction } from '../app/Actions/Agronomy/WaterActions'
import { CrcfMrvAction, FarmVendingAction } from '../app/Actions/Agronomy/FarmFinanceActions'
import { CtfTramlineAction } from '../app/Actions/Agronomy/SoilActions'
import { BiogasFermenterAction, WoodchipBiomassAction } from '../app/Actions/Agronomy/StorageActions'
import { PlasticsRecyclingAction } from '../app/Actions/Agronomy/TraceabilityActions'
import { BiodiversityHedgerowAction, FarmSuccessionDscrAction } from '../app/Actions/Agronomy/FarmFinanceActions'
import { ManureSeparatorAction } from '../app/Actions/Agronomy/NutrientActions'
import { GypsumLimeAction } from '../app/Actions/Agronomy/SoilActions'
import { SoftFruitTunnelAction } from '../app/Actions/Agronomy/SpecialtyCropActions'
import ConfirmAccessAction from '../app/Actions/Auth/ConfirmAccessAction'
import { AdminImpersonationListAction, AdminImpersonationStartAction, AdminImpersonationStopAction } from '../app/Actions/Auth/ImpersonationActions'
import RefreshSessionAction from '../app/Actions/Auth/RefreshSessionAction'
import { TwoFactorDisableAction, TwoFactorEnableAction, TwoFactorRecoveryCodesAction } from '../app/Actions/Auth/TwoFactorSetupAction'
import TwoFactorVerifyAction from '../app/Actions/Auth/TwoFactorVerifyAction'
import OpenApiAction from '../app/Actions/Catalog/OpenApiAction'
import { DetectionAddAction, DetectionPhotoAction, DetectionPhotoRemoveAction } from '../app/Actions/Dashboard/DetectionAddAction'
import { DetectionBulkAction, DetectionExportAction } from '../app/Actions/Dashboard/DetectionBulkAction'
import FieldGateAction from '../app/Actions/Dashboard/FieldGateAction'
import { FieldCreateAction, FieldGeoImportAction, FieldUpdateAction } from '../app/Actions/Dashboard/FieldManageAction'
import { SeasonDeleteAction, SeasonSaveAction } from '../app/Actions/Dashboard/FieldSeasonAction'
import { HerdCountAction, HerdCreateAction, HerdRegisterExportAction, HerdUpdateAction } from '../app/Actions/Dashboard/HerdManageAction'
import ArchiveExportAction from '../app/Actions/Herding/ArchiveExportAction'
import AuditAction from '../app/Actions/Herding/AuditAction'
import PlaygroundRobustnessAction from '../app/Actions/Herding/PlaygroundRobustnessAction'
import { GrazingPlanAction } from '../app/Actions/Herding/LivestockFeedActions'
import { VeterinaryClearanceAction, VeterinaryTreatmentRecordAction, VeterinaryTreatmentVoidAction } from '../app/Actions/Herding/VeterinaryActions'
import { AerialMarkedAction, AerialPhotoAction } from '../app/Actions/Dashboard/AerialActions'
import { FlightFrameAction, FlightFramesRemoveAction, FlightReplayAction, HerdMoveReplayAction } from '../app/Actions/Dashboard/FlightReplayActions'
import { DroneCheckInAction, DroneFlightFrameAction, DroneFlightResultsAction, DroneFlightTrackAction } from '../app/Actions/Drone/DroneDeviceActions'
import { DroneConnectAction, DroneDisconnectAction, DronePapersAction, DroneStatusAction } from '../app/Actions/Drone/DroneSetupActions'
import PlanningFieldsAction from '../app/Actions/Drone/PlanningFieldsAction'
import PlanningPreviewAction from '../app/Actions/Drone/PlanningPreviewAction'
import { SurveyEvidenceDetailAction, SurveyEvidenceDownloadAction, SurveyEvidenceListAction } from '../app/Actions/Drone/SurveyEvidenceActions'
import { FlightBlackboxIngestAction, FlightBlackboxListAction } from '../app/Actions/Fleet/FlightBlackboxAction'
import { FleetConflictsAction, FleetSummaryAction } from '../app/Actions/Fleet/FleetSummaryAction'
import { ContractorTicketCompleteAction, ContractorTicketCreateAction, ContractorTicketListAction, ContractorTicketReviewAction } from '../app/Actions/Fleet/ContractorTicketActions'
import { BatteryLifecycleAction } from '../app/Actions/Fleet/MachineryActions'
import { FirmwareAttestAction } from '../app/Actions/Fleet/DeviceComplianceActions'
import { FarmGovernanceAction } from '../app/Actions/Fleet/FarmPeopleActions'
import { MachineryEfficiencyAction, SwarmRouteAction } from '../app/Actions/Fleet/MachineryActions'
import { ObstacleClearanceAction } from '../app/Actions/Fleet/MachineryActions'
import { FeedRationAction } from '../app/Actions/Herding/LivestockFeedActions'
import { FeatureKillSwitchListAction, FeatureKillSwitchUpdateAction } from '../app/Actions/Security/AccessControlActions'
import { NoiseBudgetAction } from '../app/Actions/Fleet/DeviceComplianceActions'
import { AquaculturePondAction, LivestockTransportAction } from '../app/Actions/Herding/LivestockWelfareActions'
import { CanaryListAction, CanaryMintAction } from '../app/Actions/Security/AccessControlActions'
import { MtlsVerifyAction } from '../app/Actions/Security/EdgeDeviceActions'
import { MicrogridAgriPvAction } from '../app/Actions/Fleet/FarmEnergyActions'
import { LoneWorkerAction } from '../app/Actions/Fleet/FarmPeopleActions'
import { MachineryRingAction } from '../app/Actions/Fleet/MachineryActions'
import { PoultryWelfareAction } from '../app/Actions/Herding/LivestockWelfareActions'
import { BreakGlassListAction, BreakGlassManageAction, EgressDlpCheckAction } from '../app/Actions/Security/AccessControlActions'
import { SiemExportAction } from '../app/Actions/Security/AuditEvidenceActions'
import { AiActDecisionListAction, AiActDecisionRecordAction, ConsentLedgerAction } from '../app/Actions/Security/GovernanceActions'
import { SloQuotaStatusAction } from '../app/Actions/Security/PlatformTrustActions'
import { PumpHydraulicsAction } from '../app/Actions/Fleet/FarmEnergyActions'
import { ForageBalanceAction } from '../app/Actions/Herding/LivestockFeedActions'
import { SwineWelfareAction } from '../app/Actions/Herding/LivestockWelfareActions'
import { NetworkThreatCheckAction } from '../app/Actions/Security/AccessControlActions'
import { CommitRevealAction, MerkleAuditAnchorAction } from '../app/Actions/Security/AuditEvidenceActions'
import { EdgeEntitlementAction } from '../app/Actions/Security/EdgeDeviceActions'
import { InsuranceActuarialAction } from '../app/Actions/Security/GovernanceActions'
import { TractorBallastAction } from '../app/Actions/Fleet/MachineryActions'
import { EquineWelfareAction, MilkingRobotAction } from '../app/Actions/Herding/LivestockWelfareActions'
import { AbacEvaluateAction, ShamirEscrowAction } from '../app/Actions/Security/AccessControlActions'
import { KeyTransparencyAppendAction, KeyTransparencyListAction } from '../app/Actions/Security/AuditEvidenceActions'
import { EasaRemoteIdAction, LoRaWanBudgetAction } from '../app/Actions/Fleet/DeviceComplianceActions'
import { RtkGnssAction } from '../app/Actions/Fleet/MachineryActions'
import { SmallRuminantAction } from '../app/Actions/Herding/LivestockWelfareActions'
import { BloomRevocationAction, DpopVerifyAction } from '../app/Actions/Security/EdgeDeviceActions'
import { FimSnapshotAction } from '../app/Actions/Security/PlatformTrustActions'
import { FGasComplianceAction } from '../app/Actions/Fleet/FarmEnergyActions'
import { BatterySwapPlannerAction } from '../app/Actions/Fleet/MachineryActions'
import { CalfColostrumAction } from '../app/Actions/Herding/LivestockWelfareActions'
import { SecretLeaseAction } from '../app/Actions/Security/AccessControlActions'
import { CoopPrivacyBenchmarkAction } from '../app/Actions/Security/GovernanceActions'
import { SbomExportAction, SlsaAttestAction } from '../app/Actions/Security/PlatformTrustActions'
import { SeedPotatoVirusAction } from '../app/Actions/Agronomy/CropProtectionActions'
import { SoilSensorCalAction } from '../app/Actions/Agronomy/SoilActions'
import { PomeFruitStreifAction } from '../app/Actions/Agronomy/SpecialtyCropActions'
import { GrainBakingQualityAction } from '../app/Actions/Agronomy/StorageActions'
import { SeasonalCrewAction } from '../app/Actions/Fleet/FarmPeopleActions'
import { NozzleCalibrationAction } from '../app/Actions/Fleet/MachineryActions'
import { FenceEnergizerAction } from '../app/Actions/Herding/LivestockWelfareActions'
import { MacaroonCapabilityAction } from '../app/Actions/Security/AccessControlActions'
import { IssueSignedTreeHeadAction, SignedTreeHeadAction } from '../app/Actions/Security/AuditEvidenceActions'
import { BarnFireLightningAction } from '../app/Actions/Security/FarmHazardActions'
import { ChaosDrillAction } from '../app/Actions/Security/PlatformTrustActions'
import { OilseedRapeAutumnAction } from '../app/Actions/Agronomy/CropPlanningActions'
import { BeeProtectionAction, ThermalInversionSprayAction } from '../app/Actions/Agronomy/CropProtectionActions'
import { SlurryStorageCapacityAction, TileDrainageAction } from '../app/Actions/Agronomy/NutrientActions'
import { AsparagusRidgeAction } from '../app/Actions/Agronomy/SpecialtyCropActions'
import { FuelTankAwsvAction } from '../app/Actions/Fleet/FarmEnergyActions'
import { TransitionCowDcadAction } from '../app/Actions/Herding/LivestockWelfareActions'
import { DetachedJwsManifestAction, FpeAttestationAction } from '../app/Actions/Security/AuditEvidenceActions'
import { PolicySunsetStatusAction } from '../app/Actions/Security/PlatformTrustActions'
import { CopperFungicideCapAction, DriftWaterMatrixAction, DuevRedZoneCheckAction, GaecCapAction, IpmComplianceAction, MrlResidueCheckAction, PflSchGGateAction, PppAuthorisationAction, PppDisposalAction, PppStorageCheckAction, SeedBiocontrolAction, SprayerWashpadAction, SubstanceBanCheckAction, WsgProtectionAction } from '../app/Actions/Agronomy/CropProtectionActions'
import { SiloCo2AerationAction } from '../app/Actions/Agronomy/StorageActions'
import { RoadTransportStvzoAction } from '../app/Actions/Fleet/MachineryActions'
import { SilageFermentationAction } from '../app/Actions/Herding/LivestockFeedActions'
import { BeekeepingComplianceAction, BiosecurityAntimicrobialAction, CattleWelfareAction, EmergencySlaughterAction, LiverFlukeForecastAction, LivestockTransportFitnessAction, MutilationTraceabilityAction, PastureOutdoorWelfareAction, SmallRuminantWelfareAuditAction, SowWelfareAction, TierHaltKennzGAction, TierSchGAuditAction } from '../app/Actions/Herding/LivestockWelfareActions'
import { BatteryChargingSafetyAction, CampMaintenanceAction, EasaAirspacePermitsAction, EasaCrossBorderAction, EasaLucOmAuditAction, EasaOccurrenceListAction, EasaOccurrenceRecordAction, EasaOperationCheckAction, EasaPdraStsAction, GeoCagingGrbAction, PilotCurrencyAction, RedBatteryCheckAction, SoraOsoCheckAction, UspaceConformanceAction, WeatherIcingKpAction } from '../app/Actions/Fleet/EasaComplianceActions'
import { GdprAiActInterfaceAction, GdprBreachListAction, GdprBreachManageAction, GdprConsentArt22Action, GdprDpiaAction, GdprDpoCheckAction, GdprDsarListAction, GdprDsarManageAction, GdprEmployeePrivacyAction, GdprEuDataActAction, GdprLiaAction, GdprMinimizationAction, GdprNis2IncidentAction, GdprRetentionLegalHoldAction, GdprRopaAction, GdprSignageAction, GdprSubprocessorChainAction, GdprTdddgCookieAuditAction, GdprTomsArt26Action, GdprTransferAuditAction } from '../app/Actions/Security/GdprGovernanceActions'
import { EnvelopeKmsAction } from '../app/Actions/Security/AccessControlActions'
import { SignedReceiptAction } from '../app/Actions/Security/AuditEvidenceActions'
import { ClockCertGuardAction } from '../app/Actions/Security/EdgeDeviceActions'
import { HealthJobsAction, HealthLiveAction, HealthReadyAction } from '../app/Actions/Health/HealthProbesAction'
import { AlertRoutingUpdateAction, HoldingStreamAction, WebhookCreateAction, WebhookIndexAction, WebhookTestAction } from '../app/Actions/Integrations/WebhookManageAction'
import NativeCapabilityAction from '../app/Actions/Native/NativeCapabilityAction'
import NativeDashboardAction from '../app/Actions/Native/NativeDashboardAction'
import NativeDetectionAction from '../app/Actions/Native/NativeDetectionAction'
import { NativeFlightCancelAction, NativeFlightScheduleAction } from '../app/Actions/Native/NativeFlightAction'
import CalendarFeedAction, { CalendarLinkCreateAction, CalendarLinkRevokeAction, CalendarSubscriptionAction } from '../app/Actions/Security/CalendarFeedAction'
import CompliancePackExportAction, { ComplianceScorecardAction } from '../app/Actions/Security/CompliancePackExportAction'
import CyberPhysicalPreflightAction from '../app/Actions/Security/CyberPhysicalPreflightAction'
import EmergencyHaltAction from '../app/Actions/Security/EmergencyHaltAction'
import HealthMetricsAction from '../app/Actions/Security/HealthMetricsAction'
import { BirdDeterrenceCheckAction, KitzrettungAuditAction, KitzrettungConfirmAction, KitzrettungCreateLinkAction, KitzrettungRevokeLinkAction, KitzrettungShowAction, WildlifeMowingCorridorAction } from '../app/Actions/Security/KitzrettungRescueAction'
import PredatorDossierAction from '../app/Actions/Security/PredatorDossierAction'
import PrescriptionIsoxmlAction from '../app/Actions/Security/PrescriptionIsoxmlAction'
import PrescriptionVerifyAction from '../app/Actions/Security/PrescriptionVerifyAction'
import { RegionalAdvisoryActionAction, RegionalAdvisoryCreateAction, RegionalAdvisoryListAction } from '../app/Actions/Security/RegionalWatchAction'
import { SecurityDeliveryPassCreateAction, SecurityDeliveryPassRevokeAction } from '../app/Actions/Security/SecurityDeliveryPassAction'
import SecurityDuressAction from '../app/Actions/Security/SecurityDuressAction'
import SecurityEvidenceExportAction from '../app/Actions/Security/SecurityEvidenceExportAction'
import { SecurityIncidentIndexAction, SecurityIncidentShowAction } from '../app/Actions/Security/SecurityIncidentReadActions'
import SecurityIncidentRespondAction from '../app/Actions/Security/SecurityIncidentRespondAction'
import SecurityIslandSnapshotAction from '../app/Actions/Security/SecurityIslandSnapshotAction'
import SecurityLegalHoldAction from '../app/Actions/Security/SecurityLegalHoldAction'
import SecurityModeAction from '../app/Actions/Security/SecurityModeAction'
import SecurityOverviewAction from '../app/Actions/Security/SecurityOverviewAction'
import SecurityPermitUpdateAction from '../app/Actions/Security/SecurityPermitUpdateAction'
import SecurityPinsAction from '../app/Actions/Security/SecurityPinsAction'
import SecurityReadinessDrillAction from '../app/Actions/Security/SecurityReadinessDrillAction'
import SecurityHeartbeatIngestAction from '../app/Actions/Security/SecurityHeartbeatIngestAction'
import { OperatorFlightListAction, OperatorFlightResultsAction } from '../app/Actions/Fleet/OperatorFlightAction'
import SecurityTriggerIngestAction from '../app/Actions/Security/SecurityTriggerIngestAction'
import SustainabilityOverviewAction from '../app/Actions/Security/SustainabilityOverviewAction'
import { PortfolioSummaryAction } from '../app/Actions/Dashboard/PortfolioSummaryAction'
import { HerdingWelfareReportAction } from '../app/Actions/Herding/WelfareReportAction'
import { SignedAuditBundleAction } from '../app/Actions/Security/AuditEvidenceActions'
import { EmergencyPassCreateAction, EmergencyPassRevokeAction, EmergencyPassShowAction } from '../app/Actions/Security/EmergencyPassActions'
import { UspaceCheckAction } from '../app/Actions/Security/UspaceCheckAction'
import { CspReportIngestAction, CspReportSummaryAction } from '../app/Actions/Security/CspReportActions'
import { EdgeBootstrapAction, EdgeDevicesListAction, EdgeEnrollAction, EdgeRotateKeyAction } from '../app/Actions/Security/EdgeDeviceActions'
import { StorageHazardEvaluateAction } from '../app/Actions/Security/FarmHazardActions'
import { EnergyOptimizeAction } from '../app/Actions/Fleet/FarmEnergyActions'
import { EvidenceSanitizeAction } from '../app/Actions/Security/AuditEvidenceActions'
import { BiosecurityEvaluateAction } from '../app/Actions/Security/FarmHazardActions'
import { StaffInvitationAcceptAction, StaffInvitationWithdrawAction, StaffInviteAction, StaffRemoveAction } from '../app/Actions/Staff/StaffAccessActions'
import { PasswordLinkAction, VisitRequestUpdateAction } from '../app/Actions/Staff/StaffDeskActions'
import { TeamGrantAction, TeamIndexAction, TeamRevokeAction } from '../app/Actions/Team/TeamAccessAction'
import { StripeWebhookAction } from '../app/Actions/Payments/StripeWebhookAction'
import { FarmClaimAction, FarmClaimVerifyAction, FarmClaimWithdrawAction } from '../app/Actions/Farms/FarmClaimActions'
import { FarmFollowAction, FarmQuestionAskAction, FarmQuestionRemoveAction, FarmReportAction, FarmReviewHelpfulAction, FarmReviewRemoveAction, FarmReviewSaveAction, FarmSuggestAction, FarmVisitCountAction } from '../app/Actions/Farms/FarmCommunityActions'
import { FarmCoverArtAction, FarmMapPictureAction, FarmMapTileAction, FarmMapTilesAction, FarmOverviewMapAction } from '../app/Actions/Farms/FarmMapActions'
import { FarmClaimDecideAction, FarmListingDecideAction, FarmReportDecideAction } from '../app/Actions/Farms/FarmModerationActions'
import { FarmLocationAction, FarmPhotoAddAction, FarmPhotoChangeAction, FarmPostAddAction, FarmPostRemoveAction, FarmProductRemoveAction, FarmProductSaveAction, FarmProfilePublishAction, FarmProfileSaveAction, FarmProfileStartAction, FarmQuestionAnswerAction, FarmReviewReplyAction } from '../app/Actions/Farms/FarmProfileActions'
import { FarmCalendarAction, FarmDirectoryAction, FarmPhotoShowAction, FarmProfileShowAction, FarmQrCodeAction, FarmSharePictureAction, FarmUpdatesAtomAction } from '../app/Actions/Farms/FarmPublicActions'
import { TreeAdoptAction, TreeAdoptionCancelAction, TreeAdoptionProfileAction, TreeAdoptionResumeAction, TreeBillingPortalAction, TreeCatalogIndexAction, TreeHarvestCalendarAction, TreeNoteAction, TreeProfileShowAction, TreeShipmentConfirmDeliveryAction, TreeUpdatesAtomAction } from '../app/Actions/Trees/TreeAdoptionActions'
import { TreeOfferingCreateAction, TreeOfferingStatusAction, TreeOfferingUpdateAction, TreeShipmentBulkDispatchAction, TreeShipmentCreateAction, TreeShipmentExportAction, TreeShipmentUpdateAction, TreeUpdateCreateAction } from '../app/Actions/Trees/TreeManageActions'
import { resolveSafeRequestId } from '../app/Middleware/RequestCorrelation'
import { localizedLocation, wantsHtml } from '../app/Support/formResponse'
import { readImpersonationCredential } from '../app/Support/impersonation'
import { recordSloObservation } from '../app/Support/security/slo-quota'
import { ensureSqlitePragmas } from '../app/Support/sqlite-pragmas'

void ensureSqlitePragmas()

route.use(async (req, next) => {
  const reqId = resolveSafeRequestId(req.headers)
  ;(req as unknown as Record<string, unknown>).requestId = reqId

  // Stacks audited support viewing is strictly read-only (`GET`-only). Reject
  // every mutating request carrying a support-view credential except exiting
  // support view or signing out.
  const method = String(req.method ?? 'GET').toUpperCase()
  if (method !== 'GET' && readImpersonationCredential(req)) {
    const pathname = (() => {
      try { return new URL(req.url, 'https://openfarm.ing').pathname }
      catch { return '/' }
    })()
    const allowedExit = pathname === '/api/admin/impersonation/stop'
      || pathname === '/admin/impersonation/stop'
      || pathname === '/api/auth/sign-out'
      || pathname === '/auth/sign-out'
    if (!allowedExit) {
      const headers = new Headers({ 'Cache-Control': 'private, no-store', 'X-Request-Id': reqId })
      if (wantsHtml(req)) {
        headers.set('Location', localizedLocation('/dashboard?e=impersonation_read_only', req))
        return new Response(null, { status: 303, headers })
      }
      return Response.json(
        { ok: false, code: 'impersonation_read_only', message: 'Support viewing is read-only. Exit support view to make changes.' },
        { status: 403, headers },
      )
    }
  }

  let res: Awaited<ReturnType<typeof next>>
  try {
    res = await next()
  }
  catch (error) {
    recordSloObservation(false)
    throw error
  }
  recordSloObservation(!(res instanceof Response) || res.status < 500)
  if (res instanceof Response && !res.headers.has('X-Request-Id')) {
    const headers = new Headers(res.headers)
    headers.set('X-Request-Id', reqId)
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers })
  }
  return res
})

/**
 * This file is the entry point for your application's API routes.
 * The routes defined here are automatically registered. Last but
 * not least, you may also create any other `routes/*.ts` files.
 *
 * The framework's own auth and dashboard route bundles are not mounted:
 * `config/dashboard.ts` turns the dashboard feature off. The app's routes are
 * the ones declared here plus the read-only REST routes the models declare
 * through their `useApi` trait.
 *
 * @see https://docs.stacksjs.com/routing
 */

/**
 * Sets the CSRF cookie for a client about to send an unsafe request without
 * one. The catalog below is cached publicly and so never sets it.
 */
route.get('/csrf', 'Actions/Security/CsrfPrimeAction').rateLimit(120, 'minute')

/**
 * Audited support viewing ("View as user") built on Stacks' native
 * `@stacksjs/auth` impersonation engine (`auth_impersonations` + hash-chained
 * `auth_privileged_audits`). Strictly read-only, 15-minute revocable sessions,
 * fresh `super-admin` (`platform`) role and recent credential confirmation required.
 */
route.get('/admin/impersonation/users', AdminImpersonationListAction).rateLimit(60, 'minute')
route.post('/admin/impersonation/start', AdminImpersonationStartAction).skipCsrf()
route.post('/admin/impersonation/stop', AdminImpersonationStopAction).skipCsrf()

/**
 * The catalog, served publicly and unauthenticated.
 *
 * It is the same content the marketing pages render, so there is nothing here
 * worth gating, and publishing it keeps the site and the API reading one
 * source: if `/api/features` and `/features` ever disagree, that is a bug
 * rather than a stale copy.
 */
route.get('/features', 'Actions/Catalog/FeatureIndexAction').rateLimit(120, 'minute')
route.get('/features/{slug}', 'Actions/Catalog/FeatureShowAction').rateLimit(120, 'minute')
route.get('/use-cases', 'Actions/Catalog/UseCaseIndexAction').rateLimit(120, 'minute')
route.get('/use-cases/{slug}', 'Actions/Catalog/UseCaseShowAction').rateLimit(120, 'minute')

/**
 * The full flight record behind every map on the site. The payload carries
 * `sample: true` so nobody can present the figures as a customer's results.
 */
route.get('/field-report', 'Actions/Catalog/FieldReportAction').rateLimit(120, 'minute')

route.get('/agriculture/planning-fields', PlanningFieldsAction).rateLimit(120, 'minute')
route.post('/agriculture/planning-preview', PlanningPreviewAction).parseBody(false).requireCsrf().rateLimit(30, 'minute')
route.get('/agriculture/survey-evidence/fields/{farmId}/{fieldId}', SurveyEvidenceListAction).rateLimit(120, 'minute')
route.get('/agriculture/survey-evidence/{evidenceId}', SurveyEvidenceDetailAction).rateLimit(120, 'minute')
route.get('/agriculture/survey-evidence/{evidenceId}/files/{fileId}', SurveyEvidenceDownloadAction).rateLimit(60, 'minute')

/**
 * Herding.
 *
 * Authenticated and scoped to the caller's own holding, like everything else
 * that touches a customer's operation. Three phases rather than one endpoint,
 * because the thing being automated moves live animals: `plan` is free and
 * reversible, `authorise` is the human act that freezes the welfare envelope
 * and opens a window, and only an authorised move inside its window may fly.
 *
 * `abort` is deliberately the most generously rate limited endpoint on this
 * site. A farmer pressing it repeatedly is a farmer watching something go
 * wrong, and it is the one request that must never be refused.
 *
 * The generated REST for `herds` and `herd-moves` comes from the models'
 * `useApi` traits and needs nothing here.
 */
route.get('/herding', 'Actions/Herding/IndexAction').rateLimit(120, 'minute')
route.post('/herding/preflight', 'Actions/Herding/PreflightAction').skipCsrf()
route.post('/herding/plan', 'Actions/Herding/PlanAction').skipCsrf()
route.post('/herding/{id}/authorise', 'Actions/Herding/AuthoriseAction').skipCsrf()
route.post('/herding/{id}/start', 'Actions/Herding/StartAction').skipCsrf()
route.post('/herding/{id}/complete', 'Actions/Herding/CompleteAction').skipCsrf()
route.post('/herding/{id}/reject', 'Actions/Herding/RejectAction').skipCsrf()
route.post('/herding/{id}/abort', 'Actions/Herding/AbortAction').skipCsrf()
route.get('/herding/export', ArchiveExportAction).rateLimit(30, 'minute')
route.get('/herding/{id}/audit', AuditAction).rateLimit(60, 'minute')
route.get('/herding/playground/robustness', PlaygroundRobustnessAction).rateLimit(30, 'minute')

/**
 * The only write accepted from the public internet. Rate limited per IP and
 * narrow about what it stores; see the action for the reasoning.
 *
 * `skipCsrf()` because the form is server rendered as plain HTML with no
 * session and no token round-trip. CSRF protects a logged-in user from having
 * their own authority used against them, and there is no authority here: the
 * endpoint appends a lead and returns nothing an attacker could not post
 * directly. The rate limit is what actually guards it.
 */
route.post('/demo-requests', 'Actions/Leads/DemoRequestAction').skipCsrf()

/**
 * The confirm button on `/subscribe/confirm`, the page the double opt-in email
 * links to. The waitlist signup itself (`/api/email/subscribe`) and the
 * unsubscribe links (`/api/email/unsubscribe`, overridden in
 * app/Actions/UnsubscribeAction.ts) are the framework's routes.
 *
 * `skipCsrf()` for the reason the demo request gives: there is no session to
 * protect, and the signed token in the body is what authorises the change.
 */
route.post('/email/subscribe/confirm', 'Actions/Newsletter/SubscriberConfirmAction').skipCsrf()

/*
 * Dashboard mutations.
 *
 * Server-rendered forms, so they answer with a 303 back to the page rather
 * than JSON. Each one re-derives the holding from the signed-in farmer and
 * ignores any farm the request names, which is what keeps one customer's
 * console off another's data. `skipCsrf` matches the other form posts on this
 * site: the session cookie is SameSite=Lax, so a cross-site form post carries
 * no session at all.
 */
route.post('/dashboard/capability', 'Actions/Dashboard/CapabilityUpdateAction').skipCsrf()
route.post('/dashboard/flight', 'Actions/Dashboard/FlightScheduleAction').skipCsrf()
route.post('/dashboard/flight-cancel', 'Actions/Dashboard/FlightCancelAction').skipCsrf()
// Setting up a drone: one code from the farmer, the rest from the drone itself.
route.post('/dashboard/drone/connect', DroneConnectAction).skipCsrf()
route.get('/dashboard/drone/status', DroneStatusAction).rateLimit(60, 'minute')
route.post('/dashboard/drone/{id}/papers', DronePapersAction).skipCsrf()
route.post('/dashboard/drone/{id}/disconnect', DroneDisconnectAction).skipCsrf()
route.post('/dashboard/detection', 'Actions/Dashboard/DetectionResolveAction').skipCsrf()
route.post('/dashboard/detections', DetectionAddAction).skipCsrf()
route.post('/dashboard/detections/bulk', DetectionBulkAction).skipCsrf()
route.get('/dashboard/detections/export', DetectionExportAction).rateLimit(60, 'minute')
route.get('/dashboard/detections/{id}/photo', DetectionPhotoAction).rateLimit(300, 'minute')
route.post('/dashboard/detections/{id}/photo/remove', DetectionPhotoRemoveAction).skipCsrf()
route.post('/dashboard/fields', FieldCreateAction).skipCsrf()
route.post('/dashboard/fields/import-geo', FieldGeoImportAction).skipCsrf()
route.post('/dashboard/fields/{id}', FieldUpdateAction).skipCsrf()
route.post('/dashboard/fields/{id}/gates', FieldGateAction).skipCsrf()
route.post('/dashboard/seasons', SeasonSaveAction).skipCsrf()
route.post('/dashboard/seasons/{id}', SeasonSaveAction).skipCsrf()
route.post('/dashboard/seasons/{id}/delete', SeasonDeleteAction).skipCsrf()

/**
 * Orchard tree adoption subscriptions & harvest shipments.
 *
 * Farmers create adoptable tree offerings (orange, olive, lemon, almond, apple,
 * etc.) on their holdings, publish seasonal updates, and dispatch annual harvest
 * boxes. Adopters subscribe through Stacks' native `@stacksjs/payments` billing
 * flow (Stripe Checkout + Billing Portal + signed webhooks, or local ledger
 * when Stripe keys are not configured) and follow their tree on its profile.
 */
route.post('/dashboard/trees', TreeOfferingCreateAction).skipCsrf()
route.get('/dashboard/trees/shipments/export', TreeShipmentExportAction).rateLimit(30, 'minute')
route.post('/dashboard/trees/shipments/bulk', TreeShipmentBulkDispatchAction).skipCsrf()
route.post('/dashboard/trees/shipments', TreeShipmentCreateAction).skipCsrf()
route.post('/dashboard/trees/shipments/{id}', TreeShipmentUpdateAction).skipCsrf()
route.post('/dashboard/trees/{id}/status', TreeOfferingStatusAction).skipCsrf()
route.post('/dashboard/trees/{id}', TreeOfferingUpdateAction).skipCsrf()
route.post('/dashboard/trees/{id}/updates', TreeUpdateCreateAction).skipCsrf()
route.get('/trees', TreeCatalogIndexAction).rateLimit(120, 'minute')
route.get('/trees/calendar.ics', TreeHarvestCalendarAction).rateLimit(30, 'minute')
route.post('/trees/billing-portal', TreeBillingPortalAction).skipCsrf()
route.post('/trees/adoptions/{id}/cancel', TreeAdoptionCancelAction).skipCsrf()
route.post('/trees/adoptions/{id}/resume', TreeAdoptionResumeAction).skipCsrf()
route.post('/trees/adoptions/{id}/profile', TreeAdoptionProfileAction).skipCsrf()
route.post('/trees/shipments/{id}/delivered', TreeShipmentConfirmDeliveryAction).skipCsrf()
route.get('/trees/{slug}/updates.xml', TreeUpdatesAtomAction).rateLimit(120, 'minute')
route.get('/trees/{slug}', TreeProfileShowAction).rateLimit(120, 'minute')
route.post('/trees/{slug}/notes', TreeNoteAction).skipCsrf()
route.post('/trees/{slug}/adopt', TreeAdoptAction).skipCsrf()

/**
 * The public pages of farms: a directory everybody can read, follow, review
 * and report from; listings that whoever runs the farm can claim; the farm's
 * own editing of its page; and what staff decide. `/farms` is taken by the
 * private holding records, so these live under `/farm-profiles`.
 */
route.get('/farm-profiles', FarmDirectoryAction).rateLimit(120, 'minute')
route.post('/farm-profiles/suggest', FarmSuggestAction).skipCsrf()
route.post('/farm-profiles/claims/{id}/verify', FarmClaimVerifyAction).skipCsrf()
route.post('/farm-profiles/claims/{id}/withdraw', FarmClaimWithdrawAction).skipCsrf()
route.get('/farm-profiles/{slug}', FarmProfileShowAction).rateLimit(120, 'minute')
route.get('/farm-profiles/{slug}/updates.xml', FarmUpdatesAtomAction).rateLimit(120, 'minute')
route.get('/farm-profiles/{slug}/events.ics', FarmCalendarAction).rateLimit(120, 'minute')
route.get('/farm-profiles/{slug}/share.jpg', FarmSharePictureAction).rateLimit(60, 'minute')
route.get('/farm-profiles/{slug}/qr.svg', FarmQrCodeAction).rateLimit(120, 'minute')
route.get('/farm-profiles/{slug}/photos/{id}', FarmPhotoShowAction).rateLimit(1200, 'minute')
route.get('/farm-profiles/{slug}/cover.svg', FarmCoverArtAction).rateLimit(600, 'minute')
route.get('/farm-profiles/{slug}/map.svg', FarmMapPictureAction).rateLimit(120, 'minute')
route.get('/farm-map/overview.svg', FarmOverviewMapAction).rateLimit(60, 'minute')
route.get('/farm-map/tiles.json', FarmMapTilesAction).rateLimit(120, 'minute')
route.get('/farm-map/tiles/{z}/{x}/{y}', FarmMapTileAction).rateLimit(1200, 'minute')
route.post('/farm-profiles/{slug}/claim', FarmClaimAction).skipCsrf()
route.post('/farm-profiles/{slug}/follow', FarmFollowAction).skipCsrf()
route.post('/farm-profiles/{slug}/reviews', FarmReviewSaveAction).skipCsrf()
route.post('/farm-profiles/{slug}/reviews/remove', FarmReviewRemoveAction).skipCsrf()
route.post('/farm-profiles/{slug}/reviews/{id}/helpful', FarmReviewHelpfulAction).skipCsrf()
route.post('/farm-profiles/{slug}/questions', FarmQuestionAskAction).skipCsrf()
route.post('/farm-profiles/{slug}/questions/{id}/remove', FarmQuestionRemoveAction).skipCsrf()
route.post('/farm-profiles/{slug}/visits', FarmVisitCountAction).skipCsrf()
route.post('/farm-profiles/{slug}/report', FarmReportAction).skipCsrf()
route.post('/dashboard/profile', FarmProfileSaveAction).skipCsrf()
route.post('/dashboard/profile/start', FarmProfileStartAction).skipCsrf()
route.post('/dashboard/profile/publish', FarmProfilePublishAction).skipCsrf()
route.post('/dashboard/profile/photos', FarmPhotoAddAction).skipCsrf()
route.post('/dashboard/profile/photos/{id}', FarmPhotoChangeAction).skipCsrf()
route.post('/dashboard/profile/products', FarmProductSaveAction).skipCsrf()
route.post('/dashboard/profile/products/{id}/remove', FarmProductRemoveAction).skipCsrf()
route.post('/dashboard/profile/location', FarmLocationAction).skipCsrf()
route.post('/dashboard/profile/posts', FarmPostAddAction).skipCsrf()
route.post('/dashboard/profile/posts/{id}/remove', FarmPostRemoveAction).skipCsrf()
route.post('/dashboard/profile/reviews/{id}/reply', FarmReviewReplyAction).skipCsrf()
route.post('/dashboard/profile/questions/{id}/answer', FarmQuestionAnswerAction).skipCsrf()
route.post('/dashboard/community/claims/{id}', FarmClaimDecideAction).skipCsrf()
route.post('/dashboard/community/listings/{id}', FarmListingDecideAction).skipCsrf()
route.post('/dashboard/community/reports/{id}', FarmReportDecideAction).skipCsrf()
route.post('/dashboard/requests/{id}', VisitRequestUpdateAction).skipCsrf()
route.post('/dashboard/people/{id}/password-link', PasswordLinkAction).skipCsrf()
route.post('/dashboard/staff/invitations', StaffInviteAction).skipCsrf()
route.post('/dashboard/staff/invitations/{id}/withdraw', StaffInvitationWithdrawAction).skipCsrf()
route.post('/dashboard/staff/{id}/remove', StaffRemoveAction).skipCsrf()
route.post('/account/admin-invitation/accept', StaffInvitationAcceptAction).skipCsrf()

route.post('/payments/webhooks/stripe', StripeWebhookAction).parseBody(false).skipCsrf()
route.post('/dashboard/herds', HerdCreateAction).skipCsrf()
route.post('/dashboard/herds/{id}', HerdUpdateAction).skipCsrf()
route.post('/dashboard/herds/{id}/count', HerdCountAction).skipCsrf()
route.get('/herding/register-export', HerdRegisterExportAction).rateLimit(60, 'minute')
route.get('/herding/{id}/welfare-report', HerdingWelfareReportAction).rateLimit(60, 'minute')
route.post('/account/onboarding', OnboardingHoldingAction).skipCsrf()
route.post('/account/farm', FarmProfileUpdateAction).skipCsrf()
route.post('/account/name', 'Actions/Account/AccountNameAction').skipCsrf()
route.post('/account/email', 'Actions/Account/AccountEmailAction').skipCsrf()
// A GET because a mail client opens it; the signed token is its credential.
route.get('/account/email/confirm/{token}', 'Actions/Account/AccountEmailConfirmAction')
route.post('/account/password', 'Actions/Account/AccountPasswordAction').skipCsrf()
route.post('/account/preferences', 'Actions/Account/AccountPreferencesAction').skipCsrf()
route.post('/account/api-keys', ApiKeyManageAction).skipCsrf()
route.get('/account/gdpr-export', GdprExportAction).rateLimit(10, 'hour')
route.post('/account/gdpr-erasure', GdprErasureAction).skipCsrf()
// Deleting an account is the one form post here that also carries the
// framework's double-submit CSRF token, on top of the same-origin check and
// re-authentication: it cannot be undone.
route.post('/account/delete', AccountDeleteAction)
route.get('/team', TeamIndexAction).rateLimit(60, 'minute')
route.post('/team/grants', TeamGrantAction).skipCsrf()
route.post('/team/grants/{id}/revoke', TeamRevokeAction).skipCsrf()
route.get('/stream/holding', HoldingStreamAction).rateLimit(60, 'minute')
route.get('/integrations/webhooks', WebhookIndexAction).rateLimit(60, 'minute')
route.post('/integrations/webhooks', WebhookCreateAction).skipCsrf()
route.post('/integrations/webhooks/{id}/action', WebhookTestAction).skipCsrf()
route.post('/integrations/alert-routing', AlertRoutingUpdateAction).skipCsrf()
route.get('/fleet/summary', FleetSummaryAction).rateLimit(60, 'minute')
route.post('/fleet/conflicts', FleetConflictsAction).skipCsrf()
route.post('/fleet/dock-energy', DockEnergyAction).skipCsrf()
route.get('/fleet/blackbox', FlightBlackboxListAction).rateLimit(60, 'minute')
route.post('/fleet/blackbox', FlightBlackboxIngestAction).skipCsrf()
// The operator's own system reports flights here, with a key the holding issued.
route.get('/operator/flights', OperatorFlightListAction).rateLimit(60, 'minute')
route.post('/operator/flights/{id}/results', OperatorFlightResultsAction).skipCsrf()
// A connected drone's own requests, signed in with the key it made itself.
route.post('/drones/check-in', DroneCheckInAction).skipCsrf()
route.post('/drones/flights/{id}/results', DroneFlightResultsAction).skipCsrf()
route.post('/drones/flights/{id}/track', DroneFlightTrackAction).skipCsrf()
route.post('/drones/flights/{id}/frames', DroneFlightFrameAction).skipCsrf()
// What the drone recorded, played back to the people of the holding.
route.get('/flights/{id}/replay', FlightReplayAction).rateLimit(120, 'minute')
route.get('/flights/{id}/frames/{sequence}', FlightFrameAction).rateLimit(600, 'minute')
route.post('/flights/{id}/frames/remove', FlightFramesRemoveAction).skipCsrf()
route.get('/herding/moves/{id}/replay', HerdMoveReplayAction).rateLimit(120, 'minute')
// The holding from above: the survey authority's photo, and the same with its fields marked.
route.get('/aerials/{id}', AerialPhotoAction).rateLimit(300, 'minute')
route.get('/aerials/{id}/marked', AerialMarkedAction).rateLimit(60, 'minute')
route.post('/agronomy/assess', FieldScienceAction).skipCsrf()
route.post('/agronomy/weather-window', WeatherWindowAction).skipCsrf()
route.post('/agronomy/mission-split', MissionSplitAction).skipCsrf()
route.post('/agronomy/resistance-check', ResistanceCheckAction).skipCsrf()
route.post('/agronomy/nutrient-balance', NutrientBalanceAction).skipCsrf()
route.post('/agronomy/bbch-forecast', BbchForecastAction).skipCsrf()
route.post('/agronomy/buffer-check', BufferCheckAction).skipCsrf()
route.post('/agronomy/gross-margin', GrossMarginAction).skipCsrf()
route.post('/agronomy/gap-subsidy', GapSubsidyAction).skipCsrf()
route.post('/agronomy/disease-risk', DiseaseRiskAction).skipCsrf()
route.post('/agronomy/water-balance', WaterBalanceAction).skipCsrf()
route.post('/compliance/prescription-evidence', PrescriptionEvidenceAction).skipCsrf()
route.get('/compliance/spray-journal', SprayJournalAction).rateLimit(60, 'minute')
route.post('/compliance/spray-journal', SprayJournalRecordAction).skipCsrf()
route.get('/compliance/signed-bundle', SignedAuditBundleAction).rateLimit(30, 'minute')
route.get('/portfolio/summary', PortfolioSummaryAction).rateLimit(60, 'minute')
route.post('/security/uspace-check', UspaceCheckAction).skipCsrf()
route.post('/security/emergency-pass', EmergencyPassCreateAction).skipCsrf()
route.post('/security/emergency-pass/{passId}/revoke', EmergencyPassRevokeAction).skipCsrf()
route.get('/security/emergency-pass/{token}', EmergencyPassShowAction).rateLimit(120, 'minute')
route.get('/security/regional-advisory', RegionalAdvisoryListAction).rateLimit(60, 'minute')
route.post('/security/regional-advisory', RegionalAdvisoryCreateAction).skipCsrf()
route.post('/security/regional-advisory/{id}/action', RegionalAdvisoryActionAction).skipCsrf()
route.get('/security/predator-dossier/{incidentId}', PredatorDossierAction).rateLimit(30, 'minute')
route.get('/openapi.json', OpenApiAction).rateLimit(120, 'minute')
route.get('/calendar/holding.ics', CalendarFeedAction).rateLimit(60, 'minute')
route.get('/calendar/feed/{token}', CalendarSubscriptionAction).rateLimit(60, 'minute')
route.post('/calendar/links', CalendarLinkCreateAction).skipCsrf()
route.post('/calendar/links/revoke', CalendarLinkRevokeAction).skipCsrf()

/**
 * Native desktop & iOS JSON endpoints.
 *
 * Accepts Bearer tokens issued by `/api/auth/sign-in` (or the standard session
 * cookie) so the Craft AppKit macOS app and iOS TestFlight app share the same
 * holding-scoped authorisation and data layer without scraping HTML forms.
 */
route.get('/native/dashboard', NativeDashboardAction).rateLimit(120, 'minute')
route.post('/native/detections/{id}', NativeDetectionAction).skipCsrf()
route.post('/native/flights', NativeFlightScheduleAction).skipCsrf()
route.post('/native/flights/{id}/cancel', NativeFlightCancelAction).skipCsrf()
route.post('/native/capabilities', NativeCapabilityAction).skipCsrf()

/**
 * Farm & Property Security System endpoints.
 *
 * Covers multi-sensor trigger fusion, armed operating modes, human-in-the-loop
 * incident response, GDPR Legal Hold and tamper-evident evidence export,
 * delivery/authorized presence passes, SORA/GDPR permits, and fleet-wide
 * emergency halt.
 */
route.get('/security', SecurityOverviewAction).rateLimit(120, 'minute')
// Written out instead of generated, so that a silent coercion alarm is left out.
route.get('/security-incidents', SecurityIncidentIndexAction).middleware('auth').middleware('farm-scope')
route.get('/security-incidents/{id}', SecurityIncidentShowAction).middleware('auth').middleware('farm-scope')
route.post('/security/triggers', SecurityTriggerIngestAction).skipCsrf()
route.post('/security/heartbeats', SecurityHeartbeatIngestAction).skipCsrf()
route.post('/security/mode', SecurityModeAction).skipCsrf()
route.post('/security/incidents/{id}/respond', SecurityIncidentRespondAction).skipCsrf()
route.post('/security/incidents/{id}/legal-hold', SecurityLegalHoldAction).skipCsrf()
route.get('/security/incidents/{id}/evidence', SecurityEvidenceExportAction).rateLimit(60, 'minute')
route.post('/security/passes', SecurityDeliveryPassCreateAction).skipCsrf()
route.post('/security/passes/{id}/revoke', SecurityDeliveryPassRevokeAction).skipCsrf()
route.post('/security/permits', SecurityPermitUpdateAction).skipCsrf()
route.post('/security/readiness-drill', SecurityReadinessDrillAction).skipCsrf()
route.post('/security/duress-check', SecurityDuressAction).skipCsrf()
route.post('/security/pins', SecurityPinsAction).skipCsrf()
route.post('/security/prescriptions/verify', PrescriptionVerifyAction).skipCsrf()
route.post('/security/preflight', CyberPhysicalPreflightAction).skipCsrf()
route.get('/security/island-snapshot', SecurityIslandSnapshotAction).rateLimit(60, 'minute')
route.get('/prescriptions/{fieldId}/isoxml', PrescriptionIsoxmlAction).rateLimit(60, 'minute')
route.get('/sustainability', SustainabilityOverviewAction).rateLimit(60, 'minute')
route.post('/wildlife/rescue-links', KitzrettungCreateLinkAction).skipCsrf()
route.post('/wildlife/rescue-links/{sessionId}/revoke', KitzrettungRevokeLinkAction).skipCsrf()
route.get('/wildlife/rescue/{token}', KitzrettungShowAction).rateLimit(120, 'minute')
route.post('/wildlife/rescue/{token}/confirm', KitzrettungConfirmAction).skipCsrf()
route.get('/compliance/export', CompliancePackExportAction).rateLimit(30, 'minute')
route.get('/health/live', HealthLiveAction).rateLimit(240, 'minute')
route.get('/health/ready', HealthReadyAction).rateLimit(120, 'minute')
route.get('/health/jobs', HealthJobsAction).rateLimit(120, 'minute')
route.get('/health/metrics', HealthMetricsAction).rateLimit(120, 'minute')
route.post('/emergency/halt', EmergencyHaltAction).skipCsrf()

// PHI/REI lockouts, VDLUFA soil lab, spectral indices, Wildschaden claims,
// EU 178/2002 lot traceability, livestock THI, silo/slurry gas safety, zero-trust
// edge enrollment, battery ADR UN3481, Maschinenring tickets, CSP & audit console.
route.post('/agronomy/soil-lab', SoilLabAction).skipCsrf()
route.post('/agronomy/spectral', SpectralPassAction).skipCsrf()
route.post('/agronomy/damage-claim', DamageClaimAction).skipCsrf()
route.post('/agronomy/briefing', GroundedBriefingAction).skipCsrf()
route.get('/agronomy/phi-rei', PhiReiClearanceCheckAction).rateLimit(60, 'minute')
route.post('/agronomy/phi-rei', PhiReiLockoutCreateAction).skipCsrf()
route.post('/agronomy/phi-rei/{id}/void', PhiReiLockoutVoidAction).skipCsrf()
route.get('/agronomy/lots', HarvestLotListAction).rateLimit(60, 'minute')
route.post('/agronomy/lots', HarvestLotRecordAction).skipCsrf()
route.post('/herding/thermal-welfare', ThermalWelfareAction).skipCsrf()
route.post('/fleet/battery-adr', BatteryLifecycleAction).skipCsrf()
route.get('/fleet/contractor-tickets', ContractorTicketListAction).rateLimit(60, 'minute')
route.post('/fleet/contractor-tickets', ContractorTicketCreateAction).skipCsrf()
route.post('/fleet/contractor-tickets/complete', ContractorTicketCompleteAction).skipCsrf()
route.post('/fleet/contractor-tickets/review', ContractorTicketReviewAction).skipCsrf()
route.post('/security/storage-hazard', StorageHazardEvaluateAction).skipCsrf()
route.get('/security/devices', EdgeDevicesListAction).rateLimit(60, 'minute')
route.post('/security/devices/bootstrap', EdgeBootstrapAction).skipCsrf()
route.post('/security/devices/enroll', EdgeEnrollAction).skipCsrf()
route.post('/security/devices/rotate', EdgeRotateKeyAction).skipCsrf()
route.post('/security/csp-report', CspReportIngestAction).skipCsrf()
route.get('/security/csp-report', CspReportSummaryAction).rateLimit(30, 'minute')
route.get('/account/security-audit', HoldingAuditListAction).rateLimit(60, 'minute')
route.post('/account/sessions/revoke-others', RevokeOtherSessionsAction).skipCsrf()

// TAMG veterinary withdrawals, ASF/HPAI/BTV-3 biosecurity, rotational
// grazing GVE/ha, TKG seeding, tank-mix WALES/JKI, water abstraction permits,
// Agri-PV/EPEX energy optimizer, EUDR carbon DDS, orchard chill/frost & EXIF guard.
route.post('/agronomy/seeding-plan', SeedingPlanAction).skipCsrf()
route.post('/agronomy/tank-mix', TankMixAction).skipCsrf()
route.post('/agronomy/eudr-carbon', EudrCarbonAction).skipCsrf()
route.post('/agronomy/orchard-frost', OrchardFrostAction).skipCsrf()
route.get('/agronomy/water-permits', WaterPermitListAction).rateLimit(60, 'minute')
route.post('/agronomy/water-permits', WaterPermitRecordAction).skipCsrf()
route.post('/herding/grazing-plan', GrazingPlanAction).skipCsrf()
route.get('/herding/veterinary', VeterinaryClearanceAction).rateLimit(60, 'minute')
route.post('/herding/veterinary', VeterinaryTreatmentRecordAction).skipCsrf()
route.post('/herding/veterinary/{id}/void', VeterinaryTreatmentVoidAction).skipCsrf()
route.post('/security/biosecurity', BiosecurityEvaluateAction).skipCsrf()
route.post('/security/evidence/sanitize', EvidenceSanitizeAction).skipCsrf()
route.post('/fleet/energy-optimize', EnergyOptimizeAction).skipCsrf()

// DueV §6 slurry spreading gate, crop rotation GAEC 7, grain drying EMC,
// silage/biogas optimizer, dairy bulk-tank pickup gate, ISOBUS machinery efficiency,
// drone swarm route optimizer, edge firmware attestation, and BGB/ArbZG governance.
route.post('/agronomy/slurry-gate', SlurrySpreadingAction).skipCsrf()
route.post('/agronomy/crop-rotation', CropRotationAction).skipCsrf()
route.post('/agronomy/grain-drying', GrainDryingAction).skipCsrf()
route.post('/agronomy/silage-biogas', SilageBiogasAction).skipCsrf()
route.post('/herding/dairy-tank', DairyTankPickupAction).skipCsrf()
route.post('/fleet/machinery-efficiency', MachineryEfficiencyAction).skipCsrf()
route.post('/fleet/swarm-route', SwarmRouteAction).skipCsrf()
route.post('/security/firmware-attest', FirmwareAttestAction).skipCsrf()
route.post('/security/governance', FarmGovernanceAction).skipCsrf()

// Greenhouse VPD, apiary Varroa/pollinators, EU organic Bio-VO 2018/848,
// Hofladen LMIV 14-allergen/recall, drainage nitrate, parametric weather insurance,
// TMR feed ration & CH4, VDE 0105 obstacle clearance, and holding kill-switches.
route.post('/agronomy/greenhouse-vpd', GreenhouseVpdAction).skipCsrf()
route.post('/agronomy/apiary', ApiaryPollinatorAction).skipCsrf()
route.post('/agronomy/organic-audit', OrganicAuditAction).skipCsrf()
route.post('/agronomy/hofladen-recall', HofladenRecallAction).skipCsrf()
route.post('/agronomy/drainage-nitrate', DrainageNitrateAction).skipCsrf()
route.post('/agronomy/parametric-insurance', ParametricInsuranceAction).skipCsrf()
route.post('/herding/feed-ration', FeedRationAction).skipCsrf()
route.post('/fleet/obstacle-clearance', ObstacleClearanceAction).skipCsrf()
route.get('/security/kill-switches', FeatureKillSwitchListAction).rateLimit(60, 'minute')
route.post('/security/kill-switches', FeatureKillSwitchUpdateAction).skipCsrf()

// ABAG soil erosion, forestry/wildfire WBI, viticulture Oechsle/Peronospora,
// strip-trial t-test, drip fertigation, livestock transport EU 1/2005, aquaculture pond,
// TA Laerm drone noise budget, canary tripwires, mTLS pin verification, and TypeScript SDK.
route.post('/agronomy/soil-erosion', SoilErosionAction).skipCsrf()
route.post('/agronomy/forestry', ForestryWildfireAction).skipCsrf()
route.post('/agronomy/viticulture', ViticultureAction).skipCsrf()
route.post('/agronomy/strip-trial', StripTrialAction).skipCsrf()
route.post('/agronomy/fertigation', FertigationAction).skipCsrf()
route.get('/sdk/typescript', TypeScriptSdkAction).rateLimit(60, 'minute')
route.post('/herding/transport-check', LivestockTransportAction).skipCsrf()
route.post('/herding/aquaculture', AquaculturePondAction).skipCsrf()
route.post('/fleet/noise-budget', NoiseBudgetAction).skipCsrf()
route.get('/security/canaries', CanaryListAction).rateLimit(60, 'minute')
route.post('/security/canaries', CanaryMintAction).skipCsrf()
route.post('/security/mtls-verify', MtlsVerifyAction).skipCsrf()

// Soil compaction trafficability, BioAbfV compost/biochar, CA tuber cold storage,
// EU 2016/2031 seed passport, SCS-CN flood hydrology, FAO-29 irrigation salinity,
// EU 2007/43 poultry welfare, DIN SPEC 91434 Agri-PV microgrid, Maschinenring settlement,
// SVLFG lone-worker safety, JIT break-glass & egress DLP, EU AI Act ledger,
// GDPR consent ledger, OCSF/CEF SIEM export, and SLO/quota telemetry.
route.post('/agronomy/soil-compaction', SoilCompactionAction).skipCsrf()
route.post('/agronomy/compost-biochar', CompostBiocharAction).skipCsrf()
route.post('/agronomy/cold-storage', ColdStorageTuberAction).skipCsrf()
route.post('/agronomy/seed-passport', SeedPassportAction).skipCsrf()
route.post('/agronomy/flood-hydrology', FloodHydrologyAction).skipCsrf()
route.post('/agronomy/irrigation-salinity', IrrigationSalinityAction).skipCsrf()
route.post('/herding/poultry-welfare', PoultryWelfareAction).skipCsrf()
route.post('/fleet/microgrid-agripv', MicrogridAgriPvAction).skipCsrf()
route.post('/fleet/machinery-ring', MachineryRingAction).skipCsrf()
route.post('/security/lone-worker', LoneWorkerAction).skipCsrf()
route.get('/security/break-glass', BreakGlassListAction).rateLimit(60, 'minute')
route.post('/security/break-glass', BreakGlassManageAction).skipCsrf()
route.post('/security/egress-dlp', EgressDlpCheckAction).skipCsrf()
route.get('/security/ai-act', AiActDecisionListAction).rateLimit(60, 'minute')
route.post('/security/ai-act', AiActDecisionRecordAction).skipCsrf()
route.post('/security/consents', ConsentLedgerAction).skipCsrf()
route.get('/security/siem/export', SiemExportAction).rateLimit(30, 'minute')
route.get('/security/slo-quota', SloQuotaStatusAction).rateLimit(60, 'minute')

// GHG Scope 1/2/3 & HVO100, EN 12830 cold-chain MKT, EU 2023/915 mycotoxins,
// Cousens IPM weed threshold, GAEC 6 cover-crop biology, MATIF grain hedging,
// EU 2008/120 swine welfare, winter forage reserve, pump hydraulics, Merkle proofs,
// CIDR/XFF & impossible-travel guard, offline Ed25519 entitlements, commit-reveal, and insurance actuarial score.
route.post('/agronomy/decarbonization-scope3', DecarbonizationScope3Action).skipCsrf()
route.post('/agronomy/cold-chain', ColdChainReeferAction).skipCsrf()
route.post('/agronomy/mycotoxin', MycotoxinGuardAction).skipCsrf()
route.post('/agronomy/weed-threshold', WeedThresholdAction).skipCsrf()
route.post('/agronomy/cover-crop', CoverCropBiologyAction).skipCsrf()
route.post('/agronomy/grain-hedging', GrainHedgingAction).skipCsrf()
route.post('/herding/swine-welfare', SwineWelfareAction).skipCsrf()
route.post('/herding/forage-balance', ForageBalanceAction).skipCsrf()
route.post('/fleet/pump-hydraulics', PumpHydraulicsAction).skipCsrf()
route.get('/security/merkle-anchor', MerkleAuditAnchorAction).rateLimit(60, 'minute')
route.post('/security/network-threat', NetworkThreatCheckAction).skipCsrf()
route.post('/security/edge-entitlements', EdgeEntitlementAction).skipCsrf()
route.post('/security/commit-reveal', CommitRevealAction).skipCsrf()
route.post('/security/insurance-actuarial', InsuranceActuarialAction).skipCsrf()

// Hops trellis wind-load, sugar-beet clamp frost, rainwater harvesting,
// SoLaWi CSA farm-box, Bodenpunkte land valuation, BMEL equine welfare, AMS milking robot,
// tractor axle ballast, GF(256) Shamir escrow, Key Transparency log, and ABAC policy guard.
route.post('/agronomy/hops-trellis', HopsTrellisAction).skipCsrf()
route.post('/agronomy/sugar-beet', SugarBeetClampAction).skipCsrf()
route.post('/agronomy/rainwater-harvest', RainwaterHarvestAction).skipCsrf()
route.post('/agronomy/csa-farmbox', CsaFarmBoxAction).skipCsrf()
route.post('/agronomy/land-valuation', LandValuationAction).skipCsrf()
route.post('/herding/equine-welfare', EquineWelfareAction).skipCsrf()
route.post('/herding/milking-robot', MilkingRobotAction).skipCsrf()
route.post('/fleet/tractor-ballast', TractorBallastAction).skipCsrf()
route.post('/security/shamir-escrow', ShamirEscrowAction).skipCsrf()
route.get('/security/key-transparency', KeyTransparencyListAction).rateLimit(60, 'minute')
route.post('/security/key-transparency', KeyTransparencyAppendAction).skipCsrf()
route.post('/security/abac-evaluate', AbacEvaluateAction).skipCsrf()

// CTF tramlines, biogas FOS/TAC fermenter, ISO 17225 wood-chip biomass,
// Regiomat farm vending, ERDE plastics recycling, EU CRCF 2024/3012 MRV,
// small-ruminant FAMACHA welfare, EASA Remote ID, LoRaWAN EU868 duty cycle,
// RTK-GNSS precision guard, RFC 9449 DPoP, Island Bloom revocation, and FIM status.
route.post('/agronomy/ctf-tramline', CtfTramlineAction).skipCsrf()
route.post('/agronomy/biogas-fermenter', BiogasFermenterAction).skipCsrf()
route.post('/agronomy/woodchip-biomass', WoodchipBiomassAction).skipCsrf()
route.post('/agronomy/farm-vending', FarmVendingAction).skipCsrf()
route.post('/agronomy/plastics-recycling', PlasticsRecyclingAction).skipCsrf()
route.post('/agronomy/crcf-mrv', CrcfMrvAction).skipCsrf()
route.post('/herding/small-ruminant', SmallRuminantAction).skipCsrf()
route.post('/fleet/remote-id', EasaRemoteIdAction).skipCsrf()
route.post('/fleet/lorawan-budget', LoRaWanBudgetAction).skipCsrf()
route.post('/fleet/rtk-gnss', RtkGnssAction).skipCsrf()
route.post('/security/dpop-verify', DpopVerifyAction).skipCsrf()
route.post('/security/bloom-revocation', BloomRevocationAction).skipCsrf()
route.get('/security/fim-status', FimSnapshotAction).rateLimit(30, 'minute')

// Gypsum/lime subsoil acidity, soft-fruit polytunnels, manure separator,
// BNatSchG §39 biodiversity, Hofuebergabe DSCR stress test, calf colostrum Brix,
// drone battery-swap staging, EU F-Gas 2024/573, CycloneDX 1.5 SBOM, SLSA v1.0,
// k-anonymized cooperative benchmarks, and ephemeral secret leases.
route.post('/agronomy/gypsum-lime', GypsumLimeAction).skipCsrf()
route.post('/agronomy/soft-fruit-tunnel', SoftFruitTunnelAction).skipCsrf()
route.post('/agronomy/manure-separator', ManureSeparatorAction).skipCsrf()
route.post('/agronomy/biodiversity', BiodiversityHedgerowAction).skipCsrf()
route.post('/agronomy/succession-dscr', FarmSuccessionDscrAction).skipCsrf()
route.post('/herding/calf-colostrum', CalfColostrumAction).skipCsrf()
route.post('/fleet/battery-swap', BatterySwapPlannerAction).skipCsrf()
route.post('/fleet/fgas-compliance', FGasComplianceAction).skipCsrf()
route.get('/security/sbom', SbomExportAction).rateLimit(30, 'minute')
route.post('/security/slsa-attest', SlsaAttestAction).skipCsrf()
route.post('/security/coop-benchmarks', CoopPrivacyBenchmarkAction).skipCsrf()
route.post('/security/secret-leases', SecretLeaseAction).skipCsrf()

// TDR soil-moisture calibration, pome-fruit Streif/Mills scab, seed-potato PVY,
// milling wheat E/A/B/C quality, sprayer JKI nozzle CV%, Wolfschutz electric fence,
// hay-barn spontaneous combustion & DIN EN 62305, seasonal crew MiLoG/ArbStV,
// offline-attenuable Macaroons, Ed25519 Signed Tree Heads, and opt-in chaos readiness drills.
route.post('/agronomy/soil-sensor-cal', SoilSensorCalAction).skipCsrf()
route.post('/agronomy/pome-fruit', PomeFruitStreifAction).skipCsrf()
route.post('/agronomy/seed-potato', SeedPotatoVirusAction).skipCsrf()
route.post('/agronomy/grain-quality', GrainBakingQualityAction).skipCsrf()
route.post('/fleet/nozzle-calibration', NozzleCalibrationAction).skipCsrf()
route.post('/security/fence-energizer', FenceEnergizerAction).skipCsrf()
route.post('/security/barn-fire', BarnFireLightningAction).skipCsrf()
route.post('/security/seasonal-crew', SeasonalCrewAction).skipCsrf()
route.post('/security/macaroon', MacaroonCapabilityAction).skipCsrf()
route.get('/security/signed-tree-head', SignedTreeHeadAction).rateLimit(60, 'minute')
route.post('/security/signed-tree-head', IssueSignedTreeHeadAction).skipCsrf()
route.post('/security/chaos-drill', ChaosDrillAction).skipCsrf()

// Thermal-inversion spray drift, tile-drainage ochre guard, asparagus Johanni foil,
// winter oilseed rape autumn guard, BienenschutzV B1-B4 bee law, DueV §12 slurry storage,
// transition-cow DCAD/BHB, AwSV diesel/AdBlue tank bunding, RFC 7797 detached JWS manifests,
// format-preserving ID pseudonymization + edge attestation, and RFC 8594 policy sunset audit.
route.post('/agronomy/thermal-inversion', ThermalInversionSprayAction).skipCsrf()
route.post('/agronomy/tile-drainage', TileDrainageAction).skipCsrf()
route.post('/agronomy/asparagus-ridge', AsparagusRidgeAction).skipCsrf()
route.post('/agronomy/oilseed-rape', OilseedRapeAutumnAction).skipCsrf()
route.post('/agronomy/bee-protection', BeeProtectionAction).skipCsrf()
route.post('/agronomy/slurry-storage', SlurryStorageCapacityAction).skipCsrf()
route.post('/herding/transition-cow', TransitionCowDcadAction).skipCsrf()
route.post('/fleet/fuel-tank-awsv', FuelTankAwsvAction).skipCsrf()
route.post('/security/detached-jws', DetachedJwsManifestAction).skipCsrf()
route.post('/security/fpe-attestation', FpeAttestationAction).skipCsrf()
route.get('/security/policy-sunsets', PolicySunsetStatusAction).rateLimit(60, 'minute')

// EU copper 7-year cap, grain silo CO2 aeration, Phytobac sprayer wash-pad,
// silage/haylage fermentation, Ollerenshaw liver-fluke forecast, StVZO road transport,
// AES-256-GCM Envelope KMS, Ed25519 signed receipts, and edge clock/X.509 cert guard.
route.post('/agronomy/copper-cap', CopperFungicideCapAction).skipCsrf()
route.post('/agronomy/silo-co2', SiloCo2AerationAction).skipCsrf()
route.post('/agronomy/washpad', SprayerWashpadAction).skipCsrf()
route.post('/herding/silage-fermentation', SilageFermentationAction).skipCsrf()
route.post('/herding/liver-fluke', LiverFlukeForecastAction).skipCsrf()
route.post('/fleet/road-transport', RoadTransportStvzoAction).skipCsrf()
route.post('/security/envelope-kms', EnvelopeKmsAction).skipCsrf()
route.post('/security/signed-receipt', SignedReceiptAction).skipCsrf()
route.post('/security/clock-cert-guard', ClockCertGuardAction).skipCsrf()

// Strict EU Aviation (2019/947, 2019/945, 376/2014, LuftVO §21h), Plant-Protection (PflSchG,
// Reg. 1107/2009, SUD 2009/128/EC, EU 2023/564), TierSchG / Kitzrettung, and GDPR Art. 15-36 / BDSG §4 governance.
route.post('/fleet/easa-operation-check', EasaOperationCheckAction).skipCsrf()
route.get('/fleet/occurrences', EasaOccurrenceListAction)
route.post('/fleet/occurrences', EasaOccurrenceRecordAction).skipCsrf()
route.post('/agronomy/pflschg-gate', PflSchGGateAction).skipCsrf()
route.post('/herding/tierschg-audit', TierSchGAuditAction).skipCsrf()
route.post('/wildlife/kitzrettung-audit', KitzrettungAuditAction).skipCsrf()
route.get('/security/gdpr/breaches', GdprBreachListAction)
route.post('/security/gdpr/breaches', GdprBreachManageAction).skipCsrf()
route.post('/security/gdpr/dpia', GdprDpiaAction).skipCsrf()
route.get('/security/gdpr/ropa', GdprRopaAction)
route.post('/security/gdpr/transfer-audit', GdprTransferAuditAction).skipCsrf()
route.get('/security/gdpr/dsar', GdprDsarListAction)
route.post('/security/gdpr/dsar', GdprDsarManageAction).skipCsrf()

// Deep EU aviation (SORA 2.5 OSO, pilot currency, RED/ADR battery), PPP storage/substance/NT,
// TierSchG cattle/emergency-slaughter/bird-deterrence, and GDPR LIA/DPO/employee/BDSG signage.
route.post('/fleet/sora-oso-check', SoraOsoCheckAction).skipCsrf()
route.post('/fleet/pilot-currency', PilotCurrencyAction).skipCsrf()
route.post('/fleet/red-battery-check', RedBatteryCheckAction).skipCsrf()
route.post('/agronomy/ppp-storage-check', PppStorageCheckAction).skipCsrf()
route.post('/agronomy/substance-ban-check', SubstanceBanCheckAction).skipCsrf()
route.post('/herding/cattle-welfare', CattleWelfareAction).skipCsrf()
route.post('/herding/emergency-slaughter-check', EmergencySlaughterAction).skipCsrf()
route.post('/wildlife/bird-deterrence-check', BirdDeterrenceCheckAction).skipCsrf()
route.post('/security/gdpr/lia', GdprLiaAction).skipCsrf()
route.post('/security/gdpr/dpo-check', GdprDpoCheckAction).skipCsrf()
route.post('/security/gdpr/employee-privacy', GdprEmployeePrivacyAction).skipCsrf()
route.get('/security/gdpr/signage', GdprSignageAction)
route.get('/compliance/scorecard', ComplianceScorecardAction)
route.post('/fleet/uspace-conformance', UspaceConformanceAction).skipCsrf()
route.post('/fleet/luc-om-audit', EasaLucOmAuditAction).skipCsrf()
route.post('/fleet/crossborder-check', EasaCrossBorderAction).skipCsrf()
route.post('/fleet/pdra-sts-check', EasaPdraStsAction).skipCsrf()
route.post('/fleet/airspace-permit-check', EasaAirspacePermitsAction).skipCsrf()
route.post('/fleet/camp-maintenance-check', CampMaintenanceAction).skipCsrf()
route.post('/fleet/weather-icing-check', WeatherIcingKpAction).skipCsrf()
route.post('/fleet/battery-charging-safety', BatteryChargingSafetyAction).skipCsrf()
route.post('/fleet/geo-caging-grb-check', GeoCagingGrbAction).skipCsrf()
route.post('/agronomy/drift-water-matrix', DriftWaterMatrixAction).skipCsrf()
route.post('/agronomy/ipm-check', IpmComplianceAction).skipCsrf()
route.post('/agronomy/ppp-authorisation-check', PppAuthorisationAction).skipCsrf()
route.post('/agronomy/mrl-residue-check', MrlResidueCheckAction).skipCsrf()
route.post('/agronomy/duev-red-zone-check', DuevRedZoneCheckAction).skipCsrf()
route.post('/agronomy/ppp-disposal-check', PppDisposalAction).skipCsrf()
route.post('/agronomy/gaec-cap-check', GaecCapAction).skipCsrf()
route.post('/agronomy/seed-biocontrol-check', SeedBiocontrolAction).skipCsrf()
route.post('/agronomy/wsg-protection-check', WsgProtectionAction).skipCsrf()
route.post('/herding/sow-welfare', SowWelfareAction).skipCsrf()
route.post('/herding/mutilation-traceability-check', MutilationTraceabilityAction).skipCsrf()
route.post('/herding/transport-fitness-check', LivestockTransportFitnessAction).skipCsrf()
route.post('/herding/tierhaltkennzg-check', TierHaltKennzGAction).skipCsrf()
route.post('/herding/biosecurity-antimicrobial-check', BiosecurityAntimicrobialAction).skipCsrf()
route.post('/herding/pasture-welfare-check', PastureOutdoorWelfareAction).skipCsrf()
route.post('/herding/beekeeping-compliance-check', BeekeepingComplianceAction).skipCsrf()
route.post('/herding/small-ruminant-welfare-audit', SmallRuminantWelfareAuditAction).skipCsrf()
route.post('/wildlife/mowing-corridor-check', WildlifeMowingCorridorAction).skipCsrf()
route.post('/security/gdpr/minimization-audit', GdprMinimizationAction).skipCsrf()
route.post('/security/gdpr/consent-art22-audit', GdprConsentArt22Action).skipCsrf()
route.post('/security/gdpr/toms-art26-audit', GdprTomsArt26Action).skipCsrf()
route.post('/security/gdpr/tdddg-cookie-audit', GdprTdddgCookieAuditAction).skipCsrf()
route.post('/security/gdpr/ai-act-interface-audit', GdprAiActInterfaceAction).skipCsrf()
route.post('/security/gdpr/eu-data-act-audit', GdprEuDataActAction).skipCsrf()
route.post('/security/gdpr/nis2-incident-audit', GdprNis2IncidentAction).skipCsrf()
route.post('/security/gdpr/subprocessor-chain-audit', GdprSubprocessorChainAction).skipCsrf()
route.post('/security/gdpr/retention-legal-hold-audit', GdprRetentionLegalHoldAction).skipCsrf()

// `/coming-soon` is served as an STX view from
// `storage/framework/defaults/resources/views/coming-soon.stx`. The
// view auto-resolves through stx-serve, so no route registration is
// needed here. To activate the holding page across the whole app:
//
//   ./buddy coming-soon [--secret=my-magic-token]
//
// Launch the site with `./buddy launch`. Maintenance mode (503 page,
// distinct cookie + state file) is the separate `./buddy down` /
// `./buddy up` pair.

/**
 * The farmer's own session.
 *
 * These are the site's forms, not the API: they answer a browser post with a
 * cookie and a redirect, and a JSON client with a token. The framework's own
 * `/login`, `/register` and `/verify-email` routes are not mounted (see the
 * note at the top of this file), so these are the only auth endpoints.
 *
 * `skipCsrf()` for the same reason the other public forms do: the pages are
 * server-rendered HTML with no token round-trip. A forged cross-site post
 * could still sign a victim into the attacker's account (login CSRF), so both
 * actions refuse a cross-origin form post and set a session cookie only for a
 * same-origin request, and both are rate limited per IP and per email.
 * Sign-out is POST-only so a prefetched link cannot trigger it.
 */
route.post('/auth/sign-in', 'Actions/Auth/SignInAction').skipCsrf()
route.post('/auth/two-factor', TwoFactorVerifyAction).skipCsrf()
route.post('/auth/refresh', RefreshSessionAction).skipCsrf()
route.post('/auth/confirm', ConfirmAccessAction).skipCsrf()
route.post('/auth/two-factor/enable', TwoFactorEnableAction).skipCsrf()
route.post('/auth/two-factor/disable', TwoFactorDisableAction).skipCsrf()
route.post('/auth/two-factor/recovery-codes', TwoFactorRecoveryCodesAction).skipCsrf()
route.post('/auth/sign-up', 'Actions/Auth/SignUpAction').skipCsrf()
route.post('/auth/sign-out', 'Actions/Auth/SignOutAction').skipCsrf()

/**
 * Multi-channel notification center, preferences, and Web Push / mobile push
 * device registration (`@stacksjs/notifications` + `@stacksjs/push`).
 */
route.get('/notifications', NotificationIndexAction)
route.get('/notifications/export', NotificationExportAction).rateLimit(30, 'minute')
route.post('/notifications/read', NotificationMarkReadAction).skipCsrf()
route.post('/notifications/delete', NotificationDeleteAction).skipCsrf()
route.post('/notifications/preferences', NotificationPreferencesAction).skipCsrf()
route.post('/notifications/snooze', NotificationSnoozeAction).skipCsrf()
route.get('/notifications/push/vapid-key', PushVapidKeyAction)
route.post('/notifications/push/subscribe', PushSubscribeAction).skipCsrf()
route.post('/notifications/push/unsubscribe', PushUnsubscribeAction).skipCsrf()
route.post('/notifications/test', NotificationTestAction).skipCsrf()
route.post('/notifications/flush', NotificationOutboxFlushAction).skipCsrf()
route.get('/live-activities', LiveActivityIndexAction)
route.post('/live-activities/register', LiveActivityRegisterAction).skipCsrf()
route.post('/live-activities/unregister', LiveActivityUnregisterAction).skipCsrf()
route.post('/live-activities/demo', LiveActivityDemoAction).skipCsrf()
route.get('/workspace/search', WorkspaceSearchAction)

/**
 * Password reset from the site's own forms. Neither carries a session: asking
 * for a link answers the same whether or not the address has an account, and
 * a reset needs the single-use token from the email. Both check the origin of
 * a browser form post and are rate limited per IP and per address.
 */
route.post('/auth/password/forgot', 'Actions/Auth/ForgotPasswordAction').skipCsrf()
route.post('/auth/password/reset', 'Actions/Auth/ResetPasswordAction').skipCsrf()

/**
 * Email verification for password accounts (`config.auth.emailVerification`).
 *
 * The link is a GET because a mail client opens it; the single-use token in
 * the path is its credential. Resending sends mail, so it is a same-origin
 * POST from the account page, limited per caller.
 */
route.get('/auth/verify-email/{id}/{token}', 'Actions/Auth/VerifyEmailAction')
route.post('/auth/verification-notification', 'Actions/Auth/ResendVerificationAction').skipCsrf()

/**
 * Google and Apple sign-in.
 *
 * GET on both halves because that is what an OAuth redirect is. The CSRF
 * defence here is the `state` cookie the redirect sets and the callback
 * checks, not a form token: the provider posts the farmer back from another
 * origin, where a token from this site could not travel.
 */
route.get('/auth/{provider}/redirect', 'Actions/Auth/SocialRedirectAction').skipCsrf()
route.get('/auth/{provider}/callback', 'Actions/Auth/SocialCallbackAction').skipCsrf()
// Sign in with Apple posts `response_mode=form_post` when name/email scopes are requested.
route.post('/auth/{provider}/callback', 'Actions/Auth/SocialCallbackAction').skipCsrf()
