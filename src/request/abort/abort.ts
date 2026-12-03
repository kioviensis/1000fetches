import {
  AbortError,
  InvalidTimeoutError,
  TimeoutError,
  isAbortError as isBrandedAbortError,
  isClientError,
  isTimeoutError,
} from '../../errors'
import { createStandardizedError } from '../../errors/handling'

export function assertValidTimeout(timeout: unknown): void {
  if (
    typeof timeout !== 'number' ||
    !Number.isFinite(timeout) ||
    timeout < 0 ||
    timeout > 2_147_483_647
  ) {
    throw new InvalidTimeoutError(timeout)
  }
}

export function normalizeExecutionError(
  error: unknown,
  {
    deadlineFired,
    finalSignal,
    method,
    timeout,
    url,
  }: {
    deadlineFired: boolean
    finalSignal?: AbortSignal
    method?: string
    timeout: number
    url?: string
  }
): Error {
  const lastError = createStandardizedError(error, 'Request execution')
  const deadlineError = deadlineFired
    ? readDeadlineError(finalSignal)
    : undefined

  if (deadlineError) {
    return lastError === deadlineError || isTimeoutError(lastError)
      ? lastError
      : new TimeoutError(`Request timeout after ${timeout}ms`, lastError, {
          method,
          timeoutMs: timeout,
          url,
        })
  }

  if (isAbortErrorByName(lastError)) {
    if (lastError instanceof AbortError && lastError.reason !== undefined) {
      return lastError
    }

    return new AbortError(
      lastError.message,
      lastError,
      readSignalReason(finalSignal)
    )
  }

  if (isSignalAborted(finalSignal) && !isSemanticError(lastError)) {
    return new AbortError(
      lastError.message,
      lastError,
      readSignalReason(finalSignal)
    )
  }

  return lastError
}

export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(createAbortError(signal.reason))
  }

  if (ms <= 0) {
    return Promise.resolve()
  }

  return new Promise((resolve, reject) => {
    const timeoutId = setTimeout(() => {
      signal?.removeEventListener('abort', handleAbort)
      resolve()
    }, ms)

    const handleAbort = () => {
      clearTimeout(timeoutId)
      signal?.removeEventListener('abort', handleAbort)
      reject(createAbortError(signal?.reason))
    }

    signal?.addEventListener('abort', handleAbort, { once: true })
  })
}

export function createPreAbortedRequestError(reason: unknown): Error {
  if (reason instanceof AbortError) {
    return reason
  }

  if (reason instanceof Error && reason.name === 'AbortError') {
    return new AbortError('Request aborted by caller', reason, reason)
  }

  if (reason instanceof Error) {
    return new AbortError(reason.message, reason, reason)
  }

  return new AbortError('The operation was aborted', undefined, reason)
}

export function createCombinedSignal(
  requestSignal?: AbortSignal,
  timeoutSignal?: AbortSignal
): { signal?: AbortSignal; cleanup: () => void } {
  if (!requestSignal && !timeoutSignal) {
    return { signal: undefined, cleanup: () => undefined }
  }
  if (!requestSignal) {
    return { signal: timeoutSignal, cleanup: () => undefined }
  }
  if (!timeoutSignal) {
    return { signal: requestSignal, cleanup: () => undefined }
  }
  if (requestSignal.aborted) {
    return { signal: requestSignal, cleanup: () => undefined }
  }
  if (timeoutSignal.aborted) {
    return { signal: timeoutSignal, cleanup: () => undefined }
  }

  const combinedController = new AbortController()
  const handleAbort = (event: Event) => {
    const sourceSignal = event.target
    if (sourceSignal instanceof AbortSignal) {
      combinedController.abort(readSignalReason(sourceSignal))
      return
    }
    combinedController.abort()
  }
  requestSignal.addEventListener('abort', handleAbort, { once: true })
  timeoutSignal.addEventListener('abort', handleAbort, { once: true })

  return {
    signal: combinedController.signal,
    cleanup: () => {
      requestSignal.removeEventListener('abort', handleAbort)
      timeoutSignal.removeEventListener('abort', handleAbort)
    },
  }
}

export function raceAbortSignal<T>(
  promise: Promise<T>,
  signal?: AbortSignal,
  onLate?: (settled: T | Error) => void
): Promise<T> {
  if (!signal) {
    return promise
  }

  return new Promise<T>((resolve, reject) => {
    let settled = false

    const settleAbort = () => {
      if (settled) {
        return
      }
      settled = true
      reject(createCallerAbortError(signal))
    }

    signal.addEventListener('abort', settleAbort, { once: true })

    promise.then(
      value => {
        signal.removeEventListener('abort', settleAbort)
        if (settled) {
          onLate?.(value)
          return
        }
        settled = true
        resolve(value)
      },
      error => {
        signal.removeEventListener('abort', settleAbort)
        if (settled) {
          onLate?.(error instanceof Error ? error : new Error(String(error)))
          return
        }
        settled = true
        reject(error)
      }
    )

    if (isSignalAborted(signal)) {
      settleAbort()
    }
  })
}

export function isSignalAborted(signal: AbortSignal | undefined): boolean {
  try {
    return signal?.aborted === true
  } catch {
    return false
  }
}

export function readSignalReason(signal: AbortSignal | undefined): unknown {
  try {
    return signal?.reason
  } catch {
    return undefined
  }
}

export function isAbortErrorByName(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError'
}

function createCallerAbortError(signal: AbortSignal): Error {
  return createAbortError(readSignalReason(signal))
}

function createAbortError(reason: unknown): Error {
  if (isClientError(reason)) {
    return reason
  }

  if (reason instanceof AbortError) {
    return reason
  }
  if (reason instanceof Error) {
    return new AbortError(reason.message, reason, reason)
  }
  return new AbortError(undefined, undefined, reason)
}

function isSemanticError(error: Error): boolean {
  return isClientError(error) && !isBrandedAbortError(error)
}

function readDeadlineError(
  signal: AbortSignal | undefined
): TimeoutError | undefined {
  const reason = readSignalReason(signal)
  return isTimeoutError(reason) ? reason : undefined
}
