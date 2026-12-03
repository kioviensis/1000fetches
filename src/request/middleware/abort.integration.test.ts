import { expect, it, vi } from 'vitest'

import { createHttpClient } from '../../client'
import { AbortError, HttpError, MiddlewareError } from '../../errors'
import { expectRequestFailure, neverSettlingFetch } from '../../testing/stubs'
import type { HttpClientConfig } from '../../core'

const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

const jsonHeaders = { 'content-type': 'application/json' }

it('skips request middleware side effects when the caller signal is already aborted', async () => {
  const abortReason = { code: 'ALREADY_GONE' }
  const controller = new AbortController()
  controller.abort(abortReason)
  const middleware = vi.fn()
  const fetchMock = vi.fn()

  const client = createHttpClient({
    baseUrl: 'https://api.example.com',
    fetch: fetchMock as unknown as typeof fetch,
    onRequestMiddleware: middleware,
  })

  const error = await expectRequestFailure(
    client.get('/users', { signal: controller.signal })
  )

  expect(middleware).not.toHaveBeenCalled()
  expect(fetchMock).not.toHaveBeenCalled()
  expect(error).toBeInstanceOf(AbortError)
  expect((error as AbortError).reason).toBe(abortReason)
})

it('rejects promptly with the caller reason when request middleware never settles', async () => {
  const controller = new AbortController()
  const sideEffect = vi.fn()

  const client = createHttpClient({
    baseUrl: 'https://api.example.com',
    fetch: neverSettlingFetch,
    onRequestMiddleware: async () => {
      await new Promise<undefined>(() => undefined)
      sideEffect()
    },
  })

  const abortReason = { code: 'LEFT_THE_PAGE' }
  const pending = client.get('/users', { signal: controller.signal })
  await delay(20)
  controller.abort(abortReason)

  const error = await expectRequestFailure(pending)

  expect(error).toBeInstanceOf(AbortError)
  expect((error as AbortError).reason).toBe(abortReason)
  expect(sideEffect).not.toHaveBeenCalled()
})

it('prefers the caller abort over a request middleware that throws after the abort', async () => {
  const controller = new AbortController()

  const client = createHttpClient({
    baseUrl: 'https://api.example.com',
    fetch: neverSettlingFetch,
    onRequestMiddleware: async () => {
      await delay(20)
      if (controller.signal.aborted) {
        throw new Error('hook blew up')
      }
    },
  })

  const abortReason = { code: 'LEFT_THE_PAGE' }
  const pending = client.get('/users', { signal: controller.signal })
  await delay(10)
  controller.abort(abortReason)

  const error = await expectRequestFailure(pending)

  expect(error).toBeInstanceOf(AbortError)
  expect((error as AbortError).reason).toBe(abortReason)
  expect(error).not.toBeInstanceOf(MiddlewareError)
})

it('stops the remaining error observers when the caller aborts mid-chain', async () => {
  const secondObserver = vi.fn()
  const controller = new AbortController()

  const client = createHttpClient({
    baseUrl: 'https://api.example.com',
    fetch: (async () =>
      new Response('{"error":"server"}', {
        status: 500,
        headers: jsonHeaders,
      })) as typeof fetch,
    onErrorMiddleware: [
      async () => {
        await delay(50)
      },
      secondObserver,
    ],
  } as unknown as HttpClientConfig)

  const abortReason = { code: 'LEFT_THE_PAGE' }
  const pending = client.get('/users', { signal: controller.signal })
  await delay(10)
  controller.abort(abortReason)

  const error = await expectRequestFailure(pending)

  expect(secondObserver).not.toHaveBeenCalled()
  expect(error).toBeInstanceOf(AbortError)
  expect((error as AbortError).reason).toBe(abortReason)
  expect(error).not.toBeInstanceOf(HttpError)
})
