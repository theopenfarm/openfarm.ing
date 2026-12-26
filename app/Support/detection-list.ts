import { holdingId } from './farmer-ownership'

/** What a list of findings is narrowed to. */
export interface DetectionFilter { fieldId?: number, kind?: string, severity?: string }

/** Where somebody is on the findings page: what they filtered to, and which page of each list. */
export interface DetectionListState { filter: DetectionFilter, openPage: number, resolvedBefore?: number }

export const DETECTION_SEVERITIES = ['high', 'medium', 'low'] as const

/** Read from the page's address, or from the `list` its forms send along. Anything else in it is dropped. */
export function detectionListState(params: URLSearchParams): DetectionListState {
  const severity = params.get('severity') ?? ''
  const kind = params.get('kind') ?? ''
  return {
    filter: {
      fieldId: holdingId(params.get('field')) ?? undefined,
      kind: /^[a-z][a-z_]{1,39}$/.test(kind) ? kind : undefined,
      severity: DETECTION_SEVERITIES.find(known => known === severity),
    },
    openPage: holdingId(params.get('open_page')) ?? 1,
    resolvedBefore: holdingId(params.get('resolved_before')) ?? undefined,
  }
}

/** Whether a list names a filter that cannot be read. Dropping it would widen what gets closed. */
export function hasUnreadableFilter(params: URLSearchParams): boolean {
  const { fieldId, kind, severity } = detectionListState(params).filter
  return Boolean((params.get('field') && !fieldId) || (params.get('kind') && !kind) || (params.get('severity') && !severity))
}

export function isFiltered(filter: DetectionFilter): boolean {
  return Boolean(filter.fieldId || filter.kind || filter.severity)
}

/** The same place as an address again, without the holding. */
export function detectionListQuery({ filter, openPage, resolvedBefore }: DetectionListState): string {
  const params = new URLSearchParams()
  if (filter.fieldId)
    params.set('field', String(filter.fieldId))
  if (filter.kind)
    params.set('kind', filter.kind)
  if (filter.severity)
    params.set('severity', filter.severity)
  if (openPage > 1)
    params.set('open_page', String(openPage))
  if (resolvedBefore)
    params.set('resolved_before', String(resolvedBefore))
  return params.toString()
}

/**
 * Where a form on the findings page goes back to: the same filter and page, and
 * down to the finding named in `then`, the one after the finding dealt with.
 */
export function backToDetections(request: { get: (key: string) => unknown }, outcome: string): string {
  const list = detectionListQuery(detectionListState(new URLSearchParams(String(request.get('list') ?? ''))))
  const then = holdingId(request.get('then'))
  return `/dashboard/detections?${outcome}${list ? `&${list}` : ''}${then ? `#detection-${then}-name` : ''}`
}
