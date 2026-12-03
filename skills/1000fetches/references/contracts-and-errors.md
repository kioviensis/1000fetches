# Contracts And Errors

Use `.contract()` when response data should be validated at runtime and inferred at compile time. Pass Standard Schema-compatible schemas such as Zod, Valibot, or ArkType schemas. The contract machinery loads on first use — a client that never calls `.contract()` never loads the contract chunk, though a bundler consuming the CJS build may inline it (the transport starts only after the chunk has patched request options, so contract success-status classification is unaffected).

```ts
import { z } from 'zod'

const UserSchema = z.object({ id: z.string(), name: z.string() })

const user = await api
  .get('/users/:id', { pathParams: { id } })
  .contract(UserSchema)
  .data()
```

Use status-specific contracts for APIs with known success or error shapes.

```ts
await api.post('/transactions', input).contract({
  success: {
    default: TransactionSchema,
    202: AcceptedSchema,
  },
  error: {
    default: ApiErrorSchema,
    409: ConflictSchema,
  },
})
```

Status map keys must be concrete HTTP status codes or `default`. Success
status maps accept concrete `2xx` and `3xx` status codes, such as `202` or
`304`. Error status maps accept concrete `4xx` and `5xx` status codes, such as
`400` or `409`. Do not use range keys such as `2xx`, `4xx`, or `5xx`. Note:
a success-map `default` only rescues responses matched by a success validator
installed from a concrete key — to rescue a status such as `304`, declare it
with its own integer key.

Handle specific errors with the exported guard predicates instead of `instanceof`: every error class is branded with `Symbol.for`, and the guards work in mixed CJS/ESM installs where `instanceof` fails. Available guards: `isHttpError`, `isNetworkError`, `isTimeoutError`, `isAbortError`, `isSerializationError`, `isSchemaValidationError` (also accepts `ContractValidationError`), `isContractValidationError`, `isInvalidContractError`, `isPathParameterError`, `isMiddlewareError`, `isInvalidSchemaError`, `isAsyncSchemaValidationError`, `isInvalidBaseUrlError`, `isInvalidTimeoutError`, and `isInvalidRetryConfigError`. The umbrella guard `isClientError` matches every library error, including classes added later.

```ts
try {
  return await api
    .get('/users/:id', { pathParams: { id } })
    .contract(UserSchema)
    .data()
} catch (error) {
  if (isHttpError(error) && error.status === 404) {
    return null
  }

  throw error
}
```

Errors carry context: `NetworkError` has `.method` and `.url`; `TimeoutError` has `.method`, `.url`, and `.timeoutMs`; `AbortError` keeps the caller's abort reason in `.reason`; `SerializationError` carries status, method, URL, response type, and a `stage` of `'query'`, `'body'`, or `'response'`. A request deadline never converts a caller abort into a timeout.

Prefer `.data()` when the caller only needs the parsed body. Use `.void()` for endpoints where a successful response body should be ignored. Keep the full response when status, headers, URL, or raw `Response` matters.
