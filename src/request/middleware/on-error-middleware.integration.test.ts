import { expect, it, vi } from 'vitest'

import { createHttpClient } from '../../client'
import {
  HttpError,
  NetworkError,
  PathParameterError,
  TimeoutError,
} from '../../errors'
import type { HttpClientConfig } from '../../core'
import { expectRequestFailure, neverSettlingFetch } from '../../testing/stubs'

const jsonHeaders = { 'content-type': 'application/json' }

type ErrorContext = { url: string; method: string }
type ErrorObserver = (error: Error, context: ErrorContext) => void

const internalErrorFetch = () =>
  (async () =>
    new Response('{"error":"server"}', {
      status: 500,
      headers: jsonHeaders,
    })) as typeof fetch

it('observes HttpError failures with the request context', async () => {
  const observed: Array<{ error: Error; context: ErrorContext }> = []

  const client = createHttpClient({
    baseUrl: 'https://api.example.com',
    fetch: internalErrorFetch(),
    onErrorMiddleware: ((error, context) => {
      observed.push({ error, context })
    }) as ErrorObserver,
  } as unknown as HttpClientConfig)

  const callerError = await expectRequestFailure(client.get('/users'))

  expect(observed).toHaveLength(1)
  expect(observed[0]?.error).toBeInstanceOf(HttpError)
  expect((observed[0]?.error as HttpError).status).toBe(500)
  expect(observed[0]?.context.url).toContain('/users')
  expect(observed[0]?.context.method).toBe('GET')
  expect(callerError).toBeInstanceOf(HttpError)
  expect((callerError as HttpError).status).toBe(500)
})

it('observes TimeoutError failures', async () => {
  const observed: Error[] = []

  const client = createHttpClient({
    baseUrl: 'https://api.example.com',
    fetch: neverSettlingFetch,
    timeout: 50,
    onErrorMiddleware: (error => {
      observed.push(error)
    }) as ErrorObserver,
  } as unknown as HttpClientConfig)

  const callerError = await expectRequestFailure(client.get('/users'))

  expect(observed).toHaveLength(1)
  expect(observed[0]).toBeInstanceOf(TimeoutError)
  expect(callerError).toBeInstanceOf(TimeoutError)
})

it('observes NetworkError failures', async () => {
  const observed: Error[] = []

  const client = createHttpClient({
    baseUrl: 'https://api.example.com',
    fetch: (async () => {
      throw new TypeError('network down')
    }) as typeof fetch,
    onErrorMiddleware: (error => {
      observed.push(error)
    }) as ErrorObserver,
  } as unknown as HttpClientConfig)

  const callerError = await expectRequestFailure(client.get('/users'))

  expect(observed).toHaveLength(1)
  expect(observed[0]).toBeInstanceOf(NetworkError)
  expect(callerError).toBeInstanceOf(NetworkError)
})

it('contains a throwing onErrorMiddleware observer and keeps the original error', async () => {
  const secondObserver = vi.fn()

  const client = createHttpClient({
    baseUrl: 'https://api.example.com',
    fetch: internalErrorFetch(),
    onErrorMiddleware: [
      () => {
        throw new Error('observer bug')
      },
      secondObserver,
    ],
  } as unknown as HttpClientConfig)

  const error = await expectRequestFailure(client.get('/users'))

  expect(secondObserver).toHaveBeenCalledTimes(1)
  expect(error).toBeInstanceOf(HttpError)
  expect((error as Error).message).not.toContain('observer bug')
})

it('observes pre-send failures from missing path parameters', async () => {
  const fetchMock = vi.fn()
  const observed: Error[] = []

  const client = createHttpClient({
    baseUrl: 'https://api.example.com',
    fetch: fetchMock as unknown as typeof fetch,
    onErrorMiddleware: (error => {
      observed.push(error)
    }) as ErrorObserver,
  } as unknown as HttpClientConfig)

  const pathWithRequiredParam: string = '/users/:id'
  const error = await expectRequestFailure(client.get(pathWithRequiredParam))

  expect(observed).toHaveLength(1)
  expect(observed[0]).toBeInstanceOf(PathParameterError)
  expect(fetchMock).not.toHaveBeenCalled()
  expect(error).toBeInstanceOf(PathParameterError)
})

it('runs onErrorMiddleware arrays in order', async () => {
  const order: string[] = []

  const client = createHttpClient({
    baseUrl: 'https://api.example.com',
    fetch: internalErrorFetch(),
    onErrorMiddleware: [
      () => {
        order.push('first')
      },
      () => {
        order.push('second')
      },
    ],
  } as unknown as HttpClientConfig)

  await expectRequestFailure(client.get('/users'))

  expect(order).toEqual(['first', 'second'])
})
