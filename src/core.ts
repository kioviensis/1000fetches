import type { SchemaValidator } from './schema'
import type {
  CustomFetch,
  ErrorContext,
  ErrorMiddleware,
  HttpHeaders,
  HttpRequestOptions,
  RequestContext,
  RequestDefaults,
  RequestDefaultsContext,
  RequestParamsType,
  ResponseType,
  RetryOptions,
  SerializeBody,
  SerializeParams,
} from './types'
import {
  type AssertSupportedPath,
  generatePath,
  type PathParams,
} from './utils/path'
import { isSuccessfulStatus, successStatusValidator } from './status'
import {
  appendRequestQueryParams,
  createRequestInit,
  resolveRequestOptions,
} from './request/options'
import {
  assertRequestUrlSupported,
  constructUrl,
  isAbsoluteUrl,
} from './request/url'
import { InvalidBaseUrlError } from './errors'
import {
  applyRequestMiddleware,
  type RequestMiddleware,
  type ResponseMiddleware,
} from './request/middleware'
import { executeHttpRequestWithRetry } from './request/request'
import {
  createPreAbortedRequestError,
  isSignalAborted,
  readSignalReason,
} from './request/abort'
import { resolveRequestDefaults } from './request/defaults'

export type {
  HttpRequestOptions,
  RequestDefaults,
  RequestDefaultsContext,
} from './types'

type InternalHttpRequestOptions<
  TBody = unknown,
  TParams extends RequestParamsType = RequestParamsType,
> = HttpRequestOptions<TBody, TParams> & {
  [successStatusValidator]?: (status: number) => boolean
}

export interface HttpClientConfig<TSerializedBody = unknown> {
  /** Base URL for all requests */
  baseUrl?: string
  /** Default headers */
  headers?: HttpHeaders
  /** Default timeout */
  timeout?: number
  /** Schema validator */
  schemaValidator?: SchemaValidator
  /** Default retry configuration */
  retry?: RetryOptions | boolean
  /** Custom fetch implementation */
  fetch?: CustomFetch
  /** Custom body serializer */
  serializeBody?: SerializeBody<TSerializedBody>
  /** Custom params serializer */
  serializeParams?: SerializeParams
  /** Per-request defaults resolved before request options and middleware */
  defaults?: <
    TBody extends TSerializedBody = TSerializedBody,
    TParams extends RequestParamsType = RequestParamsType,
    Path extends string = string,
  >(
    context: RequestDefaultsContext<TBody, TParams, Path>
  ) => RequestDefaults | void | Promise<RequestDefaults | void>
  /** Request middleware - can modify request before sending */
  onRequestMiddleware?: RequestMiddleware | RequestMiddleware[]
  /** Response middleware - can modify response after receiving */
  onResponseMiddleware?: ResponseMiddleware | ResponseMiddleware[]
  /** Error observers - run on any request failure, cannot change the error */
  onErrorMiddleware?: ErrorMiddleware | ErrorMiddleware[]
}

/**
 * Creates an HTTP request handler with the given configuration.
 * This is the core function that handles all HTTP requests with retry logic,
 * middleware, serialization, defaults, and timeouts.
 */
export function createHttpRequest<TSerializedBody = unknown>(
  config: HttpClientConfig<TSerializedBody> = {}
) {
  const {
    baseUrl = '',
    headers: callerHeaders,
    timeout: defaultTimeout = 30_000,
    fetch: customFetch,
    serializeBody: customSerializeBody,
    serializeParams: customSerializeParams,
    defaults,
    onRequestMiddleware,
    onResponseMiddleware,
    onErrorMiddleware,
  } = config
  const defaultHeaders: HttpHeaders = callerHeaders ? { ...callerHeaders } : {}
  const usesNativeFetch = customFetch === undefined

  const asArray = <T>(value: T | T[]): T[] =>
    Array.isArray(value) ? value : [value]
  const requestHooks = onRequestMiddleware
    ? [...asArray(onRequestMiddleware)]
    : undefined
  const responseHooks = onResponseMiddleware
    ? [...asArray(onResponseMiddleware)]
    : undefined
  const errorHooks = onErrorMiddleware
    ? [...asArray(onErrorMiddleware)]
    : undefined

  return async function fetcher<
    Path extends string = string,
    TResponse = unknown,
    TBody extends TSerializedBody = TSerializedBody,
    TParams extends RequestParamsType = RequestParamsType,
  >(
    url: Path,
    options: HttpRequestOptions<TBody, TParams> = {}
  ): Promise<ResponseType<TResponse>> {
    const method = options.method ?? 'GET'
    const errorContext: ErrorContext = {
      url,
      method,
      signal: options.signal,
    }

    try {
      if (isSignalAborted(options.signal)) {
        throw createPreAbortedRequestError(readSignalReason(options.signal))
      }

      const pathParams = options.pathParams
      const customSuccessStatusValidator = (
        options as InternalHttpRequestOptions<TBody, TParams>
      )[successStatusValidator]

      const resolvedPath =
        pathParams === undefined
          ? generatePath(url as AssertSupportedPath<Path>)
          : generatePath(
              url as AssertSupportedPath<Path>,
              pathParams as PathParams<Path>
            )
      errorContext.url = resolvedPath

      const dynamicDefaults = defaults
        ? await resolveRequestDefaults({
            path: url,
            resolvedPath,
            method,
            options,
            baseUrl,
            defaultHeaders,
            defaultTimeout,
            defaults,
            retry: config.retry,
          })
        : undefined

      errorContext.url = resolvedPath

      const resolvedOptions = resolveRequestOptions({
        defaultHeaders,
        defaultTimeout,
        defaults: dynamicDefaults,
        options,
      })
      const baseRequestContext: RequestContext<TBody> = {
        url: resolvedPath,
        method,
        params: resolvedOptions.params,
        headers: resolvedOptions.headers,
        body: options.body,
        signal: options.signal,
        fetchOptions: resolvedOptions.fetchOptions,
      }
      const requestContext = requestHooks
        ? await applyRequestMiddleware({
            context: baseRequestContext,
            onRequestMiddleware: requestHooks,
            signal: options.signal,
          })
        : baseRequestContext

      if (
        requestHooks &&
        requestContext.url !== resolvedPath &&
        !requestContext.url.startsWith('/') &&
        !isAbsoluteUrl(requestContext.url)
      ) {
        throw new InvalidBaseUrlError(
          `Request middleware must return an absolute URL or a path starting with "/". Received: "${requestContext.url}"`,
          requestContext.url
        )
      }

      requestContext.url = baseUrl
        ? constructUrl(baseUrl, requestContext.url)
        : requestContext.url

      requestContext.url = appendRequestQueryParams(
        requestContext.url,
        requestContext.params,
        customSerializeParams,
        { method: requestContext.method, url: requestContext.url }
      )
      errorContext.url = requestContext.url

      assertRequestUrlSupported(requestContext.url, usesNativeFetch)

      const requestInit = createRequestInit({
        context: requestContext,
        serializeBody: customSerializeBody,
      })

      return await executeHttpRequestWithRetry<TResponse>({
        fetchImplementation: customFetch ?? globalThis.fetch,
        requestInit,
        clientRetry: config.retry,
        requestRetry: resolvedOptions.retry,
        url: requestContext.url,
        method: requestContext.method,
        timeout: resolvedOptions.timeout,
        signal: requestContext.signal,
        responseType: resolvedOptions.responseType,
        onResponseMiddleware: responseHooks,
        isExpectedStatus: customSuccessStatusValidator ?? isSuccessfulStatus,
      })
    } catch (error) {
      if (errorHooks) {
        for (const observer of errorHooks) {
          if (isSignalAborted(options.signal)) {
            break
          }

          try {
            await observer(error as Error, { ...errorContext })
          } catch {
            // Swallow observer throws: the caller must receive the original error
          }
        }

        if (isSignalAborted(options.signal)) {
          throw createPreAbortedRequestError(readSignalReason(options.signal))
        }
      }

      throw error
    }
  }
}
