import { SerializationError } from '../../errors'
import { createErrorMessage } from '../../errors/handling'
import type { FetchOptions, RequestParamsType } from '../../types'

export function mergeFetchOptions(
  fetchOptions: FetchOptions | undefined,
  aliases: Pick<RequestInit, 'cache' | 'credentials' | 'mode' | 'redirect'>
): FetchOptions {
  const merged: FetchOptions = sanitizeFetchOptions(fetchOptions)

  if (aliases.cache !== undefined) {
    merged.cache = aliases.cache
  }

  if (aliases.credentials !== undefined) {
    merged.credentials = aliases.credentials
  }

  if (aliases.mode !== undefined) {
    merged.mode = aliases.mode
  }

  if (aliases.redirect !== undefined) {
    merged.redirect = aliases.redirect
  }

  return merged
}

export function sanitizeFetchOptions(
  fetchOptions: FetchOptions | undefined
): FetchOptions {
  const safeOptions: FetchOptions = { ...(fetchOptions ?? {}) }
  const optionsRecord = safeOptions as Record<string, unknown>

  delete optionsRecord.body
  delete optionsRecord.headers
  delete optionsRecord.method
  delete optionsRecord.signal

  return safeOptions
}

type SerializationContext = { method?: string; url?: string }

function withStage(stage: 'query' | 'body', context?: SerializationContext) {
  return { ...context, stage }
}

export function serializeQueryParams(
  params: RequestParamsType,
  context?: SerializationContext
): string {
  const searchParams = new URLSearchParams()
  const stagedContext = withStage('query', context)

  for (const [key, value] of Object.entries(params)) {
    if (Array.isArray(value)) {
      for (const item of value) {
        if (item !== undefined && item !== null) {
          assertFiniteQueryValue(key, item, stagedContext)
          searchParams.append(key, serializeQueryValue(item))
        }
      }
    } else if (value !== undefined && value !== null) {
      assertFiniteQueryValue(key, value, stagedContext)
      searchParams.append(
        key,
        serializeQueryValue(value as string | number | boolean | Date)
      )
    }
  }

  return searchParams.toString()
}

export function serializeRequestBody(
  body: unknown,
  context?: SerializationContext
): {
  body: BodyInit
  contentType?: string
} {
  const stagedContext = withStage('body', context)

  if (ArrayBuffer.isView(body)) {
    const bytes = new Uint8Array(body.buffer, body.byteOffset, body.byteLength)
    return { body: new Uint8Array(bytes).buffer }
  }

  const bodyTag = Object.prototype.toString.call(body)

  if (bodyTag === '[object SharedArrayBuffer]') {
    throw new SerializationError(
      'SharedArrayBuffer is not serializable as a request body',
      undefined,
      stagedContext
    )
  }

  if (typeof body === 'string') {
    return { body }
  }

  if (
    bodyTag === '[object FormData]' ||
    bodyTag === '[object URLSearchParams]' ||
    bodyTag === '[object ArrayBuffer]' ||
    bodyTag === '[object Blob]' ||
    bodyTag === '[object File]' ||
    bodyTag === '[object ReadableStream]'
  ) {
    return { body: body as BodyInit }
  }

  if (isObjectLike(body)) {
    try {
      return {
        body: JSON.stringify(body),
        contentType: 'application/json',
      }
    } catch (error) {
      throw new SerializationError(
        createErrorMessage('Failed to serialize request body', error),
        error instanceof Error ? error : undefined,
        stagedContext
      )
    }
  }

  if (body === null || body === undefined) {
    return { body: '' }
  }

  throw new SerializationError(
    `Request body of type ${bodyTag} is not serializable`,
    undefined,
    stagedContext
  )
}

export function isReplayableBody(body: BodyInit | null | undefined): boolean {
  return !(body instanceof ReadableStream)
}

function assertFiniteQueryValue(
  key: string,
  value: unknown,
  context?: SerializationContext
): void {
  if (typeof value === 'number' && !Number.isFinite(value)) {
    throw new SerializationError(
      `Query parameter "${key}" must be a finite number`,
      undefined,
      context
    )
  }
}

function serializeQueryValue(value: string | number | boolean | Date): string {
  return value instanceof Date ? value.toISOString() : String(value)
}

function isObjectLike(
  value: unknown
): value is Record<string, unknown> | unknown[] | { toJSON(): unknown } {
  return (
    value !== null &&
    typeof value === 'object' &&
    (Array.isArray(value) ||
      ('toJSON' in value && typeof value.toJSON === 'function') ||
      Object.prototype.toString.call(value) === '[object Object]')
  )
}
