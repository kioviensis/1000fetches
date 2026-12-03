import { expect, it, vi } from 'vitest'

import { createHttpClient } from '../../client'
import { HttpError, TimeoutError } from '../../errors'
import type { RequestContext, ResponseType } from '../../types'
import { expectRequestFailure } from '../../testing/stubs'

const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

const jsonHeaders = { 'content-type': 'application/json' }

const okJsonFetch = (body: string) =>
  (async () =>
    new Response(body, {
      status: 200,
      headers: jsonHeaders,
    })) as typeof fetch

it('ends response middleware at the request deadline', async () => {
  const client = createHttpClient({
    baseUrl: 'https://api.example.com',
    fetch: okJsonFetch('{"ok":true}'),
    timeout: 100,
    onResponseMiddleware: async response => {
      await delay(200)
      return {
        ...response,
        data: { ...(response.data as Record<string, unknown>), late: true },
      }
    },
  })

  const error = await expectRequestFailure(client.get('/users'))

  expect(error).toBeInstanceOf(TimeoutError)
  expect((error as TimeoutError).timeoutMs).toBe(100)
})

it('ends response middleware that never settles at the request deadline', async () => {
  const client = createHttpClient({
    baseUrl: 'https://api.example.com',
    fetch: okJsonFetch('{"ok":true}'),
    timeout: 100,
    onResponseMiddleware: () => new Promise<ResponseType<unknown>>(() => {}),
  })

  const error = await expectRequestFailure(client.get('/users'))

  expect(error).toBeInstanceOf(TimeoutError)
  expect((error as TimeoutError).timeoutMs).toBe(100)
})

it('rejects with the transport status when response middleware forges a success status', async () => {
  const client = createHttpClient({
    baseUrl: 'https://api.example.com',
    fetch: (async () =>
      new Response('{"error":"server"}', {
        status: 500,
        headers: jsonHeaders,
      })) as typeof fetch,
    onResponseMiddleware: response => ({
      ...response,
      status: 200,
      statusText: 'OK',
    }),
  })

  const error = await expectRequestFailure(client.get('/users'))

  expect(error).toBeInstanceOf(HttpError)
  expect((error as HttpError).status).toBe(500)
})

it('still lets response middleware replace data on a successful transport status', async () => {
  const client = createHttpClient({
    baseUrl: 'https://api.example.com',
    fetch: okJsonFetch('{"ok":true}'),
    onResponseMiddleware: response => ({
      ...response,
      data: { replaced: true },
    }),
  })

  const response = await client.get('/users')

  expect(response.status).toBe(200)
  expect(response.data).toEqual({ replaced: true })
})

it('runs request middleware arrays in order and mutates the shared context', async () => {
  const order: string[] = []
  const appendOrder = (name: string) => () => {
    order.push(name)
  }
  const fetchMock = vi.fn(okJsonFetch('{"ok":true}'))

  const client = createHttpClient({
    baseUrl: 'https://api.example.com',
    fetch: fetchMock as unknown as typeof fetch,
    onRequestMiddleware: [
      (context: RequestContext) => {
        appendOrder('A')()
        context.headers.set('x-a', 'a')
      },
      (context: RequestContext) => {
        appendOrder('B')()
        context.headers.set('x-b', 'b')
      },
      (context: RequestContext) => {
        appendOrder('C')()
        context.headers.set('x-c', 'c')
      },
    ],
  })

  const response = await client.get('/users')

  expect(order).toEqual(['A', 'B', 'C'])
  expect(response.status).toBe(200)
  const requestHeaders = new Headers(fetchMock.mock.calls[0][1]?.headers)
  expect(requestHeaders.get('x-a')).toBe('a')
  expect(requestHeaders.get('x-b')).toBe('b')
  expect(requestHeaders.get('x-c')).toBe('c')
})

it('copies the response middleware array when the client is created', async () => {
  type ResponseHook = (
    response: ResponseType<unknown>
  ) => ResponseType<unknown> | Promise<ResponseType<unknown>>

  const hookOne: ResponseHook = vi.fn(response => response)
  const hookTwo: ResponseHook = vi.fn(response => response)
  const hookThree: ResponseHook = vi.fn(response => response)
  const hooks: ResponseHook[] = [hookOne, hookTwo]

  const client = createHttpClient({
    baseUrl: 'https://api.example.com',
    fetch: okJsonFetch('{"ok":true}'),
    onResponseMiddleware: hooks,
  })

  hooks.push(hookThree)

  const response = await client.get('/users')

  expect(response.status).toBe(200)
  expect(hookOne).toHaveBeenCalledTimes(1)
  expect(hookTwo).toHaveBeenCalledTimes(1)
  expect(hookThree).not.toHaveBeenCalled()
})
