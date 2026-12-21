/**
 * Escaping for text that goes into HTML, SVG or XML, in a text node or a
 * quoted attribute.
 *
 * One function for all of them, because the copies this replaced had drifted:
 * the mail templates escaped `'`, the SVG renderers did not, and only the XML
 * exporters dropped the control characters XML 1.0 forbids, so a farm name
 * with one of those in it produced an SVG no XML parser would open.
 */

// XML 1.0 allows no C0 control character but tab, line feed and carriage
// return, nor DEL; HTML treats them as parse errors too.
// eslint-disable-next-line no-control-regex
const FORBIDDEN_CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g

/** `value` as text without the control characters markup may not carry. */
export function withoutForbiddenControls(value: unknown): string {
  return String(value ?? '').replace(FORBIDDEN_CONTROL, '')
}

/** `value` as text, with forbidden control characters removed and `& < > " '` escaped. */
export function escapeMarkup(value: unknown): string {
  return withoutForbiddenControls(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}
