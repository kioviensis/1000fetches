---
'1000fetches': major
---

Breaking changes and hardening for the HTTP client.

- Middleware is now signal-aware, with `onErrorMiddleware` observers and hook arrays.
- `baseUrl` is joined after request middleware; absolute rewrites bypass it (breaking: `RequestContext.url` is pre-join).
- Transport status cannot be forged by response middleware.
- Retry: chain-wide deadline, over-cap `Retry-After` stops, contained policy hooks, and failed-attempt body release.
- Timeout is validated: `0` means no deadline; `NaN`, negative, and overflow values are rejected (breaking: `timeout: 0` was instant-fail).
- Abort reasons are preserved exactly via `AbortError.reason`.
- `fetch` and body reads are raced against the signal.
- Scheme-relative and scheme-only URLs are rejected.
- `baseUrl` query and hash are rejected.
- `NaN`/`Infinity` query params are rejected.
- Path params are scoped to the path part, with own-key, finite, and dot-segment guards.
- GET/HEAD bodies are rejected.
- `SharedArrayBuffer` and function bodies are rejected.
- Cross-realm body detection.
- Response: `rawHeaders` Headers field, binary-safe unknown content types, empty 200 JSON returns `undefined`.
- Errors are branded with cross-build guards; `NetworkError`/`TimeoutError` carry request metadata.
- Client config is snapshotted at creation.
- new `isClientError` umbrella guard and `ClientError` union type: one check catches every library error, including future classes
- deadline exits during retry backoff now classify as `TimeoutError` with method/url/timeoutMs metadata (was a generic `AbortError`)
- request-side `SerializationError`s (query params, GET/HEAD body, body serialization) now carry `method`/`url` context
- `request()` rejects a `body` for `GET`/`HEAD` at compile time (runtime rejection unchanged; custom method strings keep runtime-only enforcement)
- default-policy retries no longer parse or read retryable failure bodies — they are cancelled; the final failure is always fully parsed
- `SerializationError` gains a `stage` field: `'query' | 'body' | 'response'`
- `isClientError` umbrella guard, `ClientError` union, and per-error `method`/`url` context
- deadline exits classify by abort reason: `TimeoutError` is produced once at the deadline source and carries through every path, including backoff sleeps with a caller signal active
