import { createHttpError, processResponse } from '../response'
import { releaseUnreadBody } from './body'
import { shouldLoadRetryPolicy } from './retry/gate'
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
import { fetchWithNetworkError } from './fetchErrors'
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
  let deadlineFired = false
  if (timeout > 0) {
    chainTimeoutId = setTimeout(() => {
      deadlineFired = true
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

  const classifyChainError = (error: unknown, signal?: AbortSignal): Error =>
    normalizeExecutionError(error, {
      deadlineFired,
      finalSignal: signal,
      method,
      timeout,
      url,
    })

  const awaitBackoff = async (backoffDelay: number): Promise<void> => {
    try {
      await sleep(backoffDelay, chainController.signal)
    } catch (sleepError) {
      throw classifyChainError(sleepError, chainController.signal)
    }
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

            await awaitBackoff(fastDelay)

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
          signal: finalSignal,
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
        lastError = classifyChainError(error, finalSignal)

        if (attempt >= maxRetries || !retryHelpers) {
          throw lastError
        }

        let retryDecision = false
        try {
          retryDecision = await raceAbortSignal(
            retryHelpers.shouldRetry(lastError, attempt, mergedRetryOptions, {
              bodyReplayable,
              method,
              url,
            }),
            chainController.signal
          )
        } catch (decisionError) {
          if (isSignalAborted(chainController.signal)) {
            throw classifyChainError(decisionError, chainController.signal)
          }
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
          await raceAbortSignal(
            retryHelpers.notifyRetry(mergedRetryOptions, {
              bodyReplayable,
              delay,
              error: lastError,
              method,
              nextAttempt: attempt + 1,
              retryCount: attempt,
              url,
            }),
            chainController.signal
          )
        } catch (notifyError) {
          if (isSignalAborted(chainController.signal)) {
            throw classifyChainError(notifyError, chainController.signal)
          }
          // onRetry is an observer: its failure must not break the chain
        }

        cleanupSignal()
        await awaitBackoff(delay)
      } finally {
        cleanupSignal()
      }
    }

    throw new Error('Retry loop terminated unexpectedly')
  } finally {
    cleanupChain()
  }
}
