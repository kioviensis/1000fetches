import { expect, it, vi } from 'vitest'

import { createHttpClient } from '../client'
import { AbortError, HttpError, TimeoutError } from '../errors'
import {
  abortSettledFetch,
  expectRequestFailure,
  neverSettlingFetch,
  signalWithThrowingReasonGetter,
} from '../testing/stubs'

const encoder = new TextEncoder()

const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

const jsonHeaders = { 'content-type': 'application/json' }

it('does not fabricate client deadline metadata when the caller pre-aborts with a TimeoutError reason', async () => {
  const callerError = new TimeoutError('caller-side deadline', undefined, {
    method: 'GET',
    timeoutMs: 42,
    url: 'https://caller.example/own-clock',
  })
  const controller = new AbortController()
  controller.abort(callerError)

  const client = createHttpClient({
    baseUrl: 'https://api.example.com',
    fetch: (async () =>
      new Response('{"ok":true}', {
        status: 200,
        headers: jsonHeaders,
      })) as typeof fetch,
    timeout: 10_000,
  })

  const error = await expectRequestFailure(
    client.get('/users', { signal: controller.signal })
  )

  expect(error).toBeInstanceOf(AbortError)
  expect((error as AbortError).reason).toBe(callerError)
})

it('does not fabricate client deadline metadata when the caller aborts with a TimeoutError reason during response middleware', async () => {
  const callerError = new TimeoutError('caller-side deadline', undefined, {
    method: 'GET',
    timeoutMs: 42,
    url: 'https://caller.example/own-clock',
  })
  const controller = new AbortController()

  const client = createHttpClient({
    baseUrl: 'https://api.example.com',
    fetch: (async () =>
      new Response('{"ok":true}', {
        status: 200,
        headers: jsonHeaders,
      })) as typeof fetch,
    timeout: 10_000,
    onResponseMiddleware: async response => {
      await delay(500)
      return response
    },
  })

  setTimeout(() => controller.abort(callerError), 10)

  const error = await expectRequestFailure(
    client.get('/users', { signal: controller.signal })
  )

  expect(error).toBeInstanceOf(AbortError)
  expect((error as AbortError).reason).toBe(callerError)
})

const hangingJsonBody = () =>
  new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode('{"ok":true}'))
    },
  })

it('rejects with TimeoutError when a fetch that ignores init.signal never settles', async () => {
  const client = createHttpClient({
    baseUrl: 'https://api.example.com',
    fetch: neverSettlingFetch,
    timeout: 100,
  })

  const error = await expectRequestFailure(client.get('/users'))

  expect(error).toBeInstanceOf(TimeoutError)
})

it('rejects with the caller reason object when the caller aborts during a slow body read', async () => {
  const client = createHttpClient({
    baseUrl: 'https://api.example.com',
    fetch: (async () =>
      new Response(hangingJsonBody(), {
        status: 200,
        headers: jsonHeaders,
      })) as typeof fetch,
    timeout: 1_000,
  })
  const controller = new AbortController()
  const reason = { code: 'USER_NAVIGATED_AWAY' }

  const pending = client.get('/users', { signal: controller.signal })
  await delay(30)
  controller.abort(reason)

  const error = await expectRequestFailure(pending)
  expect(error).toBeInstanceOf(AbortError)
  expect((error as AbortError).reason).toBe(reason)
})

it('cancels the late response body when the fetch settles after the caller aborted', async () => {
  const body = hangingJsonBody()
  const cancelSpy = vi.spyOn(body, 'cancel')
  const client = createHttpClient({
    baseUrl: 'https://api.example.com',
    fetch: (async () => {
      await delay(150)
      return new Response(body, { status: 200, headers: jsonHeaders })
    }) as typeof fetch,
    timeout: 1_000,
  })
  const controller = new AbortController()

  try {
    const pending = client.get('/users', { signal: controller.signal })
    await delay(10)
    controller.abort({ code: 'LEFT_THE_PAGE' })

    const error = await expectRequestFailure(pending)
    expect(error).toBeInstanceOf(AbortError)
    expect((error as AbortError).reason).toEqual({
      code: 'LEFT_THE_PAGE',
    })

    await vi.waitFor(() => expect(cancelSpy).toHaveBeenCalled())
  } finally {
    cancelSpy.mockRestore()
  }
})

it('keeps the caller custom object as the AbortError reason when the caller aborts mid-flight', async () => {
  const client = createHttpClient({
    baseUrl: 'https://api.example.com',
    fetch: abortSettledFetch(),
    timeout: 1_000,
  })
  const controller = new AbortController()
  const reason = { code: 'USER_NAVIGATED_AWAY' }

  const pending = client.get('/users', { signal: controller.signal })
  await delay(20)
  controller.abort(reason)

  const error = await expectRequestFailure(pending)
  expect(error).toBeInstanceOf(AbortError)
  expect((error as AbortError).reason).toBe(reason)
})

it('keeps the caller Error message when the caller aborts mid-flight', async () => {
  const client = createHttpClient({
    baseUrl: 'https://api.example.com',
    fetch: abortSettledFetch(),
    timeout: 1_000,
  })
  const controller = new AbortController()

  const pending = client.get('/users', { signal: controller.signal })
  await delay(20)
  controller.abort(new Error('user navigated away'))

  const error = await expectRequestFailure(pending)
  expect(error).toBeInstanceOf(AbortError)
  expect((error as Error).message).toContain('user navigated away')
})

it('classifies a timeout as TimeoutError when the fetch rejects with a TypeError on abort', async () => {
  const client = createHttpClient({
    baseUrl: 'https://api.example.com',
    fetch: abortSettledFetch(() => new TypeError('aborted-ish')),
    timeout: 50,
  })

  const error = await expectRequestFailure(client.get('/users'))

  expect(error).toBeInstanceOf(TimeoutError)
})

it('classifies an aborted body read of a 500 response as HttpError', async () => {
  const client = createHttpClient({
    baseUrl: 'https://api.example.com',
    fetch: (async () =>
      new Response(hangingJsonBody(), {
        status: 500,
        headers: jsonHeaders,
      })) as typeof fetch,
    timeout: 1_000,
  })
  const controller = new AbortController()

  const pending = client.get('/users', { signal: controller.signal })
  await delay(30)
  controller.abort({ code: 'LEFT_THE_PAGE' })

  const error = await expectRequestFailure(pending)
  expect(error).toBeInstanceOf(HttpError)
})

it('keeps the custom reason of a pre-aborted signal', async () => {
  const client = createHttpClient({
    baseUrl: 'https://api.example.com',
    fetch: abortSettledFetch(),
    timeout: 1_000,
  })
  const controller = new AbortController()
  const reason = { code: 'CANCELLED_BEFORE_START' }
  controller.abort(reason)

  const error = await expectRequestFailure(
    client.get('/users', { signal: controller.signal })
  )

  expect(error).toBeInstanceOf(AbortError)
  expect((error as AbortError).reason).toBe(reason)
})

it('still rejects with AbortError when the signal reason getter throws', async () => {
  const client = createHttpClient({
    baseUrl: 'https://api.example.com',
    fetch: abortSettledFetch(),
    timeout: 300,
  })
  const { signal, abort } = signalWithThrowingReasonGetter()

  const pending = client.get('/users', { signal })
  await delay(20)
  abort()

  const error = await expectRequestFailure(pending)
  expect(error).toBeInstanceOf(AbortError)
})

it('contains a failing body cancel when the fetch settles late after the caller aborted', async () => {
  let cancelAttempted = false
  const explodingBody = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode('{"ok":true}'))
    },
    cancel: () => {
      cancelAttempted = true
      throw new Error('cleanup exploded')
    },
  })

  const client = createHttpClient({
    baseUrl: 'https://api.example.com',
    fetch: (async () => {
      await delay(150)
      return new Response(explodingBody, {
        status: 200,
        headers: jsonHeaders,
      })
    }) as typeof fetch,
    timeout: 1_000,
  })
  const controller = new AbortController()

  const pending = client.get('/users', { signal: controller.signal })
  await delay(10)
  controller.abort({ code: 'LEFT_THE_PAGE' })

  const error = await expectRequestFailure(pending)
  expect(error).toBeInstanceOf(AbortError)

  await vi.waitFor(() => expect(cancelAttempted).toBe(true))
})

it('classifies a timeout during a slow 200 body read as TimeoutError', async () => {
  const hangingBody = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode('{"ok":'))
    },
  })

  const client = createHttpClient({
    baseUrl: 'https://api.example.com',
    fetch: (async () => {
      await delay(10)
      return new Response(hangingBody, {
        status: 200,
        headers: jsonHeaders,
      })
    }) as typeof fetch,
    timeout: 80,
  })

  const error = await expectRequestFailure(client.get('/users'))
  expect(error).toBeInstanceOf(TimeoutError)
  expect((error as TimeoutError).timeoutMs).toBe(80)
})

it('classifies a timeout during a slow 500 body read as TimeoutError', async () => {
  const hangingBody = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode('{"error":'))
    },
  })

  const client = createHttpClient({
    baseUrl: 'https://api.example.com',
    fetch: (async () => {
      await delay(10)
      return new Response(hangingBody, {
        status: 500,
        headers: jsonHeaders,
      })
    }) as typeof fetch,
    timeout: 80,
  })

  const error = await expectRequestFailure(client.get('/users'))
  expect(error).toBeInstanceOf(TimeoutError)
  expect((error as TimeoutError).timeoutMs).toBe(80)
})
