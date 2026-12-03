import { MiddlewareError, isMiddlewareError } from '../../errors'
import type { HttpMethod, RequestContext, ResponseType } from '../../types'
import {
  createErrorMessage,
  createStandardizedError,
} from '../../errors/handling'
import {
  createPreAbortedRequestError,
  isAbortErrorByName,
  isSignalAborted,
  raceAbortSignal,
  readSignalReason,
} from '../abort'

export type RequestMiddleware = <TRequestBody = unknown>(
  context: RequestContext<TRequestBody>
) =>
  | RequestContext<TRequestBody>
  | void
  | Promise<RequestContext<TRequestBody> | void>

export type ResponseMiddleware = (
  response: ResponseType<unknown>
) => ResponseType<unknown> | Promise<ResponseType<unknown>>

export async function applyRequestMiddleware<TBody>({
  context,
  onRequestMiddleware,
  signal,
}: {
  context: RequestContext<TBody>
  onRequestMiddleware: RequestMiddleware | RequestMiddleware[]
  signal?: AbortSignal
}): Promise<RequestContext<TBody>> {
  const hooks = Array.isArray(onRequestMiddleware)
    ? onRequestMiddleware
    : [onRequestMiddleware]

  try {
    let currentContext = cloneRequestContext(context)

    for (const hook of hooks) {
      if (isSignalAborted(signal)) {
        throw createPreAbortedRequestError(readSignalReason(signal))
      }

      const middlewareResult = await raceAbortSignal(
        Promise.resolve(hook(currentContext)),
        signal
      )

      if (middlewareResult !== undefined) {
        if (!isRequestContextLike(middlewareResult)) {
          throw new MiddlewareError(
            'Request middleware must return a valid RequestContext object',
            'request',
            context.url,
            context.method
          )
        }

        currentContext = middlewareResult as RequestContext<TBody>
      }
    }

    return currentContext
  } catch (error) {
    if (isSignalAborted(signal)) {
      throw createPreAbortedRequestError(readSignalReason(signal))
    }

    if (isMiddlewareError(error) || isAbortErrorByName(error)) {
      throw error
    }

    throw new MiddlewareError(
      createErrorMessage('Request middleware failed', error),
      'request',
      context.url,
      context.method,
      createStandardizedError(error, 'Request middleware')
    )
  }
}

export async function applyResponseMiddleware<TResponse>({
  onResponseMiddleware,
  response,
  url,
  method,
  signal,
}: {
  onResponseMiddleware?: ResponseMiddleware | ResponseMiddleware[]
  response: ResponseType<TResponse>
  url: string
  method: HttpMethod
  signal?: AbortSignal
}): Promise<ResponseType<TResponse>> {
  if (!onResponseMiddleware) {
    return response
  }

  const hooks = Array.isArray(onResponseMiddleware)
    ? onResponseMiddleware
    : [onResponseMiddleware]

  try {
    let currentResponse: ResponseType<unknown> = response

    for (const hook of hooks) {
      if (isSignalAborted(signal)) {
        throw createPreAbortedRequestError(readSignalReason(signal))
      }

      const middlewareResult = await raceAbortSignal(
        Promise.resolve(hook(currentResponse)),
        signal
      )

      if (!isResponseTypeLike(middlewareResult)) {
        throw new MiddlewareError(
          'Response middleware must return a valid ResponseType object',
          'response',
          url,
          method
        )
      }

      currentResponse = middlewareResult
    }

    return currentResponse as ResponseType<TResponse>
  } catch (error) {
    if (isSignalAborted(signal)) {
      throw createPreAbortedRequestError(readSignalReason(signal))
    }

    if (isMiddlewareError(error) || isAbortErrorByName(error)) {
      throw error
    }

    throw new MiddlewareError(
      createErrorMessage('Response middleware failed', error),
      'response',
      url,
      method,
      createStandardizedError(error, 'Response middleware')
    )
  }
}

function cloneRequestContext<TBody>(
  context: RequestContext<TBody>
): RequestContext<TBody> {
  return {
    ...context,
    params: context.params ? { ...context.params } : undefined,
    headers: new Headers(context.headers),
    fetchOptions: { ...context.fetchOptions },
  }
}

function isRequestContextLike(
  value: unknown
): value is RequestContext<unknown> {
  return (
    value !== null &&
    typeof value === 'object' &&
    'url' in value &&
    typeof value.url === 'string' &&
    'method' in value &&
    typeof value.method === 'string' &&
    'headers' in value &&
    value.headers instanceof Headers &&
    'fetchOptions' in value &&
    typeof value.fetchOptions === 'object' &&
    value.fetchOptions !== null
  )
}

function isResponseTypeLike(value: unknown): value is ResponseType<unknown> {
  return (
    value !== null &&
    typeof value === 'object' &&
    'data' in value &&
    'status' in value &&
    typeof value.status === 'number' &&
    'statusText' in value &&
    typeof value.statusText === 'string' &&
    'headers' in value &&
    typeof value.headers === 'object' &&
    value.headers !== null &&
    'method' in value &&
    typeof value.method === 'string' &&
    'url' in value &&
    typeof value.url === 'string' &&
    'raw' in value &&
    value.raw instanceof Response
  )
}
