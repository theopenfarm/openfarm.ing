/**
 * Planning, authorising, starting, finishing and stopping a herding move.
 *
 * The endpoints in `app/Actions/Herding/` are thin on purpose: each one reads a
 * request, calls one function here and turns the answer into a response. The
 * decisions - which holdings a caller owns, what hazards and surveyed gates
 * belong to those blocks, whether the mob has finished its mandatory rest
 * window, whether weather/THI and species habituation allow flight, the
 * complete welfare envelope frozen at authorisation, and closed-loop post-move
 * herd calibration - live in `moves/`, one file per stage of a move.
 */

export type { FarmScope, MoveResult } from './moves/scope'
export { emitMoveUpdated } from './moves/scope'
export type { HerdWelfareTrend, SurveyedGate } from './moves/inputs'
export { analyseHerdWelfareTrends, envelopeContextForHerd, exclusionsReadable, findSurveyedGate, herdPriorKnowledgeFromRow, metresPerUnitFor, parseExclusions, parseGates, parseWeatherFromRequest } from './moves/inputs'
export type { LatLon, MoveRoute, PlannedCorridor } from './moves/route'
export { corridorFor, hasUnplacedThreat, moveGeoPath } from './moves/route'
export type { PlanRequest } from './moves/plan'
export { planMove, yieldsToEmergency } from './moves/plan'
export { authoriseMove, moveWeather } from './moves/authorise'
export { launchWeather, startMove } from './moves/fly'
export type { AbortMoveTelemetry, CompleteMoveOutcome, SystemAbortReason } from './moves/finish'
export { abortMove, completeMove, reconcileMove, STOP_CLEARS, SYSTEM_ABORT_REASONS, systemAbortReason } from './moves/finish'
export { expireStaleMoves, rejectMove } from './moves/lapse'
export { auditMoveRecord, everyMoveFor, everyMoveRowFor, movesFor, renderMovePreviewSvg } from './moves/read'
export type { MoveAction } from './state'
