export const delay = (ms: number) =>
  new Promise(resolve => setTimeout(resolve, ms))

export const jsonHeaders = { 'content-type': 'application/json' }

export const okJsonFetch = (body: string) =>
  (async () =>
    new Response(body, {
      status: 200,
      headers: jsonHeaders,
    })) as typeof fetch
