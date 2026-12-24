import type { LonLat } from '../geospatial/parcel-import'

/**
 * The livestock demonstration holding: four paddocks around a yard, three
 * mobs, a summer and autumn of patrols and herd drives, and one night alarm.
 *
 * Everything here is made up and fixed: no clock and no chance, so publishing
 * it twice gives the same holding twice. `buddy demo:fill` writes it.
 */

export const DEMO_LIVESTOCK_FARM = { name: 'Weidehof Sonnenau', slug: 'weidehof-sonnenau-demo', region: 'Bayern', segment: 'livestock' } as const

const ORIGIN: LonLat = [10.312, 47.729]
const at = (east: number, north: number): LonLat => [
  Number((ORIGIN[0] + east / (111_195 * Math.cos(ORIGIN[1] * Math.PI / 180))).toFixed(7)),
  Number((ORIGIN[1] + north / 111_195).toFixed(7)),
]

export type PaddockKey = 'yard' | 'brook' | 'slope' | 'crest'
export type MobKey = 'heifers' | 'cows' | 'sheep'

export const DEMO_PADDOCKS: ReadonlyArray<{ key: PaddockKey, name: string, crop: string, ring: LonLat[], gates: Array<{ to: PaddockKey, at: LonLat }> }> = [
  { key: 'yard', name: 'Hausweide', crop: 'permanent pasture', ring: [at(0, 0), at(130, -14), at(260, -8), at(268, 96), at(264, 190), at(140, 204), at(8, 198), at(-6, 90)], gates: [{ to: 'brook', at: at(270, 92) }, { to: 'slope', at: at(142, 208) }] },
  { key: 'brook', name: 'Bachwiese', crop: 'permanent pasture', ring: [at(274, -8), at(420, -22), at(556, 4), at(562, 104), at(548, 198), at(410, 206), at(272, 192), at(276, 92)], gates: [{ to: 'crest', at: at(412, 210) }] },
  { key: 'slope', name: 'Hangkoppel', crop: 'permanent pasture', ring: [at(10, 208), at(142, 214), at(264, 200), at(276, 310), at(270, 418), at(150, 436), at(24, 424), at(2, 316)], gates: [{ to: 'crest', at: at(280, 312) }] },
  { key: 'crest', name: 'Kuppe', crop: 'permanent pasture', ring: [at(274, 202), at(412, 216), at(548, 208), at(566, 310), at(552, 414), at(416, 432), at(280, 418), at(286, 310)], gates: [] },
]

export const DEMO_MOBS: ReadonlyArray<{ key: MobKey, name: string, species: 'cattle' | 'sheep', mobClass: string, head: number, profile: 'calm' | 'standard' | 'shy', on: PaddockKey, flightZoneM: number, calmMoves: number, youngAtFoot: boolean }> = [
  { key: 'heifers', name: 'Jungrinder', species: 'cattle', mobClass: 'heifers', head: 46, profile: 'standard', on: 'brook', flightZoneM: 24, calmMoves: 2, youngAtFoot: false },
  { key: 'cows', name: 'Mutterkühe', species: 'cattle', mobClass: 'suckler cows', head: 28, profile: 'calm', on: 'slope', flightZoneM: 19, calmMoves: 1, youngAtFoot: true },
  { key: 'sheep', name: 'Schafherde', species: 'sheep', mobClass: 'ewes', head: 118, profile: 'shy', on: 'crest', flightZoneM: 31, calmMoves: 1, youngAtFoot: false },
]

/** Oldest first, so each drive starts where the one before it left the mob. */
export const DEMO_DRIVES: ReadonlyArray<{ mob: MobKey, from: PaddockKey, to: PaddockKey, startedAt: string, minutes: number, stopped: boolean, easeOffs: number, distress: number, battery: number }> = [
  { mob: 'heifers', from: 'slope', to: 'yard', startedAt: '2026-10-06T07:40:00.000Z', minutes: 11, stopped: false, easeOffs: 1, distress: 0.03, battery: 74 },
  { mob: 'cows', from: 'crest', to: 'slope', startedAt: '2026-10-19T08:15:00.000Z', minutes: 13, stopped: false, easeOffs: 2, distress: 0.04, battery: 69 },
  { mob: 'sheep', from: 'brook', to: 'crest', startedAt: '2026-10-27T09:05:00.000Z', minutes: 9, stopped: false, easeOffs: 0, distress: 0.02, battery: 78 },
  { mob: 'heifers', from: 'yard', to: 'brook', startedAt: '2026-11-10T08:30:00.000Z', minutes: 12, stopped: false, easeOffs: 1, distress: 0.03, battery: 71 },
  { mob: 'cows', from: 'slope', to: 'yard', startedAt: '2026-11-24T09:20:00.000Z', minutes: 6, stopped: true, easeOffs: 4, distress: 0.11, battery: 83 },
]

export const DEMO_PATROLS: ReadonlyArray<{ paddock: PaddockKey, purpose: string, flownAt: string, minutes: number, summary: string, findings: Array<{ kind: 'livestock' | 'fence' | 'wildlife' | 'gap' | 'intruder', label: string, severity: 'low' | 'medium' | 'high', status: 'open' | 'confirmed' | 'treated', confidence: number, x: number, y: number }> }> = [
  { paddock: 'yard', purpose: 'wildlife-rescue', flownAt: '2026-06-02T03:50:00.000Z', minutes: 14, summary: 'Searched before mowing. Two fawns found and carried out.', findings: [
    { kind: 'wildlife', label: 'Roe deer fawn', severity: 'high', status: 'treated', confidence: 0.94, x: 0.31, y: 0.42 },
    { kind: 'wildlife', label: 'Roe deer fawn', severity: 'high', status: 'treated', confidence: 0.91, x: 0.68, y: 0.71 },
  ] },
  { paddock: 'crest', purpose: 'field-mapping', flownAt: '2026-08-14T09:10:00.000Z', minutes: 16, summary: 'Sward and outline mapped.', findings: [
    { kind: 'gap', label: 'Bare patch', severity: 'low', status: 'open', confidence: 0.83, x: 0.22, y: 0.64 },
  ] },
  { paddock: 'brook', purpose: 'livestock-and-fences', flownAt: '2026-11-17T07:55:00.000Z', minutes: 12, summary: 'All 46 heifers counted. One fence post is down.', findings: [
    { kind: 'fence', label: 'Fence post down', severity: 'medium', status: 'open', confidence: 0.88, x: 0.93, y: 0.51 },
  ] },
  { paddock: 'slope', purpose: 'livestock-and-fences', flownAt: '2026-12-08T08:20:00.000Z', minutes: 12, summary: 'All 28 cows counted. One cow lies apart from the others.', findings: [
    { kind: 'livestock', label: 'Cow lying apart', severity: 'high', status: 'confirmed', confidence: 0.79, x: 0.57, y: 0.33 },
  ] },
  { paddock: 'yard', purpose: 'intruder-detection', flownAt: '2026-12-12T21:40:00.000Z', minutes: 9, summary: 'Checked the yard gate after an alarm. A walker had left it open.', findings: [
    { kind: 'intruder', label: 'Person at the gate', severity: 'medium', status: 'treated', confidence: 0.86, x: 0.95, y: 0.5 },
  ] },
]

export const DEMO_ALARM = {
  paddock: 'yard' as PaddockKey,
  at: '2026-12-12T21:43:30.000Z',
  closedAt: '2026-12-12T22:05:00.000Z',
  zone: 'Hofzufahrt',
  subject: 'person',
  summary: 'The gate opened after dark. The drone found a walker, who went on. The gate was closed again.',
}
