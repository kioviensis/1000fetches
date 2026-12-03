# Retries, Timeouts, And Middleware

Retries are opt-in. Default retry methods are idempotent: `GET`, `HEAD`, `OPTIONS`, `PUT`, and `DELETE`.

```ts
const api = createHttpClient({
  retry: {
    maxRetries: 3,
    retryDelay: 250,
    jitter: 'full',
  },
})
```

Use `retry: false` for operations that must not be retried.

```ts
await api.post('/payments', payment, { retry: false })
```

## Timeouts

`timeout` is validated at client creation and per call: non-number, non-finite, negative, and values above `2147483647` throw `InvalidTimeoutError`. `timeout: 0` means no deadline (an omitted timeout defaults to `30000` ms) — do not use `0` to force an instant abort; abort with a `signal` instead. When retries are enabled, one deadline covers the whole chain: all attempts, backoff sleeps, and response middleware.

Use timeouts at the client level for normal requests, dynamic defaults for route-shaped timeouts, and request options for one-off overrides.

## Cancellation

Pass an `AbortSignal` per request. `fetch` and body reads are raced against the signal, so even a custom fetch that ignores `init.signal` still rejects when aborted. Pre-aborted signals reject immediately without running middleware side effects. Caller abort reasons are preserved: `AbortError` carries `.reason`, `Error` reasons keep their message, and the deadline never flips a caller abort into a timeout.

## Middleware

`onRequestMiddleware`, `onResponseMiddleware`, and `onErrorMiddleware` each accept a single hook or an array of hooks, run in order (arrays are copied at client creation).

Middleware is allowed to observe and mutate request or response state. Keep it side-effect-light. Use dynamic defaults for auth, headers, params, timeout, retry, response type, and fetch options before reaching for middleware.

URL contract for request middleware: `context.url` is the pre-join path — `baseUrl` is joined after request middleware. A rewrite to an absolute URL bypasses `baseUrl`; a relative rewrite keeps it.

The transport status is captured before response middleware runs: hooks can mutate `data`, but a rewritten `status` cannot change success/error classification. Response middleware is raced against the caller `signal` and the request deadline, so a hook that never settles still ends in `TimeoutError`.

`onErrorMiddleware` observers receive `(error, { url, method, signal })` for every failure kind, including pre-send failures such as path or serialization errors. Observer throws are swallowed; a mid-chain caller abort stops the remaining observers. Observers cannot change the outcome — the original error still rejects.

Good middleware uses:

- log request and response metadata
- add a generated request id
- normalize response data
- rewrite URL or method only when mutation is required
- report errors to telemetry via `onErrorMiddleware`

Do not add broad lifecycle hooks. Do not recommend streaming callbacks; streaming telemetry is intentionally not part of the core API.

## Retry-After and delays

The retry policy honors `Retry-After`, but a `Retry-After` longer than `maxRetryDelay` stops the retry chain instead of retrying early with a clamped delay. A throwing `shouldRetry` means no retry; a throwing `onRetry` is contained and does not reject the request. Failed attempts release their response bodies before the backoff sleep. With the default policy (no custom `shouldRetry`, no `onRetry`, no response middleware), retryable failure bodies are never parsed or read — only cancelled; the final failure is always read and parsed, or its parse failure is reported through `parseError`, and its body stays available on `HttpError.response`. Custom hooks always see parsed errors. A set `timeout` is one deadline for the whole chain; a deadline that lands in a backoff sleep classifies as `TimeoutError`, including when a caller signal is active. A caller aborting with its own branded `TimeoutError` reason surfaces that error with its own metadata — the client never fabricates deadline metadata for an abort its timer did not cause.
