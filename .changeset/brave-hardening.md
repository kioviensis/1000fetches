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
- request-side `SerializationError`s (query params, GET/HEAD body, body serialization) now carry `method`/`url` context
- `request()` rejects a `body` for `GET`/`HEAD` at compile time (runtime rejection unchanged; custom method strings keep runtime-only enforcement). Note for users who pass explicit type arguments: `TMethod` is the fourth parameter of `request()` and defaults to `'GET'`, so a three-argument type call like `request<Path, TBody, TParams>` now compiles as a GET and rejects a `POST` body — pass the method through options and let inference set `TMethod`.
- default-policy retries no longer parse or read retryable failure bodies — they are cancelled; the final failure is always read and parsed, or its parse failure is reported through `parseError`, and its body stays available on `HttpError.response`
- `SerializationError` gains a `stage` field: `'query' | 'body' | 'response'`; the `SerializationStage` type is exported from the package root
- `isClientError` umbrella guard and `ClientError` union type: one check catches every library error, including future classes
- deadline exits classify by abort reason: `TimeoutError` is produced once at the deadline source and carries through every path — backoff sleeps, body reads, and response middleware — with `method`/`url`/`timeoutMs` metadata (was a generic `AbortError` in the backoff window)
- response middleware is now raced against the request deadline: a hook that settles after the deadline or never settles ends in `TimeoutError` instead of delaying or hanging the request (breaking: such hooks previously completed)
- a caller aborting with its own branded `TimeoutError` reason surfaces that error with its own metadata; the client no longer fabricates `Request timeout after …` deadline metadata for an abort its own timer did not cause
- retry config is validated like `timeout`: `maxRetries` must be a non-negative integer, `retryDelay`/`backoffFactor`/`maxRetryDelay` non-negative finite numbers; garbage rejects with a branded `InvalidRetryConfigError` (previously `maxRetries: -1` escaped as an unbranded generic error and `retryDelay: NaN` silently disabled backoff)
- request-level retry options with explicitly-`undefined` fields keep the client defaults instead of disabling them, and client retry config is snapshotted at creation like `headers` and hooks
- custom `shouldRetry` and `onRetry` hooks are raced against the request deadline: a hook that outlives the deadline ends the request in `TimeoutError`, and a jitter function returning `NaN` clamps to a zero delay
- compile-time GET/HEAD body and unsupported-path rejections are self-describing: the errors name `ForbiddenBodyError` / `UnsupportedPathPattern` and state the rule, instead of a bare `undefined` / `never` mismatch
- new `head()` method builder mirrors `get()`; `RequestMiddleware` and `ResponseMiddleware` types are exported from the package root for annotating reusable hooks
- `TimeoutError`, `NetworkError`, and the GET/HEAD body `SerializationError` messages end with `Request: METHOD url` like `HttpError`, so stack-only logs still identify the request
- guards never throw on hostile input: a throwing brand getter or has-trap makes every guard return `false` instead of crashing (pinned against a hostile Proxy)
- the ESM build ships fully minified (Vite 8's lib-mode ESM was pretty-printed while CJS was not); required load drops from ~10.1 KB to ~9.0 KB gzipped with no API change
- contract validation code loads on first `.contract()` use, mirroring the retry gate: bundlers emit it as a separate dynamic chunk, the transport starts only after the chunk has patched request options (contract success-status classification is unchanged), and clients that never call `.contract()` never load it (ESM and direct Node consumers; a bundler consuming the CJS build may inline the chunk), taking the required load to ~8.5 KB gzipped
