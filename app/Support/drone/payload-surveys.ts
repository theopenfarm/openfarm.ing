import type { SurveySpec } from './survey-route'

/**
 * What a connected drone does with the camera it carries.
 *
 * Only flights that look and photograph are here. Anything that drops, sprays,
 * herds or drives something off, and everything that needs a site visit first,
 * is never flown without a person.
 */

export const DRONE_PAYLOADS = ['rgb', 'multispectral', 'thermal', 'lidar', 'hopper', 'speaker'] as const
export type DronePayload = typeof DRONE_PAYLOADS[number]

interface PayloadSurveys {
  /** Switched on when the drone is connected, with how many days lie between two flights. */
  start: Readonly<Record<string, number>>
  /** What else it can fly once the farmer switches it on. */
  also: readonly string[]
  spec: SurveySpec
  /** The hours by the sun the pictures have to be taken in, 12 being when it stands highest; any daylight when not given. */
  solarHours?: readonly [from: number, until: number]
}

const NOTHING: PayloadSurveys = { start: {}, also: [], spec: { altitudeM: 0, lineSpacingM: 0, speedMs: 0 } }

const SURVEYS: Readonly<Record<DronePayload, PayloadSurveys>> = {
  rgb: {
    start: { 'field-mapping': 90, 'targeted-weed-control': 21, 'pest-monitoring': 7 },
    also: ['yield-forecasting', 'soil-compaction'],
    spec: { altitudeM: 40, lineSpacingM: 16, speedMs: 8 },
  },
  multispectral: {
    start: { 'plant-disease-detection': 7, 'precision-fertilisation': 30, 'soil-compaction': 180 },
    also: ['yield-forecasting', 'pest-monitoring'],
    spec: { altitudeM: 60, lineSpacingM: 18, speedMs: 8 },
  },
  thermal: {
    start: { 'irrigation-analysis': 14 },
    also: [],
    spec: { altitudeM: 60, lineSpacingM: 14, speedMs: 7 },
    // A thirsty plant is only warmer than a watered one in the heat of the day.
    solarHours: [11.5, 16],
  },
  lidar: {
    start: { 'field-mapping': 90 },
    also: [],
    spec: { altitudeM: 50, lineSpacingM: 25, speedMs: 7 },
  },
  hopper: NOTHING,
  speaker: NOTHING,
}

function surveysOf(payload: string): PayloadSurveys {
  return Object.hasOwn(SURVEYS, payload) ? SURVEYS[payload as DronePayload] : NOTHING
}

export function startingSurveys(payload: string): Array<{ slug: string, cadenceDays: number }> {
  return Object.entries(surveysOf(payload).start).map(([slug, cadenceDays]) => ({ slug, cadenceDays }))
}

/** Every purpose a drone with this payload may be handed. */
export function flyableSurveys(payload: string): string[] {
  const surveys = surveysOf(payload)
  return [...Object.keys(surveys.start), ...surveys.also]
}

export function surveySpec(payload: string): SurveySpec {
  return surveysOf(payload).spec
}

/** Whether the sun over `longitude` is where this payload's pictures need it. */
export function inSolarHours(payload: string, longitude: number, at: Date): boolean {
  const hours = surveysOf(payload).solarHours
  if (!hours)
    return true
  const solar = ((at.getUTCHours() + at.getUTCMinutes() / 60 + longitude / 15) % 24 + 24) % 24
  return solar >= hours[0] && solar < hours[1]
}
