import type { LonLat } from '../geospatial/parcel-import'

/**
 * The livestock demonstration holding: four paddocks on one meadow, three
 * mobs, a summer and autumn of patrols and herd drives, and one night alarm.
 * The outlines follow open grassland on the official aerial photo, with no
 * house or yard inside.
 *
 * Everything here is made up and fixed: no clock and no chance, so publishing
 * it twice gives the same holding twice. `buddy demo:fill` writes it.
 */

export const DEMO_LIVESTOCK_FARM = { name: 'Weidehof Sonnenau', slug: 'weidehof-sonnenau-demo', region: 'Bayern', segment: 'livestock' } as const

export type PaddockKey = 'yard' | 'brook' | 'slope' | 'crest'
export type MobKey = 'heifers' | 'cows' | 'sheep'

export const DEMO_PADDOCKS: ReadonlyArray<{ key: PaddockKey, name: string, crop: string, ring: LonLat[], gates: Array<{ to: PaddockKey, at: LonLat }> }> = [
  { key: 'yard', name: 'Hausweide', crop: 'permanent pasture', ring: [[10.896966, 47.833324], [10.899674, 47.833484], [10.902308, 47.83362], [10.902437, 47.832953], [10.902547, 47.83231], [10.901055, 47.832359], [10.8996, 47.832433], [10.899084, 47.83273], [10.898476, 47.833175], [10.897924, 47.833175], [10.897242, 47.832928], [10.897003, 47.83278]], gates: [{ to: 'brook', at: [10.896929, 47.833015] }, { to: 'slope', at: [10.8982, 47.833509] }] },
  { key: 'brook', name: 'Bachwiese', crop: 'permanent pasture', ring: [[10.894442, 47.833237], [10.895658, 47.833274], [10.896837, 47.833311], [10.896892, 47.832705], [10.896966, 47.831963], [10.896966, 47.831048], [10.895805, 47.831073], [10.894755, 47.831147], [10.894553, 47.832087]], gates: [{ to: 'crest', at: [10.895658, 47.833311] }] },
  { key: 'slope', name: 'Hangkoppel', crop: 'permanent pasture', ring: [[10.896911, 47.833892], [10.8982, 47.834165], [10.899489, 47.834412], [10.901, 47.834832], [10.901903, 47.835129], [10.90216, 47.834288], [10.902289, 47.833707], [10.899674, 47.833571], [10.896947, 47.83341]], gates: [{ to: 'crest', at: [10.896855, 47.83367] }] },
  { key: 'crest', name: 'Kuppe', crop: 'permanent pasture', ring: [[10.894332, 47.834437], [10.895529, 47.834486], [10.896634, 47.834535], [10.896745, 47.833942], [10.896818, 47.833398], [10.895621, 47.833348], [10.894424, 47.833311]], gates: [] },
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
    { kind: 'wildlife', label: 'Roe deer fawn', severity: 'high', status: 'treated', confidence: 0.94, x: 0.42, y: 0.3 },
    { kind: 'wildlife', label: 'Roe deer fawn', severity: 'high', status: 'treated', confidence: 0.91, x: 0.68, y: 0.71 },
  ] },
  { paddock: 'crest', purpose: 'field-mapping', flownAt: '2026-08-14T09:10:00.000Z', minutes: 16, summary: 'Sward and outline mapped.', findings: [
    { kind: 'gap', label: 'Bare patch', severity: 'low', status: 'open', confidence: 0.83, x: 0.22, y: 0.64 },
  ] },
  { paddock: 'brook', purpose: 'livestock-and-fences', flownAt: '2026-11-17T07:55:00.000Z', minutes: 12, summary: 'All 46 heifers counted. One fence post is down.', findings: [
    { kind: 'fence', label: 'Fence post down', severity: 'medium', status: 'open', confidence: 0.88, x: 0.93, y: 0.51 },
  ] },
  { paddock: 'slope', purpose: 'livestock-and-fences', flownAt: '2026-12-08T08:20:00.000Z', minutes: 12, summary: 'All 28 cows counted. One cow lies apart from the others.', findings: [
    { kind: 'livestock', label: 'Cow lying apart', severity: 'high', status: 'confirmed', confidence: 0.79, x: 0.57, y: 0.55 },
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
