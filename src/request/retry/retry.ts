import {
  HttpError,
  InvalidRetryConfigError,
  isHttpError,
  isNetworkError,
} from '../../errors'
import { shouldLoadRetryPolicy } from './gate'
import type {
  HttpMethod,
  RetryContext,
  RetryEvent,
  RetryOptions,
} from '../../types'

type RetryPolicy = {
  maxRetries: number
  retryDelay: number
  backoffFactor: number
  retryStatusCodes: number[]
  retryNetworkErrors: boolean
  maxRetryDelay: number
  retryMethods: readonly HttpMethod[]
  retryUnsafeMethods: boolean
  jitter: NonNullable<RetryOptions['jitter']>
  respectRetryAfter: boolean
  shouldRetry?: RetryOptions['shouldRetry']
  onRetry?: RetryOptions['onRetry']
}

const DEFAULT_RETRY_POLICY: Omit<RetryPolicy, 'shouldRetry' | 'onRetry'> = {
  maxRetries: 3,
  retryDelay: 300,
  backoffFactor: 2,
  retryStatusCodes: [408, 429, 500, 502, 503, 504],
  retryNetworkErrors: true,
  maxRetryDelay: 30_000,
  retryMethods: ['GET', 'HEAD', 'OPTIONS', 'PUT', 'DELETE'],
  retryUnsafeMethods: false,
  jitter: 'none',
  respectRetryAfter: true,
}

export function createRetryPolicy(
  clientRetry?: RetryOptions | boolean,
  requestRetry?: RetryOptions | boolean
): RetryPolicy | undefined {
  if (!shouldLoadRetryPolicy(clientRetry, requestRetry)) {
    return undefined
  }

  const clientRetryOptions =
    typeof clientRetry === 'object' && clientRetry !== null
      ? stripUndefinedProperties(clientRetry)
      : undefined

  const baseRetryOptions = {
    ...DEFAULT_RETRY_POLICY,
    ...clientRetryOptions,
  }

  const mergedRetryOptions =
    typeof requestRetry === 'object' && requestRetry !== null
      ? { ...baseRetryOptions, ...stripUndefinedProperties(requestRetry) }
      : baseRetryOptions

  assertValidRetryConfig(mergedRetryOptions)

  return mergedRetryOptions
}

function stripUndefinedProperties<T extends object>(source: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(source).filter(([, value]) => value !== undefined)
  ) as Partial<T>
}

function assertValidRetryConfig(retryConfig: RetryPolicy): void {
  if (!Number.isInteger(retryConfig.maxRetries) || retryConfig.maxRetries < 0) {
    throw new InvalidRetryConfigError('maxRetries', retryConfig.maxRetries)
  }

  if (!isNonNegativeFiniteNumber(retryConfig.retryDelay)) {
    throw new InvalidRetryConfigError('retryDelay', retryConfig.retryDelay)
  }

  if (!isNonNegativeFiniteNumber(retryConfig.backoffFactor)) {
    throw new InvalidRetryConfigError(
      'backoffFactor',
      retryConfig.backoffFactor
    )
  }

  if (!isNonNegativeFiniteNumber(retryConfig.maxRetryDelay)) {
    throw new InvalidRetryConfigError(
      'maxRetryDelay',
      retryConfig.maxRetryDelay
    )
  }
}

function isNonNegativeFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}

export async function shouldRetry(
  error: Error,
  retryCount: number,
  retryConfig: RetryPolicy | undefined,
  context: Pick<RetryContext, 'bodyReplayable' | 'method' | 'url'>
): Promise<boolean> {
  if (!retryConfig) return false

  const retryContext: RetryContext = {
    ...context,
    error,
    retryCount,
  }

  if (retryConfig.shouldRetry) {
    return await retryConfig.shouldRetry(error, retryCount, retryContext)
  }

  if (isHttpError(error)) {
    return isDefaultRetryableStatus(error.status, context, retryConfig)
  }

  if (
    !context.bodyReplayable ||
    !isRetryMethodAllowed(context.method, retryConfig)
  ) {
    return false
  }

  if (
    isNetworkError(error) ||
    (error.name === 'TypeError' && !isInvalidUrlError(error))
  ) {
    return retryConfig.retryNetworkErrors
  }

  return false
}

export function canRetryWithoutParsing(
  retryConfig: RetryPolicy | undefined,
  status: number,
  context: Pick<RetryContext, 'bodyReplayable' | 'method'>
): boolean {
  if (!retryConfig || retryConfig.shouldRetry || retryConfig.onRetry) {
    return false
  }

  return isDefaultRetryableStatus(status, context, retryConfig)
}

export function createUnparsedHttpError(
  response: Response,
  method: string,
  url: string
): HttpError {
  return new HttpError(
    `HTTP ${response.status} ${response.statusText}`,
    response.status,
    response.statusText,
    undefined,
    response,
    url,
    method
  )
}

export function calculateRetryDelay(
  attempt: number,
  retryConfig: RetryPolicy | undefined,
  error: Error
): number | undefined {
  if (!retryConfig) return undefined

  const retryAfterDelay = retryConfig.respectRetryAfter
    ? getRetryAfterDelay(error)
    : undefined

  if (retryAfterDelay !== undefined) {
    if (retryAfterDelay > retryConfig.maxRetryDelay) {
      return undefined
    }
    return retryAfterDelay
  }

  const delay =
    retryConfig.retryDelay * Math.pow(retryConfig.backoffFactor, attempt)

  return applyJitter(
    Math.min(delay, retryConfig.maxRetryDelay),
    retryConfig.jitter,
    attempt
  )
}

export async function notifyRetry(
  retryConfig: RetryPolicy | undefined,
  event: RetryEvent
): Promise<void> {
  await retryConfig?.onRetry?.(event)
}

function isDefaultRetryableStatus(
  status: number,
  context: Pick<RetryContext, 'bodyReplayable' | 'method'>,
  retryConfig: RetryPolicy
): boolean {
  return (
    context.bodyReplayable &&
    isRetryMethodAllowed(context.method, retryConfig) &&
    retryConfig.retryStatusCodes.includes(status)
  )
}

function isRetryMethodAllowed(
  method: HttpMethod,
  retryConfig: RetryPolicy
): boolean {
  if (retryConfig.retryUnsafeMethods) {
    return true
  }

  const normalizedMethod = method.toUpperCase()
  return retryConfig.retryMethods.some(
    retryMethod => retryMethod.toUpperCase() === normalizedMethod
  )
}

function getRetryAfterDelay(error: Error): number | undefined {
  if (!isHttpError(error)) {
    return undefined
  }

  const retryAfter = error.response.headers.get('retry-after')
  if (!retryAfter) {
    return undefined
  }

  const retryAfterSeconds = Number(retryAfter)
  if (Number.isFinite(retryAfterSeconds)) {
    return Math.max(0, retryAfterSeconds * 1000)
  }

  const retryAfterDate = Date.parse(retryAfter)
  if (Number.isNaN(retryAfterDate)) {
    return undefined
  }

  return Math.max(0, retryAfterDate - Date.now())
}

function applyJitter(
  delay: number,
  jitter: RetryPolicy['jitter'],
  attempt: number
): number {
  if (typeof jitter === 'function') {
    const jittered = jitter(delay, attempt)
    return Number.isFinite(jittered) ? Math.max(0, jittered) : 0
  }

  if (jitter === 'full') {
    return Math.floor(Math.random() * delay)
  }

  if (jitter === 'equal') {
    return Math.floor(delay / 2 + Math.random() * (delay / 2))
  }

  return delay
}

function isInvalidUrlError(error: Error): boolean {
  return (
    error.message.includes('Invalid URL') ||
    error.message.includes('Failed to parse URL')
  )
}
