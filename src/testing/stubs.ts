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

export class ReasonlessAbortController {
  public readonly signal: AbortSignal
  private readonly controller = new AbortController()

  constructor() {
    this.signal = this.controller.signal
  }

  public abort(): void {
    this.controller.abort()
    Object.defineProperty(this.signal, 'reason', {
      get: () => undefined,
    })
  }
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

export async function expectRequestFailure(
  promise: PromiseLike<unknown>
): Promise<unknown> {
  try {
    await promise
  } catch (error) {
    return error
  }

  expect.fail('request resolved but a rejection was expected')
}
