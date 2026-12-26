/** The morning briefing, from the readings it was given. */

import type { FarmField } from './holding'
import { FarmProfile, profileFarmBody } from './profiles'
import { farmFetch, HttpRejectionError } from './session'
import { i18n } from '../native-i18n'

export interface NativeBriefingItem {
  category: string
  severity: 'ok' | 'advisory' | 'block'
  headline: string
  recommendation: string
  citation: string
}

export interface NativeMorningBriefing {
  farmName: string
  overallStatus: 'all_clear' | 'advisories_present' | 'safety_blocks_active'
  summary: string
  items: NativeBriefingItem[]
  generatedAt: string
}

/** Weather measured on site for the briefing. What was not measured is left out, never guessed. */
export interface BriefingReadings {
  ambientTempC?: number
  relativeHumidityPct?: number
  windSpeedMs?: number
  gustSpeedMs?: number
  rainMmH?: number
  visibilityM?: number
  dewPointC?: number
  inversionPresent?: boolean
}

/** The briefing for one field. The server names fields by number, so the name is put in here. */
export async function fetchGroundedMorningBriefing(
  profile: FarmProfile,
  field?: Pick<FarmField, 'id' | 'name'> | null,
  readings: BriefingReadings = {},
): Promise<NativeMorningBriefing> {
  const res = await farmFetch(profile, '/api/agronomy/briefing', {
    method: 'POST',
    body: { ...profileFarmBody(profile), ...readings, ...(field ? { fieldId: field.id } : {}) },
  })
  const json = await res.json().catch(() => null) as { data?: NativeMorningBriefing, message?: string, detail?: string, error?: string } | null
  if (!res.ok || !json?.data)
    throw new HttpRejectionError(res.status, json?.detail || json?.message || json?.error || i18n.native.client.noBriefing)
  if (!field)
    return json.data
  const numbered = `Field ${field.id} `
  return { ...json.data, items: json.data.items.map(item => item.headline.startsWith(numbered) ? { ...item, headline: `${field.name} ${item.headline.slice(numbered.length)}` } : item) }
}
