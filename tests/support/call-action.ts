interface Callable { handle: (request: any) => any }

/**
 * Calls an action's handler with a JSON body, as the router hands it over
 * once the body is parsed. For endpoints that need no session.
 */
export async function callAction(
  action: Callable,
  body: Record<string, unknown> = {},
): Promise<{ status: number, body: any }> {
  const response = await action.handle({
    jsonBody: body,
    headers: new Headers({ 'content-type': 'application/json' }),
    url: 'https://openfarm.ing/api/test',
    method: 'POST',
    get: (key: string) => body[key],
    all: () => body,
    ip: () => '127.0.0.1',
  }) as Response
  return { status: response.status, body: await response.json() }
}
