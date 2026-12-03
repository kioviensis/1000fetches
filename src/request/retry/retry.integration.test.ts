import { expectTypeOf } from 'expect-type'
import { HttpResponse, http } from 'msw'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { jsonHeaders } from '../../testing/helpers'

import { createHttpClient } from '../../client'
import {
  ContractValidationError,
  HttpError,
  InvalidRetryConfigError,
  MiddlewareError,
  AbortError,
  SerializationError,
  TimeoutError,
} from '../../errors'
import { expectRequestFailure } from '../../testing/stubs'
import { server } from '../../testing/setup'
import { ResponseType } from '../../types'

describe('retry config validation', () => {
  it('rejects a negative maxRetries as InvalidRetryConfigError', async () => {
    const retryClient = createHttpClient({
      baseUrl: 'https://api.example.com',
      fetch: (async () =>
        new Response('{"ok":true}', {
          status: 200,
          headers: jsonHeaders,
        })) as typeof fetch,
      retry: { maxRetries: -1, retryStatusCodes: [500] },
    })

    const error = await expectRequestFailure(
      retryClient.get('/negative-max-retries')
    )

    expect(error).toBeInstanceOf(InvalidRetryConfigError)
    expect((error as InvalidRetryConfigError).field).toBe('maxRetries')
    expect((error as InvalidRetryConfigError).value).toBe(-1)
  })

  it('rejects a fractional maxRetries as InvalidRetryConfigError', async () => {
    const retryClient = createHttpClient({
      baseUrl: 'https://api.example.com',
      fetch: (async () =>
        new Response('{"error":"server"}', {
          status: 500,
          headers: jsonHeaders,
        })) as typeof fetch,
      retry: { maxRetries: 1.5, retryStatusCodes: [500] },
    })

    const error = await expectRequestFailure(retryClient.get('/fractional'))

    expect(error).toBeInstanceOf(InvalidRetryConfigError)
    expect((error as InvalidRetryConfigError).field).toBe('maxRetries')
  })

  it('rejects a NaN retryDelay as InvalidRetryConfigError', async () => {
    const retryClient = createHttpClient({
      baseUrl: 'https://api.example.com',
      fetch: (async () =>
        new Response('{"error":"server"}', {
          status: 500,
          headers: jsonHeaders,
        })) as typeof fetch,
      retry: { retryDelay: Number.NaN, retryStatusCodes: [500] },
    })

    const error = await expectRequestFailure(retryClient.get('/nan-delay'))

    expect(error).toBeInstanceOf(InvalidRetryConfigError)
    expect((error as InvalidRetryConfigError).field).toBe('retryDelay')
  })

  it('keeps client retry defaults when the request sets maxRetries to undefined', async () => {
    let callCount = 0
    const retryClient = createHttpClient({
      baseUrl: 'https://api.example.com',
      fetch: (async () => {
        callCount += 1
        return new Response('{"error":"server"}', {
          status: 500,
          headers: jsonHeaders,
        })
      }) as typeof fetch,
      retry: { maxRetries: 2, retryDelay: 1, retryStatusCodes: [500] },
    })

    const error = await expectRequestFailure(
      retryClient.get('/undefined-merge', { retry: { maxRetries: undefined } })
    )

    expect(error).toBeInstanceOf(HttpError)
    expect(callCount).toBe(3)
  })

  it('snapshots retry config at client creation', async () => {
    let callCount = 0
    const retryConfig = {
      maxRetries: 2,
      retryDelay: 1,
      retryStatusCodes: [500],
    }
    const retryClient = createHttpClient({
      baseUrl: 'https://api.example.com',
      fetch: (async () => {
        callCount += 1
        return new Response('{"error":"server"}', {
          status: 500,
          headers: jsonHeaders,
        })
      }) as typeof fetch,
      retry: retryConfig,
    })

    retryConfig.maxRetries = 0

    const error = await expectRequestFailure(retryClient.get('/snapshot'))

    expect(error).toBeInstanceOf(HttpError)
    expect(callCount).toBe(3)
  })

  it('clamps a jitter function that returns NaN to a zero delay', async () => {
    const seenDelays: number[] = []
    const retryClient = createHttpClient({
      baseUrl: 'https://api.example.com',
      fetch: (async () =>
        new Response('{"error":"server"}', {
          status: 500,
          headers: jsonHeaders,
        })) as typeof fetch,
      retry: {
        maxRetries: 1,
        retryDelay: 300,
        backoffFactor: 1,
        retryStatusCodes: [500],
        jitter: () => Number.NaN,
        onRetry: event => {
          seenDelays.push(event.delay)
        },
      },
    })

    const error = await expectRequestFailure(retryClient.get('/nan-jitter'))

    expect(error).toBeInstanceOf(HttpError)
    expect(seenDelays).toEqual([0])
  })
})

it('retries on 500 errors and eventually succeeds with correct call count', async () => {
  const retryClient = createHttpClient({
    baseUrl: 'https://api.example.com',
    retry: {
      maxRetries: 2,
      retryDelay: 1,
      retryStatusCodes: [500],
    },
  })

  let callCount = 0
  server.use(
    http.get('https://api.example.com/retry-test', () => {
      callCount += 1
      if (callCount <= 2) {
        return HttpResponse.json({}, { status: 500 })
      }
      return HttpResponse.json({ success: true }, { status: 200 })
    })
  )

  const retryResponse = await retryClient.get('/retry-test')
  expectTypeOf(retryResponse).toEqualTypeOf<ResponseType<unknown>>()
  expect(retryResponse.data).toEqual({ success: true })
  expect(callCount).toBe(3)
})

it('supports retry as the client-level retry shortcut', async () => {
  const retryClient = createHttpClient({
    baseUrl: 'https://api.example.com',
    retry: {
      maxRetries: 2,
      retryDelay: 1,
      retryStatusCodes: [500],
    },
  })

  let callCount = 0
  server.use(
    http.get('https://api.example.com/retry-shortcut', () => {
      callCount += 1
      if (callCount <= 2) {
        return HttpResponse.json({}, { status: 500 })
      }
      return HttpResponse.json({ success: true }, { status: 200 })
    })
  )

  const retryResponse = await retryClient.get('/retry-shortcut')
  expect(retryResponse.data).toEqual({ success: true })
  expect(callCount).toBe(3)
})

it('lets request retry false disable client retry', async () => {
  let callCount = 0
  const retryClient = createHttpClient({
    baseUrl: 'https://api.example.com',
    fetch: (async () => {
      callCount += 1
      return new Response('{"error":"server"}', {
        status: 500,
        headers: { 'content-type': 'application/json' },
      })
    }) as typeof fetch,
    retry: {
      maxRetries: 2,
      retryDelay: 1,
      retryStatusCodes: [500],
    },
  })

  await expect(
    retryClient.get('/disabled-client-retry', { retry: false })
  ).rejects.toThrow(HttpError)
  expect(callCount).toBe(1)
})

it('retries HTTP status failures even when the error body is malformed', async () => {
  let callCount = 0
  const retryClient = createHttpClient({
    baseUrl: 'https://api.example.com',
    fetch: (async () => {
      callCount += 1

      if (callCount === 1) {
        return new Response('not-json', {
          status: 500,
          headers: { 'content-type': 'application/json' },
        })
      }

      return new Response('{"success":true}', {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }) as typeof fetch,
    retry: {
      maxRetries: 1,
      retryDelay: 1,
      retryStatusCodes: [500],
    },
  })

  const response = await retryClient.get('/malformed-error-body')

  expect(response.data).toEqual({ success: true })
  expect(callCount).toBe(2)
})

it('does not retry unless retry options are enabled', async () => {
  let callCount = 0

  const client = createHttpClient({
    baseUrl: 'https://api.example.com',
    fetch: (async () => {
      callCount += 1
      return new Response('{"error":"server"}', {
        status: 500,
        headers: { 'content-type': 'application/json' },
      })
    }) as typeof fetch,
  })

  await expect(client.get('/no-default-retry')).rejects.toThrow(HttpError)
  expect(callCount).toBe(1)
})

it('does not retry on 400 client errors', async () => {
  let callCount = 0
  const retryClient = createHttpClient({
    baseUrl: 'https://api.example.com',
    fetch: (async () => {
      callCount += 1
      return new Response('{"error":"bad request"}', {
        status: 400,
        headers: { 'content-type': 'application/json' },
      })
    }) as typeof fetch,
    retry: {
      maxRetries: 2,
      retryStatusCodes: [500, 502, 503],
    },
  })

  await expect(retryClient.get('/bad-request')).rejects.toThrow(HttpError)
  expect(callCount).toBe(1)
})

it('does not retry unsafe methods by default', async () => {
  let callCount = 0
  const retryClient = createHttpClient({
    baseUrl: 'https://api.example.com',
    fetch: (async () => {
      callCount += 1
      return new Response('{"error":"server"}', {
        status: 500,
        headers: { 'content-type': 'application/json' },
      })
    }) as typeof fetch,
    retry: {
      maxRetries: 2,
      retryDelay: 1,
      retryStatusCodes: [500],
    },
  })

  await expect(retryClient.post('/unsafe', { name: 'Ada' })).rejects.toThrow(
    HttpError
  )
  expect(callCount).toBe(1)
})

it('retries unsafe methods when explicitly enabled', async () => {
  let callCount = 0
  const retryClient = createHttpClient({
    baseUrl: 'https://api.example.com',
    fetch: (async () => {
      callCount += 1

      if (callCount === 1) {
        return new Response('{"error":"server"}', {
          status: 500,
          headers: { 'content-type': 'application/json' },
        })
      }

      return new Response('{"success":true}', {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }) as typeof fetch,
    retry: {
      maxRetries: 1,
      retryDelay: 1,
      retryStatusCodes: [500],
      retryUnsafeMethods: true,
    },
  })

  const response = await retryClient.post('/unsafe', { name: 'Ada' })

  expect(response.data).toEqual({ success: true })
  expect(callCount).toBe(2)
})

it('does not retry one-shot ReadableStream request bodies', async () => {
  let callCount = 0
  const retryClient = createHttpClient({
    baseUrl: 'https://api.example.com',
    fetch: (async () => {
      callCount += 1
      return new Response('{"error":"server"}', {
        status: 500,
        headers: { 'content-type': 'application/json' },
      })
    }) as typeof fetch,
    retry: {
      maxRetries: 2,
      retryDelay: 1,
      retryStatusCodes: [500],
      retryUnsafeMethods: true,
    },
  })

  await expect(
    retryClient.request('/stream', {
      method: 'POST',
      body: new ReadableStream(),
    })
  ).rejects.toThrow(HttpError)
  expect(callCount).toBe(1)
})

it('honors Retry-After, jitter, and onRetry metadata', async () => {
  let callCount = 0
  const onRetry = vi.fn()
  const randomSpy = vi.spyOn(Math, 'random').mockReturnValue(0)

  try {
    const retryClient = createHttpClient({
      baseUrl: 'https://api.example.com',
      fetch: (async () => {
        callCount += 1

        if (callCount === 1) {
          return new Response('{"error":"busy"}', {
            status: 503,
            headers: {
              'content-type': 'application/json',
              'retry-after': '0',
            },
          })
        }

        if (callCount === 2) {
          return new Response('{"error":"again"}', {
            status: 503,
            headers: { 'content-type': 'application/json' },
          })
        }

        return new Response('{"success":true}', {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }) as typeof fetch,
      retry: {
        maxRetries: 2,
        retryDelay: 10,
        retryStatusCodes: [503],
        jitter: 'full',
        onRetry,
      },
    })

    const response = await retryClient.get('/retry-after')

    expect(response.data).toEqual({ success: true })
    expect(onRetry).toHaveBeenCalledTimes(2)
    expect(onRetry).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        delay: 0,
        method: 'GET',
        nextAttempt: 1,
        retryCount: 0,
        url: 'https://api.example.com/retry-after',
      })
    )
    expect(onRetry).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        delay: 0,
        nextAttempt: 2,
        retryCount: 1,
      })
    )
  } finally {
    randomSpy.mockRestore()
  }
})

it('uses exponential backoff with increasing delays', async () => {
  const delays: number[] = []
  const retryClient = createHttpClient({
    baseUrl: 'https://api.example.com',
    fetch: (async () =>
      new Response('{"error":"server"}', {
        status: 500,
        headers: { 'content-type': 'application/json' },
      })) as typeof fetch,
    retry: {
      maxRetries: 2,
      retryDelay: 10,
      backoffFactor: 2,
      onRetry: event => {
        delays.push(event.delay)
      },
    },
  })

  const error = await retryClient
    .get('/backoff-test')
    .catch((cause: unknown) => cause)

  expect(error).toBeInstanceOf(HttpError)
  expect(delays).toEqual([10, 20])
})

it('retries on network errors when enabled', async () => {
  const retryClient = createHttpClient({
    baseUrl: 'https://api.example.com',
    retry: {
      maxRetries: 1,
      retryDelay: 0,
      retryNetworkErrors: true,
    },
  })

  const networkRetryResponse = await retryClient.get('/network-retry')
  expectTypeOf(networkRetryResponse).toEqualTypeOf<ResponseType<unknown>>()
  expect(networkRetryResponse.data).toEqual({ success: true })
})

it('does not retry response middleware failures by default', async () => {
  let callCount = 0

  const retryClient = createHttpClient({
    baseUrl: 'https://api.example.com',
    fetch: (async () => {
      callCount += 1
      return new Response('{"ok":true}', {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }) as typeof fetch,
    onResponseMiddleware: () => undefined as never,
    retry: {
      maxRetries: 2,
      retryDelay: 1,
      retryStatusCodes: [500],
    },
  })

  await expect(retryClient.get('/middleware-failure')).rejects.toThrow(
    MiddlewareError
  )
  expect(callCount).toBe(1)
})

it('does not retry contract validation failures by default', async () => {
  let callCount = 0

  const retryClient = createHttpClient({
    baseUrl: 'https://api.example.com',
    fetch: (async () => {
      callCount += 1
      return new Response('{"success":"nope"}', {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }) as typeof fetch,
    retry: {
      maxRetries: 2,
      retryDelay: 1,
      retryStatusCodes: [500],
    },
  })

  await expect(
    retryClient
      .get('/schema-failure')
      .contract(z.object({ success: z.boolean() }))
  ).rejects.toThrow(ContractValidationError)
  expect(callCount).toBe(1)
})

it('does not retry serialization failures by default', async () => {
  let callCount = 0

  const retryClient = createHttpClient({
    baseUrl: 'https://api.example.com',
    fetch: (async () => {
      callCount += 1
      return new Response('not-json', {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }) as typeof fetch,
    retry: {
      maxRetries: 2,
      retryDelay: 1,
      retryStatusCodes: [500],
    },
  })

  await expect(
    retryClient.get('/serialization-failure', { responseType: 'json' })
  ).rejects.toThrow(SerializationError)
  expect(callCount).toBe(1)
})

it('lets custom shouldRetry override the built-in policy', async () => {
  let callCount = 0

  const retryClient = createHttpClient({
    baseUrl: 'https://api.example.com',
    fetch: (async () => {
      callCount += 1

      if (callCount === 1) {
        return new Response('{"error":"retry me"}', {
          status: 400,
          headers: { 'content-type': 'application/json' },
        })
      }

      return new Response('{"success":true}', {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }) as typeof fetch,
    retry: {
      maxRetries: 1,
      retryDelay: 1,
      retryStatusCodes: [500],
      shouldRetry: (_error, retryCount) => retryCount === 0,
    },
  })

  const response = await retryClient.get('/custom-should-retry')
  expect(response.data).toEqual({ success: true })
  expect(callCount).toBe(2)
})

it('stops retrying when Retry-After exceeds the max retry delay', async () => {
  let callCount = 0
  const retryClient = createHttpClient({
    baseUrl: 'https://api.example.com',
    fetch: (async () => {
      callCount += 1

      if (callCount === 1) {
        return new Response('{"error":"server"}', {
          status: 500,
          headers: {
            'content-type': 'application/json',
            'retry-after': '30',
          },
        })
      }

      return new Response('{"success":true}', {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }) as typeof fetch,
    retry: {
      maxRetries: 3,
      maxRetryDelay: 5000,
      retryDelay: 10,
      retryStatusCodes: [500],
    },
  })

  const error = await retryClient.get('/retry-after-exceeds-max-delay').then(
    () => undefined,
    (caught: unknown) => caught
  )

  expect(error).toBeInstanceOf(HttpError)
  expect((error as HttpError).status).toBe(500)
  expect(callCount).toBe(1)
})

it('treats a throwing shouldRetry as no retry', async () => {
  let callCount = 0
  const retryClient = createHttpClient({
    baseUrl: 'https://api.example.com',
    fetch: (async () => {
      callCount += 1

      if (callCount === 1) {
        return new Response('{"error":"server"}', {
          status: 500,
          headers: { 'content-type': 'application/json' },
        })
      }

      return new Response('{"success":true}', {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }) as typeof fetch,
    retry: {
      maxRetries: 2,
      retryDelay: 1,
      retryStatusCodes: [500],
      shouldRetry: () => {
        throw new Error('policy bug')
      },
    },
  })

  const error = await retryClient.get('/throwing-should-retry').then(
    () => undefined,
    (caught: unknown) => caught
  )

  expect(error).toBeInstanceOf(HttpError)
  expect((error as HttpError).status).toBe(500)
  expect(callCount).toBe(1)
})

it('keeps the successful retry when onRetry throws', async () => {
  let callCount = 0
  const retryClient = createHttpClient({
    baseUrl: 'https://api.example.com',
    fetch: (async () => {
      callCount += 1

      if (callCount === 1) {
        return new Response('{"error":"server"}', {
          status: 500,
          headers: { 'content-type': 'application/json' },
        })
      }

      return new Response('{"success":true}', {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }) as typeof fetch,
    retry: {
      maxRetries: 1,
      retryDelay: 1,
      retryStatusCodes: [500],
      onRetry: () => {
        throw new Error('observer bug')
      },
    },
  })

  const response = await retryClient.get('/onretry-throw-success')

  expect(response.data).toEqual({ success: true })
  expect(callCount).toBe(2)
})

it('keeps the original error when onRetry throws and all attempts fail', async () => {
  let callCount = 0
  const retryClient = createHttpClient({
    baseUrl: 'https://api.example.com',
    fetch: (async () => {
      callCount += 1
      return new Response('{"error":"server"}', {
        status: 500,
        headers: { 'content-type': 'application/json' },
      })
    }) as typeof fetch,
    retry: {
      maxRetries: 1,
      retryDelay: 1,
      retryStatusCodes: [500],
      onRetry: () => {
        throw new Error('observer bug')
      },
    },
  })

  const error = await retryClient.get('/onretry-throw-all-fail').then(
    () => undefined,
    (caught: unknown) => caught
  )

  expect(error).toBeInstanceOf(HttpError)
  expect((error as HttpError).status).toBe(500)
  expect(callCount).toBe(2)
})

it('bounds the total wait across retries with a single timeout', async () => {
  let callCount = 0
  const retryClient = createHttpClient({
    baseUrl: 'https://api.example.com',
    fetch: (async () => {
      callCount += 1
      if (callCount === 1) {
        return new Response('{"error":"server"}', {
          status: 500,
          headers: { 'content-type': 'application/json' },
        })
      }
      await new Promise(resolve => {
        setTimeout(resolve, 300)
      })
      return new Response('{"error":"server"}', {
        status: 500,
        headers: { 'content-type': 'application/json' },
      })
    }) as typeof fetch,
    retry: {
      maxRetries: 2,
      retryDelay: 150,
      retryStatusCodes: [500],
    },
    timeout: 400,
  })

  const error = await retryClient.get('/chain-wide-timeout').then(
    () => undefined,
    (caught: unknown) => caught
  )

  expect(error).toBeInstanceOf(TimeoutError)
  expect(callCount).toBe(2)
})

it('cancels the response body of a failed attempt before the backoff', async () => {
  const events: string[] = []
  let callCount = 0

  const failedAttemptBody = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('{"error":"server"}'))
      controller.close()
    },
  })

  let firstResponse: Response | undefined

  const retryClient = createHttpClient({
    baseUrl: 'https://api.example.com',
    fetch: (async () => {
      callCount += 1

      if (callCount === 1) {
        firstResponse = new Response(failedAttemptBody, {
          status: 500,
          headers: { 'content-type': 'application/json' },
        })
        return firstResponse
      }

      if (!firstResponse) {
        throw new Error('first response missing')
      }

      const reader = firstResponse.body!.getReader()
      const chunk = await reader.read()
      reader.releaseLock()
      events.push(chunk.done ? 'cancel-failed-attempt-body' : 'body-still-open')

      events.push(`fetch-${callCount}`)
      return new Response('{"success":true}', {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }) as typeof fetch,
    retry: {
      maxRetries: 1,
      retryDelay: 1,
      retryStatusCodes: [500],
    },
  })

  const response = await retryClient.get('/cancel-failed-attempt-body')

  expect(response.data).toEqual({ success: true })
  expect(callCount).toBe(2)
  expect(events[0]).toBe('cancel-failed-attempt-body')
  expect(events[1]).toBe('fetch-2')
})

it('rejects with TimeoutError at the deadline when fetch ignores the abort signal', async () => {
  vi.useFakeTimers()

  const timeoutClient = createHttpClient({
    baseUrl: 'https://api.example.com',
    fetch: (async (_url, init) => {
      return await new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener(
          'abort',
          () => {
            reject(
              Object.assign(new Error('aborted'), {
                name: 'AbortError',
              })
            )
          },
          { once: true }
        )
      })
    }) as typeof fetch,
    timeout: 10,
  })

  try {
    const request = timeoutClient.get('/slow')
    await vi.advanceTimersByTimeAsync(10)

    await expect(request).rejects.toThrow(TimeoutError)
  } finally {
    vi.useRealTimers()
  }
})

it('keeps the retry chain when releasing the failed body rejects', async () => {
  let callCount = 0

  const rejectingBody = {
    cancel: () => Promise.reject(new Error('release exploded')),
  } as unknown as ReadableStream<Uint8Array<ArrayBuffer>>

  class ResponseWithRejectingBodyCancel extends Response {
    override get body(): ReadableStream<Uint8Array<ArrayBuffer>> | null {
      return rejectingBody
    }
  }

  const retryClient = createHttpClient({
    baseUrl: 'https://api.example.com',
    fetch: (async () => {
      callCount += 1

      if (callCount === 1) {
        return new ResponseWithRejectingBodyCancel('{"error":"server"}', {
          status: 500,
          headers: { 'content-type': 'application/json' },
        })
      }

      return new Response('{"success":true}', {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }) as typeof fetch,
    retry: {
      maxRetries: 1,
      retryDelay: 1,
      retryStatusCodes: [500],
    },
  })

  const response = await retryClient.get('/flaky-release')

  expect(response.data).toEqual({ success: true })
  expect(callCount).toBe(2)
})

it('classifies a timeout during the backoff window as TimeoutError', async () => {
  let callCount = 0
  const retryClient = createHttpClient({
    baseUrl: 'https://api.example.com',
    fetch: (async () => {
      callCount += 1
      return new Response('{"error":"server"}', {
        status: 500,
        headers: { 'content-type': 'application/json' },
      })
    }) as typeof fetch,
    retry: {
      maxRetries: 2,
      retryDelay: 400,
      backoffFactor: 1,
      retryStatusCodes: [500],
    },
    timeout: 150,
  })

  const error = await retryClient
    .get('/backoff-timeout')
    .catch((caught: unknown) => caught)

  expect(error).toBeInstanceOf(TimeoutError)
  expect((error as TimeoutError).timeoutMs).toBe(150)
  expect((error as TimeoutError).method).toBe('GET')
  expect((error as TimeoutError).url).toBe(
    'https://api.example.com/backoff-timeout'
  )
  expect((error as TimeoutError).message).toBe(
    'Request timeout after 150ms\nRequest: GET https://api.example.com/backoff-timeout'
  )
  expect(callCount).toBe(1)
})

it('classifies a backoff-window timeout as TimeoutError with a caller signal present', async () => {
  const controller = new AbortController()
  const retryClient = createHttpClient({
    baseUrl: 'https://api.example.com',
    fetch: (async () =>
      new Response('{"error":"server"}', {
        status: 500,
        headers: { 'content-type': 'application/json' },
      })) as typeof fetch,
    retry: {
      maxRetries: 2,
      retryDelay: 400,
      backoffFactor: 1,
      retryStatusCodes: [500],
    },
    timeout: 150,
  })

  const error = await retryClient
    .get('/backoff-timeout-signaled', { signal: controller.signal })
    .catch((caught: unknown) => caught)

  expect(error).toBeInstanceOf(TimeoutError)
  expect((error as TimeoutError).timeoutMs).toBe(150)
})

it('surfaces a caller-supplied TimeoutError reason unchanged when aborting during the backoff window', async () => {
  const callerError = new TimeoutError('caller deadline')
  const controller = new AbortController()
  let callCount = 0
  const retryClient = createHttpClient({
    baseUrl: 'https://api.example.com',
    fetch: (async () => {
      callCount += 1
      return new Response('{"error":"server"}', {
        status: 500,
        headers: { 'content-type': 'application/json' },
      })
    }) as typeof fetch,
    retry: {
      maxRetries: 2,
      retryDelay: 400,
      backoffFactor: 1,
      retryStatusCodes: [500],
    },
  })

  const pending = retryClient.get('/backoff-branded-abort', {
    signal: controller.signal,
  })

  await new Promise(resolve => setTimeout(resolve, 50))
  controller.abort(callerError)

  const error = await pending.catch((caught: unknown) => caught)

  expect(error).toBe(callerError)
  expect(callCount).toBe(1)
})

it('ends a slow shouldRetry hook at the request deadline', async () => {
  const retryClient = createHttpClient({
    baseUrl: 'https://api.example.com',
    fetch: (async () =>
      new Response('{"error":"server"}', {
        status: 500,
        headers: { 'content-type': 'application/json' },
      })) as typeof fetch,
    retry: {
      maxRetries: 1,
      retryDelay: 1,
      retryStatusCodes: [500],
      shouldRetry: () =>
        new Promise<boolean>(resolve => {
          setTimeout(() => resolve(true), 300)
        }),
    },
    timeout: 100,
  })

  const startedAt = Date.now()
  const error = await expectRequestFailure(retryClient.get('/slow-hook'))
  const elapsed = Date.now() - startedAt

  expect(error).toBeInstanceOf(TimeoutError)
  expect((error as TimeoutError).timeoutMs).toBe(100)
  expect(elapsed).toBeLessThan(200)
})

it('ends an onRetry hook that never settles at the request deadline', async () => {
  const retryClient = createHttpClient({
    baseUrl: 'https://api.example.com',
    fetch: (async () =>
      new Response('{"error":"server"}', {
        status: 500,
        headers: { 'content-type': 'application/json' },
      })) as typeof fetch,
    retry: {
      maxRetries: 1,
      retryDelay: 1,
      retryStatusCodes: [500],
      onRetry: () => new Promise<void>(() => {}),
    },
    timeout: 100,
  })

  const error = await expectRequestFailure(retryClient.get('/hanging-hook'))

  expect(error).toBeInstanceOf(TimeoutError)
  expect((error as TimeoutError).timeoutMs).toBe(100)
})

it('preserves the caller reason when aborting during the backoff window', async () => {
  let callCount = 0
  const controller = new AbortController()
  const retryClient = createHttpClient({
    baseUrl: 'https://api.example.com',
    fetch: (async () => {
      callCount += 1
      return new Response('{"error":"server"}', {
        status: 500,
        headers: { 'content-type': 'application/json' },
      })
    }) as typeof fetch,
    retry: {
      maxRetries: 2,
      retryDelay: 400,
      backoffFactor: 1,
      retryStatusCodes: [500],
    },
  })

  const pending = retryClient.get('/backoff-abort', {
    signal: controller.signal,
  })

  await new Promise(resolve => setTimeout(resolve, 50))
  controller.abort({ code: 'USER_NAVIGATED_AWAY' })

  const error = await pending.catch((caught: unknown) => caught)

  expect(error).toBeInstanceOf(AbortError)
  expect((error as AbortError).reason).toEqual({
    code: 'USER_NAVIGATED_AWAY',
  })
  expect(callCount).toBe(1)
})

describe('pre-parse retry decisions', () => {
  it('does not read the body of a retryable failure before retrying', async () => {
    const readsAtFetch: number[] = []
    let reads = 0
    const countingBody = () => {
      const source = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('{"error":"server"}'))
          controller.close()
        },
      })
      return source.pipeThrough(
        new TransformStream<Uint8Array, Uint8Array>({
          transform(chunk, controller) {
            reads += 1
            controller.enqueue(chunk)
          },
        })
      )
    }

    const retryClient = createHttpClient({
      baseUrl: 'https://api.example.com',
      fetch: (async () => {
        readsAtFetch.push(reads)
        return new Response(countingBody(), {
          status: 500,
          headers: { 'content-type': 'application/json' },
        })
      }) as typeof fetch,
      retry: { maxRetries: 1, retryDelay: 1, retryStatusCodes: [500] },
    })

    const error = await retryClient
      .get('/pre-parse-skip')
      .catch((cause: unknown) => cause)

    expect(error).toBeInstanceOf(HttpError)
    expect((error as HttpError).data).toEqual({ error: 'server' })
    expect(readsAtFetch).toEqual([0, 0])
    expect(reads).toBe(1)
  })

  it('honors Retry-After on the fast path without reading the body', async () => {
    let reads = 0
    const countingBody = () => {
      const source = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('{"error":"server"}'))
          controller.close()
        },
      })
      return source.pipeThrough(
        new TransformStream<Uint8Array, Uint8Array>({
          transform(chunk, controller) {
            reads += 1
            controller.enqueue(chunk)
          },
        })
      )
    }

    let callCount = 0
    const retryClient = createHttpClient({
      baseUrl: 'https://api.example.com',
      fetch: (async () => {
        callCount += 1
        if (callCount === 1) {
          return new Response(countingBody(), {
            status: 500,
            headers: {
              'content-type': 'application/json',
              'retry-after': '0',
            },
          })
        }
        return new Response('{"ok":true}', {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }) as typeof fetch,
      retry: {
        maxRetries: 1,
        retryDelay: 5_000,
        backoffFactor: 1,
        retryStatusCodes: [500],
      },
    })

    const startedAt = Date.now()
    const response = await retryClient.get('/retry-after-fast-path')
    const elapsed = Date.now() - startedAt

    expect(response.status).toBe(200)
    expect(callCount).toBe(2)
    expect(reads).toBe(0)
    expect(elapsed).toBeLessThan(1_000)
  })

  it('parses the failure body when a custom shouldRetry can inspect it', async () => {
    const seenData: unknown[] = []
    const retryClient = createHttpClient({
      baseUrl: 'https://api.example.com',
      fetch: (async () =>
        new Response('{"error":"server"}', {
          status: 500,
          headers: { 'content-type': 'application/json' },
        })) as typeof fetch,
      retry: {
        maxRetries: 1,
        retryDelay: 1,
        retryStatusCodes: [500],
        shouldRetry: (retryError: Error) => {
          seenData.push((retryError as HttpError).data)
          return true
        },
      },
    })

    const error = await retryClient
      .get('/custom-should-retry')
      .catch((cause: unknown) => cause)

    expect(error).toBeInstanceOf(HttpError)
    expect(seenData).toEqual([{ error: 'server' }])
  })

  it('parses the failure body when an onRetry observer is set', async () => {
    const seenData: unknown[] = []
    const retryClient = createHttpClient({
      baseUrl: 'https://api.example.com',
      fetch: (async () =>
        new Response('{"error":"server"}', {
          status: 500,
          headers: { 'content-type': 'application/json' },
        })) as typeof fetch,
      retry: {
        maxRetries: 1,
        retryDelay: 1,
        retryStatusCodes: [500],
        onRetry: event => {
          seenData.push((event.error as HttpError).data)
        },
      },
    })

    const error = await retryClient
      .get('/on-retry-parsed')
      .catch((cause: unknown) => cause)

    expect(error).toBeInstanceOf(HttpError)
    expect(seenData).toEqual([{ error: 'server' }])
  })

  it('parses the failure body when response middleware is set', async () => {
    const seenByMiddleware: Array<Record<string, unknown>> = []
    let callCount = 0
    const retryClient = createHttpClient({
      baseUrl: 'https://api.example.com',
      fetch: (async () => {
        callCount += 1
        return callCount === 1
          ? new Response('{"error":"server"}', {
              status: 500,
              headers: { 'content-type': 'application/json' },
            })
          : new Response('{"ok":true}', {
              status: 200,
              headers: { 'content-type': 'application/json' },
            })
      }) as typeof fetch,
      onResponseMiddleware: seen => {
        seenByMiddleware.push({
          data: seen.data,
          status: seen.status,
        })
        return seen
      },
      retry: { maxRetries: 1, retryDelay: 1, retryStatusCodes: [500] },
    })

    const response = await retryClient.get('/middleware-parsed')

    expect(response.status).toBe(200)
    expect(seenByMiddleware).toEqual([
      { data: { error: 'server' }, status: 500 },
      { data: { ok: true }, status: 200 },
    ])
  })
})

afterEach(() => {
  vi.useRealTimers()
})

it('stops retrying when a Retry-After HTTP date exceeds the max retry delay', async () => {
  let callCount = 0
  const retryClient = createHttpClient({
    baseUrl: 'https://api.example.com',
    fetch: (async () => {
      callCount += 1

      if (callCount === 1) {
        return new Response('{"error":"server"}', {
          status: 500,
          headers: {
            'content-type': 'application/json',
            'retry-after': new Date(Date.now() + 3_600_000).toUTCString(),
          },
        })
      }

      return new Response('{"success":true}', {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }) as typeof fetch,
    retry: {
      maxRetries: 3,
      maxRetryDelay: 5_000,
      retryDelay: 10,
      retryStatusCodes: [500],
    },
  })

  const error = await retryClient
    .get('/retry-after-http-date-exceeds-max-delay')
    .then(
      () => undefined,
      (caught: unknown) => caught
    )

  expect(error).toBeInstanceOf(HttpError)
  expect((error as HttpError).status).toBe(500)
  expect(callCount).toBe(1)
})

it('retries immediately when a Retry-After HTTP date is in the past', async () => {
  let callCount = 0
  const retryClient = createHttpClient({
    baseUrl: 'https://api.example.com',
    fetch: (async () => {
      callCount += 1

      if (callCount === 1) {
        return new Response('{"error":"server"}', {
          status: 500,
          headers: {
            'content-type': 'application/json',
            'retry-after': new Date(Date.now() - 1_000).toUTCString(),
          },
        })
      }

      return new Response('{"success":true}', {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }) as typeof fetch,
    retry: {
      maxRetries: 1,
      retryDelay: 5_000,
      backoffFactor: 1,
      retryStatusCodes: [500],
    },
  })

  const startedAt = Date.now()
  const response = await retryClient.get('/retry-after-http-date-past')
  const elapsed = Date.now() - startedAt

  expect(response.status).toBe(200)
  expect(callCount).toBe(2)
  expect(elapsed).toBeLessThan(1_000)
})

it('applies equal jitter with the spied random value', async () => {
  const seenDelays: number[] = []
  const randomSpy = vi.spyOn(Math, 'random').mockReturnValue(0.5)

  try {
    const retryClient = createHttpClient({
      baseUrl: 'https://api.example.com',
      fetch: (async () =>
        new Response('{"error":"server"}', {
          status: 500,
          headers: { 'content-type': 'application/json' },
        })) as typeof fetch,
      retry: {
        maxRetries: 1,
        retryDelay: 300,
        backoffFactor: 1,
        retryStatusCodes: [500],
        jitter: 'equal',
        onRetry: event => {
          seenDelays.push(event.delay)
        },
      },
    })

    const error = await expectRequestFailure<HttpError>(
      retryClient.get('/equal-jitter')
    )

    expect(error).toBeInstanceOf(HttpError)
    expect(seenDelays).toEqual([225])
  } finally {
    randomSpy.mockRestore()
  }
})

it('applies a custom jitter function to the backoff delay', async () => {
  const seenDelays: number[] = []
  const retryClient = createHttpClient({
    baseUrl: 'https://api.example.com',
    fetch: (async () =>
      new Response('{"error":"server"}', {
        status: 500,
        headers: { 'content-type': 'application/json' },
      })) as typeof fetch,
    retry: {
      maxRetries: 1,
      retryDelay: 300,
      backoffFactor: 1,
      retryStatusCodes: [500],
      jitter: delay => delay + 100,
      onRetry: event => {
        seenDelays.push(event.delay)
      },
    },
  })

  const error = await expectRequestFailure<HttpError>(
    retryClient.get('/custom-jitter')
  )

  expect(error).toBeInstanceOf(HttpError)
  expect(seenDelays).toEqual([400])
})
