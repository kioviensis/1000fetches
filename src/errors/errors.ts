import type { StandardSchemaV1 } from '@standard-schema/spec'

interface HttpClientError {
  name: string
  message: string
  cause?: Error
  stack?: string
}

const errorBrand: unique symbol = Symbol.for('1000fetches.error')

function formatErrorData(data: unknown): string {
  if (data === null || data === undefined || data === '') {
    return 'No response data'
  }

  let dataString: string

  try {
    dataString = typeof data === 'string' ? data : JSON.stringify(data)
  } catch {
    dataString = String(data)
  }

  return dataString.length > 500
    ? dataString.substring(0, 500) + '...'
    : dataString
}

export class HttpError<TErrorData = unknown>
  extends Error
  implements HttpClientError
{
  public readonly name = 'HttpError'
  public readonly status: number
  public readonly statusText: string
  public readonly data: TErrorData
  public readonly response: Response
  public readonly url: string
  public readonly method: string
  public override readonly cause?: Error
  public readonly [errorBrand] = 'HttpError'

  constructor(
    message: string,
    status: number,
    statusText: string,
    data: TErrorData,
    response: Response,
    url: string,
    method: string,
    cause?: Error
  ) {
    const statusCategory =
      status >= 500
        ? 'Server Error'
        : status >= 400
          ? 'Client Error'
          : status >= 300
            ? 'Redirect'
            : 'Success'

    const enhancedMessage = `HTTP ${statusCategory} (${status}): ${message}
Request: ${method} ${url}
Data: ${formatErrorData(data)}`

    super(enhancedMessage, { cause })
    this.status = status
    this.statusText = statusText
    this.data = data
    this.response = response
    this.url = url
    this.method = method
    this.cause = cause
  }
}

const withRequestContext = (
  message: string,
  context?: { method?: string; url?: string }
): string =>
  context?.url !== undefined
    ? `${message}\nRequest: ${context?.method ?? 'UNKNOWN'} ${context.url}`
    : message

export class NetworkError extends Error implements HttpClientError {
  public readonly name = 'NetworkError'
  public readonly [errorBrand] = 'NetworkError'
  public override readonly cause?: Error
  public readonly method?: string
  public readonly url?: string
  public readonly timeoutMs?: number

  constructor(
    message: string,
    cause?: Error,
    context?: { method?: string; url?: string; timeoutMs?: number }
  ) {
    super(withRequestContext(message, context), { cause })
    this.cause = cause
    if (context?.method !== undefined) {
      this.method = context.method
    }
    if (context?.url !== undefined) {
      this.url = context.url
    }
    if (context?.timeoutMs !== undefined) {
      this.timeoutMs = context.timeoutMs
    }
  }
}

export class SchemaValidationError extends Error implements HttpClientError {
  public readonly name: string = 'SchemaValidationError'
  public readonly schema: unknown
  public readonly data: unknown
  public readonly issues?: ReadonlyArray<StandardSchemaV1.Issue>
  public override readonly cause?: Error
  public readonly [errorBrand]: string = 'SchemaValidationError'

  constructor(
    message: string,
    schema: unknown,
    data: unknown,
    cause?: Error,
    issues?: ReadonlyArray<StandardSchemaV1.Issue>
  ) {
    super(message, { cause })
    this.schema = schema
    this.data = data
    this.issues = issues
    this.cause = cause
  }
}

export class ContractValidationError extends SchemaValidationError {
  public override readonly name = 'ContractValidationError'
  public override readonly [errorBrand] = 'ContractValidationError'
  public readonly branch: 'success' | 'error'
  public readonly status: number
  public readonly statusText: string
  public readonly response: Response
  public readonly url: string
  public readonly method: string

  constructor(
    message: string,
    schema: unknown,
    data: unknown,
    response: {
      status: number
      statusText: string
      raw: Response
      url: string
      method: string
    },
    branch: 'success' | 'error',
    cause?: Error,
    issues?: ReadonlyArray<StandardSchemaV1.Issue>
  ) {
    super(
      `${message}
Request: ${response.method} ${response.url}
Status: ${response.status} ${response.statusText}`,
      schema,
      data,
      cause,
      issues
    )
    this.branch = branch
    this.status = response.status
    this.statusText = response.statusText
    this.response = response.raw
    this.url = response.url
    this.method = response.method
  }
}

export class InvalidContractError extends Error implements HttpClientError {
  public readonly name = 'InvalidContractError'
  public readonly contract: unknown
  public readonly status?: number
  public readonly branch?: 'success' | 'error'
  public override readonly cause?: Error
  public readonly [errorBrand] = 'InvalidContractError'

  constructor(
    message: string,
    contract: unknown,
    status?: number,
    branch?: 'success' | 'error',
    cause?: Error
  ) {
    super(message, { cause })
    this.contract = contract
    this.status = status
    this.branch = branch
    this.cause = cause
  }
}

export class TimeoutError extends Error implements HttpClientError {
  public readonly name = 'TimeoutError'
  public readonly [errorBrand] = 'TimeoutError'
  public override readonly cause?: Error
  public readonly method?: string
  public readonly url?: string
  public readonly timeoutMs?: number

  constructor(
    message: string,
    cause?: Error,
    context?: { method?: string; url?: string; timeoutMs?: number }
  ) {
    super(withRequestContext(message, context), { cause })
    this.cause = cause
    if (context?.method !== undefined) {
      this.method = context.method
    }
    if (context?.url !== undefined) {
      this.url = context.url
    }
    if (context?.timeoutMs !== undefined) {
      this.timeoutMs = context.timeoutMs
    }
  }
}

/**
 * Thrown when a request is cancelled by a caller-provided AbortSignal.
 *
 * Timeouts are reported as TimeoutError; this class represents explicit
 * cancellation only.
 */
export class AbortError extends Error implements HttpClientError {
  public readonly name = 'AbortError'
  public readonly reason?: unknown
  public override readonly cause?: Error
  public readonly [errorBrand] = 'AbortError'

  constructor(
    message = 'The operation was aborted',
    cause?: Error,
    reason?: unknown
  ) {
    super(message, { cause })
    this.cause = cause
    if (reason !== undefined) {
      this.reason = reason
    }
  }
}

export class PathParameterError extends Error implements HttpClientError {
  public readonly name = 'PathParameterError'
  public readonly url: string
  public readonly requiredParams: string[]
  public readonly providedParams: string[]
  public override readonly cause?: Error
  public readonly [errorBrand] = 'PathParameterError'

  constructor(
    message: string,
    url: string,
    requiredParams: string[],
    providedParams: string[],
    cause?: Error
  ) {
    const enhancedMessage = `${message}
URL Template: ${url}
Expected: [${requiredParams
      .map(p => `"${p}"`)
      .join(', ')}], Actual: [${providedParams.map(p => `"${p}"`).join(', ')}]`

    super(enhancedMessage, { cause })
    this.url = url
    this.requiredParams = requiredParams
    this.providedParams = providedParams
    this.cause = cause
  }
}

export class MiddlewareError extends Error implements HttpClientError {
  public readonly name = 'MiddlewareError'
  public readonly type: 'request' | 'response'
  public readonly url?: string
  public readonly method?: string
  public override readonly cause?: Error
  public readonly [errorBrand] = 'MiddlewareError'

  constructor(
    message: string,
    type: 'request' | 'response',
    url?: string,
    method?: string,
    cause?: Error
  ) {
    const requestInfo = url ? `Request: ${method || 'UNKNOWN'} ${url}` : ''
    const enhancedMessage = requestInfo ? `${message}\n${requestInfo}` : message

    super(enhancedMessage, { cause })
    this.type = type
    this.url = url
    this.method = method
    this.cause = cause
  }
}

export type SerializationStage = 'query' | 'body' | 'response'

export class SerializationError extends Error implements HttpClientError {
  public readonly name = 'SerializationError'
  public readonly status?: number
  public readonly method?: string
  public readonly url?: string
  public readonly responseType?: string
  public readonly stage?: SerializationStage
  public override readonly cause?: Error
  public readonly [errorBrand] = 'SerializationError'

  constructor(
    message: string,
    cause?: Error,
    context?: {
      status?: number
      method?: string
      url?: string
      responseType?: string
      stage?: SerializationStage
    }
  ) {
    super(message, { cause })
    this.cause = cause
    if (context) {
      this.status = context.status
      this.method = context.method
      this.url = context.url
      this.responseType = context.responseType
      this.stage = context.stage
    }
  }
}

abstract class SchemaDefinitionError extends Error implements HttpClientError {
  public abstract readonly name: string
  public readonly schema: unknown
  public override readonly cause?: Error

  constructor(message: string, schema: unknown, cause?: Error) {
    super(message, { cause })
    this.schema = schema
    this.cause = cause
  }
}

export class InvalidSchemaError extends SchemaDefinitionError {
  public readonly name = 'InvalidSchemaError'
  public readonly [errorBrand] = 'InvalidSchemaError'
}

export class AsyncSchemaValidationError extends SchemaDefinitionError {
  public readonly name = 'AsyncSchemaValidationError'
  public readonly [errorBrand] = 'AsyncSchemaValidationError'
}

export class InvalidTimeoutError extends Error implements HttpClientError {
  public readonly name = 'InvalidTimeoutError'
  public readonly [errorBrand] = 'InvalidTimeoutError'
  public readonly timeout: unknown
  public override readonly cause?: Error

  constructor(timeout: unknown) {
    super(
      `Invalid timeout: ${String(timeout)}. Use a positive number of ` +
        'milliseconds, 0 to disable the deadline, at most 2147483647.'
    )
    this.timeout = timeout
  }
}

export class InvalidRetryConfigError extends Error implements HttpClientError {
  public readonly name = 'InvalidRetryConfigError'
  public readonly [errorBrand] = 'InvalidRetryConfigError'
  public readonly field: string
  public readonly value: unknown
  public override readonly cause?: Error

  constructor(field: string, value: unknown) {
    super(
      `Invalid retry option: ${field} = ${String(value)}. ` +
        'maxRetries must be a non-negative integer; retryDelay, backoffFactor, ' +
        'and maxRetryDelay must be non-negative finite numbers.'
    )
    this.field = field
    this.value = value
  }
}

export class InvalidBaseUrlError extends Error implements HttpClientError {
  public readonly name = 'InvalidBaseUrlError'
  public readonly baseUrl: string
  public override readonly cause?: Error
  public readonly [errorBrand] = 'InvalidBaseUrlError'

  constructor(message: string, baseUrl: string, cause?: Error) {
    const enhancedMessage = `${message}
Base URL: ${baseUrl}`

    super(enhancedMessage, { cause })
    this.baseUrl = baseUrl
    this.cause = cause
  }
}

export type ClientError =
  | HttpError
  | NetworkError
  | AbortError
  | TimeoutError
  | SerializationError
  | SchemaValidationError
  | ContractValidationError
  | InvalidContractError
  | InvalidSchemaError
  | AsyncSchemaValidationError
  | PathParameterError
  | MiddlewareError
  | InvalidBaseUrlError
  | InvalidTimeoutError
  | InvalidRetryConfigError

const brandOf = (error: object): unknown => {
  // A hostile brand getter or has-trap must not break error classification.
  try {
    return (error as { [errorBrand]?: unknown })[errorBrand]
  } catch {
    return undefined
  }
}

const makeErrorGuard =
  <T>(...kinds: readonly string[]) =>
  (error: unknown): error is T =>
    typeof error === 'object' &&
    error !== null &&
    kinds.includes(brandOf(error) as string)

export function isClientError(error: unknown): error is ClientError {
  return (
    typeof error === 'object' &&
    error !== null &&
    typeof brandOf(error) === 'string'
  )
}

export const isHttpError = makeErrorGuard<HttpError>('HttpError')

export const isNetworkError = makeErrorGuard<NetworkError>('NetworkError')

export const isAbortError = makeErrorGuard<AbortError>('AbortError')

export const isTimeoutError = makeErrorGuard<TimeoutError>('TimeoutError')

export const isSerializationError =
  makeErrorGuard<SerializationError>('SerializationError')

export const isSchemaValidationError = makeErrorGuard<SchemaValidationError>(
  'SchemaValidationError',
  'ContractValidationError'
)

export const isContractValidationError =
  makeErrorGuard<ContractValidationError>('ContractValidationError')

export const isInvalidContractError = makeErrorGuard<InvalidContractError>(
  'InvalidContractError'
)

export const isPathParameterError =
  makeErrorGuard<PathParameterError>('PathParameterError')

export const isMiddlewareError =
  makeErrorGuard<MiddlewareError>('MiddlewareError')

export const isInvalidSchemaError =
  makeErrorGuard<InvalidSchemaError>('InvalidSchemaError')

export const isAsyncSchemaValidationError =
  makeErrorGuard<AsyncSchemaValidationError>('AsyncSchemaValidationError')

export const isInvalidBaseUrlError = makeErrorGuard<InvalidBaseUrlError>(
  'InvalidBaseUrlError'
)

export const isInvalidTimeoutError = makeErrorGuard<InvalidTimeoutError>(
  'InvalidTimeoutError'
)

export const isInvalidRetryConfigError =
  makeErrorGuard<InvalidRetryConfigError>('InvalidRetryConfigError')
