/**
 * One query parameter of a request URL, read exactly: `?e=noholding` gives
 * 'noholding' for `e`, while `?utm_source=sms` gives '' for `e`. Empty when
 * the parameter is absent or the URL does not parse.
 */
export function queryParam(url: string, name: string): string {
  try {
    return new URL(url, 'https://openfarm.ing').searchParams.get(name) ?? ''
  }
  catch {
    return ''
  }
}
