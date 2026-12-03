import type { RetryOptions } from '../../types'

export function shouldLoadRetryPolicy(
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
