import { processResponse } from '../response'
import { releaseUnreadBody } from './body'
import { TimeoutError } from '../errors'
import { isReplayableBody } from './serialization'
import {
  createCombinedSignal,
  createPreAbortedRequestError,
  isSignalAborted,
  normalizeExecutionError,
  raceAbortSignal,
  readSignalReason,
  sleep,
} from './abort'
import { createHttpError, fetchWithNetworkError } from './fetchErrors'
import { applyResponseMiddleware, type ResponseMiddleware } from './middleware'
import type {
  CustomFetch,
  ExtendedRequestInit,
  HttpMethod,
  RequestOptions,
  ResponseType,
  RetryOptions,
} from '../types'

interface ExecuteHttpRequestWithRetryOptions {
  fetchImplementation: CustomFetch
  requestInit: ExtendedRequestInit
  requestRetry?: RetryOptions | boolean
  clientRetry?: RetryOptions | boolean
  url: string
  method: HttpMethod
  timeout: number
  signal?: AbortSignal
  responseType?: RequestOptions['responseType']
  onResponseMiddleware?: ResponseMiddleware | ResponseMiddleware[]
  isExpectedStatus: (status: number) => boolean
}

export async function executeHttpRequestWithRetry<TResponse>({
  fetchImplementation,
  requestInit: baseRequestInit,
  requestRetry,
  clientRetry,
  url,
  method,
  timeout,
  signal,
  responseType,
  onResponseMiddleware,
  isExpectedStatus,
}: ExecuteHttpRequestWithRetryOptions): Promise<ResponseType<TResponse>> {
  const retryHelpers = shouldLoadRetryPolicy(clientRetry, requestRetry)
    ? await import('./retry')
    : undefined
  const mergedRetryOptions = retryHelpers?.createRetryPolicy(
    clientRetry,
    requestRetry
  )
  const maxRetries = mergedRetryOptions?.maxRetries ?? 0
  const bodyReplayable = isReplayableBody(baseRequestInit.body)
  let lastError: Error | undefined

  const chainController = new AbortController()
  let chainTimeoutId: ReturnType<typeof setTimeout> | undefined
  if (timeout > 0) {
    chainTimeoutId = setTimeout(() => {
      chainController.abort(
        new TimeoutError(`Request timeout after ${timeout}ms`, undefined, {
          method,
          timeoutMs: timeout,
          url,
        })
      )
    }, timeout)
  }

  const handleCallerAbort = () => {
    if (chainTimeoutId !== undefined) {
      clearTimeout(chainTimeoutId)
      chainTimeoutId = undefined
    }
    chainController.abort(readSignalReason(signal))
  }
  signal?.addEventListener('abort', handleCallerAbort, { once: true })

  const cleanupChain = () => {
    if (chainTimeoutId !== undefined) {
      clearTimeout(chainTimeoutId)
      chainTimeoutId = undefined
    }
    signal?.removeEventListener('abort', handleCallerAbort)
  }

  try {
    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      let response: Response | undefined
      const { signal: finalSignal, cleanup: cleanupSignal } =
        createCombinedSignal(signal, chainController.signal)

      try {
        if (isSignalAborted(finalSignal)) {
          throw createPreAbortedRequestError(readSignalReason(finalSignal))
        }

        const requestInit: ExtendedRequestInit = {
          ...baseRequestInit,
          signal: finalSignal,
        }

        response = await raceAbortSignal(
          fetchWithNetworkError(fetchImplementation, url, requestInit),
          finalSignal,
          settled => {
            if (settled instanceof Response) {
              releaseUnreadBody(settled)
            }
          }
        )

        if (
          attempt < maxRetries &&
          retryHelpers &&
          mergedRetryOptions &&
          !onResponseMiddleware &&
          !isExpectedStatus(response.status) &&
          retryHelpers.canRetryWithoutParsing(
            mergedRetryOptions,
            response.status,
            { bodyReplayable, method }
          )
        ) {
          const fastError = retryHelpers.createUnparsedHttpError(
            response,
            method,
            url
          )
          const fastDelay = retryHelpers.calculateRetryDelay(
            attempt,
            mergedRetryOptions,
            fastError
          )

          if (fastDelay !== undefined) {
            releaseUnreadBody(response)
            cleanupSignal()

            try {
              await sleep(fastDelay, chainController.signal)
            } catch (sleepError) {
              throw normalizeExecutionError(sleepError, {
                finalSignal,
                method,
                timeout,
                url,
              })
            }

            continue
          }
        }

        const responseData = await processResponse<TResponse>(response, {
          responseType,
          method,
          url,
          tolerateParseError: !isExpectedStatus(response.status),
          signal: finalSignal,
        })

        const transportStatus = response.status
        const transportStatusText = response.statusText

        const finalResponse = await applyResponseMiddleware({
          onResponseMiddleware,
          response: responseData,
          url,
          method,
          signal,
        })

        if (!isExpectedStatus(transportStatus)) {
          throw createHttpError(
            {
              ...finalResponse,
              status: transportStatus,
              statusText: transportStatusText,
            },
            responseData.parseError
          )
        }

        return finalResponse
      } catch (error) {
        lastError = normalizeExecutionError(error, {
          finalSignal,
          method,
          timeout,
          url,
        })

        if (attempt >= maxRetries || !retryHelpers) {
          throw lastError
        }

        let retryDecision = false
        try {
          retryDecision = await retryHelpers.shouldRetry(
            lastError,
            attempt,
            mergedRetryOptions,
            {
              bodyReplayable,
              method,
              url,
            }
          )
        } catch {
          retryDecision = false
        }

        if (!retryDecision) {
          throw lastError
        }

        const delay = retryHelpers.calculateRetryDelay(
          attempt,
          mergedRetryOptions,
          lastError
        )
        if (delay === undefined) {
          throw lastError
        }

        releaseUnreadBody(response)

        try {
          await retryHelpers.notifyRetry(mergedRetryOptions, {
            bodyReplayable,
            delay,
            error: lastError,
            method,
            nextAttempt: attempt + 1,
            retryCount: attempt,
            url,
          })
        } catch {
          // onRetry is an observer: its failure must not break the chain
        }

        cleanupSignal()
        try {
          await sleep(delay, chainController.signal)
        } catch (sleepError) {
          throw normalizeExecutionError(sleepError, {
            finalSignal,
            method,
            timeout,
            url,
          })
        }
      } finally {
        cleanupSignal()
      }
    }

    throw new Error('Retry loop terminated unexpectedly')
  } finally {
    cleanupChain()
  }
}

function shouldLoadRetryPolicy(
  clientRetry?: RetryOptions | boolean,
  requestRetry?: RetryOptions | boolean
): boolean {
  return (
    requestRetry !== false &&
    (clientRetry === true ||
      typeof clientRetry === 'object' ||
      requestRetry === true ||
      typeof requestRetry === 'object')
  )
}
