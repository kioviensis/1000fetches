# 1000fetches

_Schema-powered Fetch 2.0 — where types meet runtime reality_
<br/>

[![npm version](https://img.shields.io/npm/v/1000fetches?style=flat-square)](https://www.npmjs.com/package/1000fetches)
[![TypeScript](https://img.shields.io/badge/TypeScript-Ready-blue?style=flat-square&logo=typescript)](https://www.typescriptlang.org/)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg?style=flat-square)](https://opensource.org/licenses/MIT)

> Built for the 1000th call to be as safe as the first

### The problem

You start with `fetch`, then add a wrapper for error handling.
Then generics. Then path params. Then retries and timeouts.
Soon every project grows its own version — slightly different, equally fragile.

**Alternatives**? Tiny helpers that stop halfway,
or heavy Axios-style clients that add weight without type guarantees.

---

### The idea

A type-first HTTP client that unifies validation, dynamic defaults, retries, and middleware on top of native `fetch`.

---

### Highlights

- 🧭 **Compile-time path safety** — `:pathParam` can't slip through undefined
- 🧩 **Schema-driven validation** — infer types at build time, verify data at runtime
- ⚙️ **Dynamic defaults** — resolve auth, params, timeouts, and fetch options per request
- 🔁 **Retries, timeouts, middleware** — production essentials with opt-ins
- 🎯 **Method-based API** — `api.get()` with response contracts `.contract()` and extractor `.data()` for clean and concise code
- 🧠 **Designed for flow** — clear API, predictable behavior, no hidden magic

---

## Quickstart

```bash
npm install 1000fetches
```

```ts
import { createHttpClient } from '1000fetches'
import { z } from 'zod'

// Create client
const api = createHttpClient({
  baseUrl: 'https://api.example.com',
})

// Define schemas for types and safety
const userSchema = z.object({
  id: z.number(),
  name: z.string(),
  email: z.email(),
})

// Request data with a response contract
const userResponse = await api
  .get('/users/:id', {
    pathParams: { id: '123' },
  })
  .contract(userSchema)
// userResponse.data 👉 { id: number, ... }

// Clean data extraction with full type safety
const user = await api
  .get('/users/:id', {
    pathParams: { id: '123' },
  })
  .contract(userSchema)
  .data()
// user 👉 { id: number, ... }
```

With native Node `fetch`, requests must resolve to absolute URLs. Use an absolute `baseUrl` in Node, or provide a custom `fetch` implementation that supports relative URLs.

## ➡️ Key Features

### ✔️ Type Safety That Actually Works

- **Compile-time path validation** — TypeScript catches missing `:userId` parameters before runtime
- **Trailing optional path params only** — `'/users/:id?'` supported, `'/users/:id?/cards/:cardId'` rejected
- **Runtime schema validation** — Schemas verify data at the network boundary
- **Schema-based type inference** — Types inferred from schemas, no generics needed
- **Multi-schema support** — [Zod](https://github.com/colinhacks/zod), [Valibot](https://github.com/fabian-hiller/valibot), [ArkType](https://github.com/arktypeio/arktype), or any [Standard Schema](https://github.com/standard-schema/standard-schema)-compatible library

### ✔️ Production-Ready Quality

- **Smart retry logic** — Opt-in exponential backoff for resilient requests
- **Timeout and cancellation support** — Built-in `AbortController` integration; `timeout: 0` means no deadline, omitted defaults to 30 s
- **Structured error handling** — `HttpError`, `NetworkError`, `TimeoutError` with full context
- **Dynamic defaults and middleware** — Authentication, logging, transformations
- **Minimalistic footprint** — Production features without the bloat

### ✔️ Engineer-Friendly DX

- **Method-based API** — `api.get()`, `api.post()`, `api.put()`, `api.patch()`, `api.delete()`, `api.head()`, and generic `api.request()` with full type safety
- **Contract-first validation** — Chain `.contract()` for runtime validation and automatic type inference
- **Smart data extraction** — Chain `.data()` for direct value access without `.data` property
- **Automatic response parsing** — JSON/text responses parsed automatically; unknown or missing content types read as `arrayBuffer` with JSON recovery under 1MB
- **Per-request defaults** — Resolve auth, params, timeouts, retry settings, and fetch options from request context
- **Tiny runtime footprint** — one tiny Standard Schema type dependency, tree-shakable builds
- **TypeScript-first** — Full type inference and `IntelliSense` support

**1000fetches** combines native `fetch` performance with production-oriented features and schema-backed type safety.

## ➡️ Usage Examples

### Authentication

```ts
const api = createHttpClient({
  baseUrl: 'https://api.example.com',
  headers: { Authorization: `Bearer ${token}` },
})

// Or dynamic auth
const api = createHttpClient({
  baseUrl: 'https://api.example.com',
  defaults: async () => {
    const token = await getToken()
    return {
      headers: { Authorization: `Bearer ${token}` },
    }
  },
})
```

### Dynamic Defaults

```ts
const api = createHttpClient({
  baseUrl: 'https://api.example.com',
  defaults: ({ resolvedPath, method }) => ({
    headers: { 'X-Client': 'dashboard' },
    timeout: resolvedPath.startsWith('/reports') ? 60_000 : 10_000,
    retry: method === 'GET',
    params: { locale: 'en-US' },
  }),
})
```

### Middleware

```ts
const api = createHttpClient({
  baseUrl: 'https://api.example.com',
  onRequestMiddleware: context => {
    console.log(`→ ${context.method} ${context.url}`)
    return context
  },
  onResponseMiddleware: response => {
    console.log(`← ${response.status} ${response.method} ${response.url}`)
    return response
  },
})
```

Middleware can observe requests and responses, but it can also mutate them. Each middleware option accepts a single hook or an array of hooks, run in order (arrays are copied at client creation). During request middleware, `context.url` is the pre-join path — `baseUrl` is joined after request middleware. A middleware rewrite to an absolute URL bypasses `baseUrl`; a relative rewrite keeps it. Keep middleware side-effect-light; use mutation only when dynamic defaults are not enough.

The transport status is captured before response middleware runs, so response hooks can reshape `data` but cannot forge the status used for success/error classification. Response middleware is raced against the caller's `signal` and the request deadline.

### Error Middleware

```ts
const api = createHttpClient({
  baseUrl: 'https://api.example.com',
  onErrorMiddleware: (error, { url, method, signal }) => {
    errorTracker.captureException(error, { extra: { url, method } })
  },
})
```

`onErrorMiddleware` accepts a hook or an ordered array. Observers fire for every failure kind, including pre-send failures such as path or serialization errors. An observer that throws is swallowed; a caller abort mid-chain stops the remaining observers. It cannot change the outcome — the original error still rejects.

### Timeout and Deadline

`timeout` is validated at client creation and per call: non-number, non-finite, negative, and values above `2147483647` throw `InvalidTimeoutError`. `timeout: 0` means **no deadline** — the request runs until the transport settles. An omitted `timeout` uses the client default of `30000` ms. When retries are enabled, one deadline covers the whole retry chain, including backoff sleeps, not each attempt separately.

### Error Handling

Every error class carries a `Symbol.for` brand, and the package exports guard predicates — `isHttpError`, `isNetworkError`, `isTimeoutError`, `isAbortError`, `isSerializationError`, `isSchemaValidationError`, `isContractValidationError`, `isInvalidContractError`, `isPathParameterError`, `isMiddlewareError`, `isInvalidSchemaError`, `isAsyncSchemaValidationError`, `isInvalidBaseUrlError`, `isInvalidTimeoutError`, and `isInvalidRetryConfigError` — plus one umbrella guard, `isClientError`, that matches every library error including future classes. Prefer the guards over `instanceof`: they also work in mixed CJS/ESM installs where `instanceof` fails.

```ts
import {
  isAbortError,
  isHttpError,
  isNetworkError,
  isTimeoutError,
  isMiddlewareError,
  isPathParameterError,
  isSchemaValidationError,
} from '1000fetches'

try {
  const user = await api
    .get('/users/:id', {
      pathParams: { id: '123' },
    })
    .contract(userSchema)
} catch (error) {
  if (isHttpError(error)) {
    console.log(`HTTP ${error.status}: ${error.statusText}`)
  } else if (isNetworkError(error)) {
    console.log('Network error:', error.message)
  } else if (isTimeoutError(error)) {
    console.log(`Request timed out after ${error.timeoutMs}ms`)
  } else if (isAbortError(error)) {
    console.log('Request was cancelled:', error.reason)
  } else if (isMiddlewareError(error)) {
    console.log('Middleware error:', error.message)
  } else if (isPathParameterError(error)) {
    console.log('Path parameter error:', error.message)
  } else if (isSchemaValidationError(error)) {
    console.log('Schema validation error:', error.message)
  }
}
```

Errors carry their context: `NetworkError` has `.method` and `.url`, `TimeoutError` has `.method`, `.url`, and `.timeoutMs`, `AbortError` keeps the caller's abort reason in `.reason`, and `SerializationError` carries status, method, URL, response type, and a `stage` of `'query'`, `'body'`, or `'response'` telling where serialization failed.

## API Reference

### <samp>createHttpClient(config?)</samp>

Creates a new HTTP client with optional configuration.

```ts
function createHttpClient(config?: HttpClientConfig)
```

**Configuration Options:**

| Option                 | Type                                                                                              | Description                                                                        |
| ---------------------- | ------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `baseUrl`              | `string`                                                                                          | Absolute or root-relative base URL                                                 |
| `headers`              | `Record<string, string>`                                                                          | Default headers                                                                    |
| `timeout`              | `number`                                                                                          | Deadline in milliseconds; `0` means no deadline; omitted uses the 30000 ms default |
| `retry`                | `RetryOptions \| boolean`                                                                         | Opt-in retry configuration                                                         |
| `fetch`                | `typeof fetch`                                                                                    | Custom fetch-compatible transport                                                  |
| `serializeBody`        | `(body: TBody) => BodyInit \| null \| undefined`                                                  | Custom request body serializer                                                     |
| `serializeParams`      | `(params) => string`                                                                              | Custom query parameter serializer                                                  |
| `defaults`             | `(context) => RequestDefaults \| void \| Promise<RequestDefaults \| void>`                        | Dynamic request defaults                                                           |
| `onRequestMiddleware`  | `(context: RequestContext) => RequestContext \| void \| Promise<RequestContext \| void>` \| array | Request middleware                                                                 |
| `onResponseMiddleware` | `(response: ResponseType) => ResponseType \| Promise<ResponseType>` \| array                      | Response middleware                                                                |
| `onErrorMiddleware`    | `(error: Error, context: { url, method, signal }) => void` \| array                               | Error observers                                                                    |
| `schemaValidator`      | `SchemaValidator`                                                                                 | Custom schema validator                                                            |

### <samp>HTTP Methods</samp>

All HTTP methods support response contracts and data extraction:

```ts
// GET
const user = await api
  .get('/users/:id', {
    pathParams: { id: '123' },
  })
  .contract(userSchema)
  .data()
// user 👉 Fully typed user object

// POST
const newUser = await api.post('/users', userData).contract(userSchema).data()
// newUser 👉 Fully typed user object

// PUT
const updatedUser = await api
  .put('/users/:id', userData, {
    pathParams: { id: '123' },
  })
  .contract(userSchema)
  .data()
// updatedUser 👉 Fully typed user object

// PATCH
const patchedUser = await api
  .patch('/users/:id', partialData, {
    pathParams: { id: '123' },
  })
  .contract(userSchema)
  .data()
// patchedUser 👉 Fully typed user object

// DELETE
await api.delete('/users/:id', {
  pathParams: { id: '123' },
})

// HEAD
const meta = await api.head('/users/:id', {
  pathParams: { id: '123' },
})
// meta.data 👉 undefined; headers and rawHeaders carry the metadata
```

### <samp>Request Options</samp>

| Option         | Type                                                        | Description                       |
| -------------- | ----------------------------------------------------------- | --------------------------------- |
| `pathParams`   | `Record<string, string \| number \| undefined>`             | Path parameters for URL templates |
| `params`       | `RequestParamsType`                                         | Query parameters                  |
| `headers`      | `Record<string, string>`                                    | Request headers                   |
| `body`         | `TBody`                                                     | Request body                      |
| `timeout`      | `number`                                                    | Request timeout                   |
| `signal`       | `AbortSignal`                                               | Request cancellation signal       |
| `responseType` | `'json' \| 'text' \| 'blob' \| 'arrayBuffer' \| 'formData'` | Response type override            |
| `cache`        | `RequestCache`                                              | Cache mode                        |
| `credentials`  | `RequestCredentials`                                        | Credentials mode                  |
| `mode`         | `RequestMode`                                               | Request mode                      |
| `redirect`     | `RequestRedirect`                                           | Redirect mode                     |
| `fetchOptions` | `FetchOptions`                                              | Native Fetch/Node passthrough     |
| `retry`        | `RetryOptions \| boolean`                                   | Retry configuration               |

### <samp>Retry Options</samp>

Retries are disabled unless you set client `retry`, request `retry: true`, or request retry settings. The built-in policy retries idempotent methods by default (`GET`, `HEAD`, `OPTIONS`, `PUT`, `DELETE`), honors `Retry-After`, supports jitter, and never retries one-shot `ReadableStream` request bodies. A `Retry-After` longer than `maxRetryDelay` stops the retry chain instead of retrying early with a clamped delay. When a `timeout` is set, one deadline covers the whole chain — all attempts, backoff sleeps, and response middleware. Invalid retry settings (`maxRetries: -1`, `retryDelay: NaN`, fractional counts) reject with `InvalidRetryConfigError` when the request executes — unlike `timeout`, retry config is validated per request, not at client creation.

With the default policy (no custom `shouldRetry`, no `onRetry`, no response middleware), retryable failure bodies are not parsed or read at all — only cancelled — so large error payloads cost nothing on the retry path. The final failure is always read and parsed, or its parse failure is reported through `parseError`; its body stays available on `HttpError.response`. Custom hooks and middleware always see fully parsed errors.

```ts
const api = createHttpClient({
  retry: {
    maxRetries: 3,
    retryDelay: 250,
    jitter: 'full',
    onRetry: event => {
      console.log(event.method, event.url, event.nextAttempt)
    },
  },
})
```

### <samp>Status and Empty Responses</samp>

By default, 1000fetches treats any 2xx response as successful. Declare valid non-2xx protocol flows, such as `304 Not Modified`, in response contracts.

Responses that cannot carry a body (`204`, `205`, `304`, and `HEAD`) resolve with `data: undefined` without attempting JSON parsing.

```ts
const response = await api.get('/cached-resource').contract({
  success: {
    default: CachedResourceSchema,
    304: z.undefined(),
  },
})
```

### <samp>Response Object</samp>

All requests return a `ResponseType<T>` object:

```ts
interface ResponseType<T> {
  data: T // Parsed response data
  status: number // HTTP status code
  statusText: string // HTTP status text
  headers: HttpHeaders // Response headers as a flat record
  rawHeaders: Headers // Native Headers; repeated set-cookie preserved via getSetCookie(). Optional: response middleware may omit it
  method: HttpMethod
  url: string // Final URL
  raw: Response // Raw fetch Response
}
```

Each bodied response is parsed through a `clone()`, so `response.raw` stays unread and
re-readable. The cost: until the raw branch is consumed or cancelled, the stream's tee
keeps the body buffered in memory. For very large responses, read or cancel
`response.raw` promptly after use.

### <samp>Response Contracts</samp>

The library provides a chainable API for response contracts. Contract validation code loads on first use — clients that never call `.contract()` never download it (ESM and direct Node consumers; a bundler consuming the CJS build may inline the chunk):

```ts
// Without contract
const response = await api.get('/users/:id', {
  pathParams: { id: '123' },
})
// response 👉 ResponseType<unknown>

// With a schema contract
const response = await api
  .get('/users/:id', {
    pathParams: { id: '123' },
  })
  .contract(userSchema)
// response 👉 ResponseType<User>
```

Contracts can also describe success and error bodies by status:

```ts
await api.post('/transactions', transactionInput).contract({
  success: {
    default: CreatedTransactionSchema,
    201: EmptyResponseSchema,
  },
  error: {
    default: ErrorSchema,
    400: BadTransactionResponseSchema,
    409: AlreadyCreatedTransactionResponseSchema,
  },
})
```

Status map keys must be concrete HTTP status codes or `default`. Success
status maps accept concrete `2xx` and `3xx` status codes, such as `201` or
`304`. Error status maps accept concrete `4xx` and `5xx` status codes, such as
`400` or `409`. Success map status keys control which non-2xx responses
resolve; error contracts validate failed responses before `HttpError` is
thrown.

Error branches validate failed HTTP responses before throwing `HttpError` with the validated error data. If an error response fails its own contract, 1000fetches throws `ContractValidationError` with the status, method, URL, response, schema, and original data.

### <samp>Data Extraction</samp>

The method-based API provides clean data extraction with full type safety:

```ts
// Extract untyped data (without contract)
const data = await api
  .get('/users/:id', {
    pathParams: { id: '123' },
  })
  .data()
// data 👉 unknown

// Direct typed data extraction (with contract)
const user = await api
  .get('/users/:id', {
    pathParams: { id: '123' },
  })
  .contract(userSchema)
  .data()
// user 👉 { id: number, ... }

// Works with all HTTP methods
const newUser = await api.post('/users', userData).contract(userSchema).data()
// newUser 👉 Fully typed user object

const updatedUser = await api
  .put('/users/:id', userData, { pathParams: { id: '123' } })
  .contract(userSchema)
  .data()
// updatedUser 👉 Fully typed user object

// Run the request and intentionally ignore response data
await api.delete('/users/:id', { pathParams: { id: '123' } }).void()
```

## ➡️ Design Trade-Offs

1000fetches is intentionally small, but it is not just a thin `fetch` alias. It focuses on the features that tend to become repetitive in application code:

| Capability            | What 1000fetches Provides                                                                           |
| --------------------- | --------------------------------------------------------------------------------------------------- |
| **TypeScript**        | Schema-inferred response types and typed path parameters                                            |
| **Path Params**       | Compile-time and runtime checks for `:param` placeholders                                           |
| **Schema Validation** | Standard Schema support for Zod, Valibot, ArkType, and more                                         |
| **Retry Logic**       | Opt-in retry policy with backoff, jitter, and `Retry-After`                                         |
| **Error Handling**    | Branded structured errors with guard predicates for HTTP, network, timeout, and validation failures |
| **Dynamic Defaults**  | Per-request headers, params, timeout, retry, and fetch options                                      |
| **Middleware**        | Request and response middleware with typed context                                                  |
| **Tree Shaking**      | Side-effect-free ESM/CJS builds                                                                     |

---

## 📄 License

MIT License - see [LICENSE](./LICENSE) for details.

---

<div align="center">

**Built for developers who believe type safety shouldn't be optional.**
**Because your backend deserves skepticism.**

</div>

<!-- Links -->

[zod]: https://zod.dev/
[valibot]: https://valibot.dev/
[arktype]: https://arktype.dev/
[standard-schema]: https://github.com/standard-schema/standard-schema
