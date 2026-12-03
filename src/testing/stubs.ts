import { expect } from 'vitest'

const platformAbortError = () =>
  new DOMException('This operation was aborted', 'AbortError')

const neverSettles = new Promise<Response>(() => undefined)

export const neverSettlingFetch = (async () => neverSettles) as typeof fetch

export const abortSettledFetch =
  (
    rejectionFactory: (signal: AbortSignal) => unknown = () =>
      platformAbortError()
  ): typeof fetch =>
  async (_url: RequestInfo | URL, init?: RequestInit) => {
    const signal = init?.signal

    if (!signal) {
      throw new Error('abortSettledFetch requires init.signal')
    }

    return new Promise<Response>((_resolve, reject) => {
      if (signal.aborted) {
        reject(rejectionFactory(signal))
        return
      }

      signal.addEventListener('abort', () => reject(rejectionFactory(signal)), {
        once: true,
      })
    })
  }

export function signalWithThrowingReasonGetter(): {
  signal: AbortSignal
  abort: () => void
} {
  const controller = new AbortController()

  Object.defineProperty(controller.signal, 'reason', {
    get() {
      throw new Error('the signal reason getter threw')
    },
  })

  return {
    signal: controller.signal,
    abort: () => controller.abort(),
  }
}

export async function expectRequestFailure<E = Error>(
  promise: PromiseLike<unknown>
): Promise<E> {
  try {
    await promise
  } catch (error) {
    return error as E
  }

  expect.fail('request resolved but a rejection was expected')
}
