import { expect, it } from 'vitest'

import { SerializationError, type SerializationStage } from './errors'
import { processResponse } from './response'
import type { ResponseType } from './types'

const call = (response: Response) =>
  processResponse(response, {
    method: 'GET',
    url: 'https://api.example.com/data',
  })

it('preserves repeated set-cookie headers on the raw headers field', async () => {
  const response = new Response(null, {
    status: 200,
    headers: [
      ['set-cookie', 'a=1'],
      ['set-cookie', 'b=2'],
    ],
  })

  const result = await call(response)
  const rawHeaders = (
    result as ResponseType<unknown> & {
      rawHeaders?: Headers
    }
  ).rawHeaders

  expect(rawHeaders).toBeInstanceOf(Headers)
  expect(rawHeaders?.getSetCookie()).toEqual(['a=1', 'b=2'])

  expect(typeof result.headers).toBe('object')
  expect(result.headers).not.toBeInstanceOf(Headers)
})

it('returns binary data for responses with an unknown content type', async () => {
  const bytes = new Uint8Array([0x1f, 0x8b, 0xff, 0x00])
  const response = new Response(bytes, {
    status: 200,
    headers: { 'content-type': 'application/zip' },
  })

  const result = await call(response)

  expect(result.data).toBeInstanceOf(ArrayBuffer)
  expect([...new Uint8Array(result.data as ArrayBuffer)]).toEqual([
    0x1f, 0x8b, 0xff, 0x00,
  ])
})

it('recovers JSON from responses without a content type', async () => {
  // Bytes, not a string: a string Response body would auto-set
  // 'content-type: text/plain' and take the text lane.
  const body = new TextEncoder().encode('{"ok":true}')
  const response = new Response(body, { status: 200 })

  const result = await call(response)

  expect(result.data).toEqual({ ok: true })
})

it('returns undefined data for an empty JSON response', async () => {
  const response = new Response('', {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })

  const result = await call(response)

  expect(result.data).toBeUndefined()
})

it('attaches request context to response serialization errors', async () => {
  const response = new Response('not-json', {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })

  const error = await call(response).catch((cause: unknown) => cause)

  expect(error).toBeInstanceOf(SerializationError)
  const serialized = error as SerializationError & {
    status?: number
    method?: string
    url?: string
    stage?: SerializationStage
  }
  expect(serialized.status).toBe(200)
  expect(serialized.method).toBe('GET')
  expect(serialized.url).toBe('https://api.example.com/data')
  expect(serialized.stage).toBe('response')
})

it('detects binary and form content types without an explicit responseType', async () => {
  const cases: Array<{
    contentType: string
    body: BodyInit
    assert: (data: unknown) => void
  }> = [
    {
      contentType: 'application/pdf',
      body: '%PDF-1.4',
      assert: data => expect(data).toBeInstanceOf(ArrayBuffer),
    },
    {
      contentType: 'image/png',
      body: new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
      assert: data => expect(data).toBeInstanceOf(ArrayBuffer),
    },
    {
      contentType: 'video/mp4',
      body: new Uint8Array([0x00, 0x00, 0x00, 0x18]),
      assert: data => expect(data).toBeInstanceOf(ArrayBuffer),
    },
    {
      contentType: 'audio/ogg',
      body: new Uint8Array([0x4f, 0x67, 0x67, 0x53]),
      assert: data => expect(data).toBeInstanceOf(ArrayBuffer),
    },
    {
      contentType: 'application/x-www-form-urlencoded',
      body: 'a=1&b=2',
      assert: data => {
        expect(data).toBeInstanceOf(FormData)
        expect((data as FormData).get('a')).toBe('1')
        expect((data as FormData).get('b')).toBe('2')
      },
    },
  ]

  for (const { contentType, body, assert } of cases) {
    const result = await call(
      new Response(body, {
        status: 200,
        headers: { 'content-type': contentType },
      })
    )

    assert(result.data)
  }
})
