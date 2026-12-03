import { HttpError, SerializationError } from './errors'
import type { HttpMethod, ResponseType } from './types'
import { createErrorMessage } from './errors/handling'
import { isSignalAborted, raceAbortSignal } from './request/abort'

type ParsedResponse<T> = ResponseType<T> & {
  parseError?: SerializationError
}

export async function processResponse<T = unknown>(
  response: Response,
  options: {
    responseType?: 'json' | 'text' | 'blob' | 'arrayBuffer' | 'formData'
    method: HttpMethod
    url: string
    tolerateParseError?: boolean
    signal?: AbortSignal
  }
): Promise<ParsedResponse<T>> {
  const headers = Object.fromEntries(response.headers.entries())
  const rawHeaders = new Headers(response.headers)
  const serializationContext = {
    status: response.status,
    method: options.method,
    url: options.url,
    responseType: undefined as string | undefined,
    stage: 'response' as const,
  }

  let data: unknown
  let parseError: SerializationError | undefined

  if (hasNoResponseBody(response.status, options.method)) {
    return {
      data: undefined as T,
      status: response.status,
      statusText: response.statusText,
      headers,
      rawHeaders,
      method: options.method,
      url: options.url,
      raw: response,
    }
  }

  const responseBody = response.clone()
  const finalType = options.responseType ?? detectResponseType(response)
  serializationContext.responseType = finalType
  let fallbackText: string | undefined
  const fallbackBody =
    options.tolerateParseError === true &&
    (finalType === 'blob' ||
      finalType === 'arrayBuffer' ||
      finalType === 'formData')
      ? response.clone()
      : undefined

  try {
    if (finalType === 'json') {
      fallbackText = await raceAbortSignal(responseBody.text(), options.signal)
      data = fallbackText === '' ? undefined : JSON.parse(fallbackText)
    } else if (finalType === 'text') {
      data = await raceAbortSignal(responseBody.text(), options.signal)
    } else if (finalType === 'blob') {
      data = await raceAbortSignal(responseBody.blob(), options.signal)
    } else if (finalType === 'arrayBuffer') {
      data = await raceAbortSignal(responseBody.arrayBuffer(), options.signal)
    } else if (finalType === 'formData') {
      data = await raceAbortSignal(responseBody.formData(), options.signal)
    } else {
      const bytes = await raceAbortSignal(
        responseBody.arrayBuffer(),
        options.signal
      )
      data = decodeUnknownBytes(bytes)
    }
  } catch (error) {
    parseError = new SerializationError(
      createErrorMessage('Failed to parse response body', error),
      error instanceof Error ? error : undefined,
      serializationContext
    )

    if (isSignalAborted(options.signal)) {
      if (!options.tolerateParseError) {
        throw error
      }

      data = ''
    } else {
      if (!options.tolerateParseError) {
        throw parseError
      }

      if (fallbackText !== undefined) {
        data = fallbackText
      } else if (fallbackBody) {
        try {
          data = await fallbackBody.text()
        } catch {
          data = ''
        }
      } else {
        data = ''
      }
    }
  }

  return {
    data: data as T,
    status: response.status,
    statusText: response.statusText,
    headers,
    rawHeaders,
    method: options.method,
    url: options.url,
    raw: response,
    parseError,
  }
}

function detectResponseType(
  response: Response
): 'json' | 'text' | 'arrayBuffer' | 'formData' | undefined {
  const contentType = response.headers.get('content-type')?.toLowerCase() ?? ''
  const mimeType = contentType.split(';', 1)[0]?.trim() ?? ''

  if (isJsonMimeType(mimeType)) {
    return 'json'
  }

  if (mimeType.startsWith('text/')) {
    return 'text'
  }

  if (
    mimeType === 'application/octet-stream' ||
    mimeType === 'application/pdf' ||
    mimeType.startsWith('image/') ||
    mimeType.startsWith('video/') ||
    mimeType.startsWith('audio/')
  ) {
    return 'arrayBuffer'
  }

  if (
    mimeType === 'multipart/form-data' ||
    mimeType === 'application/x-www-form-urlencoded'
  ) {
    return 'formData'
  }

  return undefined
}

const JSON_RECOVERY_MAX_BYTES = 1_048_576

function decodeUnknownBytes(bytes: ArrayBuffer): unknown {
  if (bytes.byteLength === 0 || bytes.byteLength > JSON_RECOVERY_MAX_BYTES) {
    return bytes
  }

  try {
    return JSON.parse(new TextDecoder().decode(bytes))
  } catch {
    return bytes
  }
}

function hasNoResponseBody(status: number, method: HttpMethod): boolean {
  return (
    method.toUpperCase() === 'HEAD' ||
    status === 204 ||
    status === 205 ||
    status === 304
  )
}

function isJsonMimeType(mimeType: string): boolean {
  return (
    mimeType === 'application/json' ||
    (mimeType.startsWith('application/') && mimeType.endsWith('+json'))
  )
}

export function createHttpError(
  response: ResponseType<unknown>,
  cause?: Error
): HttpError {
  return new HttpError(
    `HTTP ${response.status} ${response.statusText}`,
    response.status,
    response.statusText,
    response.data,
    response.raw,
    response.url,
    response.method,
    cause
  )
}
