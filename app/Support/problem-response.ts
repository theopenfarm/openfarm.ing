/** An RFC 9457 answer for a refusal a program has to understand. */
export function problemResponse(status: number, title: string, detail: string, headers: Record<string, string>): Response {
  return new Response(JSON.stringify({
    type: `https://openfarm.ing/problems/${status === 403 ? 'forbidden' : 'validation_failed'}`,
    title,
    status,
    detail,
  }), {
    status,
    headers: { ...headers, 'Content-Type': 'application/problem+json; charset=utf-8' },
  })
}
