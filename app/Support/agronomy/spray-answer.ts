import type { FieldForecast } from './field-forecast'
import { fillPlaceholders, formatDay, formatTime, pageTranslations } from '../translations'

const iso = (ms: number): string => new Date(ms).toISOString()

/** What a farmer opens the weather to find out, in one sentence of the page's language. */
export function sprayAnswer(forecast: Pick<FieldForecast, 'sprayWindows'>, nowMs: number = Date.now()): string {
  const copy = pageTranslations().weatherConsole
  const next = forecast.sprayWindows[0]
  if (!next)
    return copy.noSpray
  const until = formatTime(iso(next.untilMs))
  return next.fromMs <= nowMs
    ? fillPlaceholders(copy.openNow, { until: `${formatDay(iso(next.untilMs))}, ${until}` })
    : fillPlaceholders(copy.nextWindow, { day: formatDay(iso(next.fromMs)), hours: `${formatTime(iso(next.fromMs))} - ${until}` })
}
