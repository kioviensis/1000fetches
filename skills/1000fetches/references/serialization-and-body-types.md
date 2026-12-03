# Serialization And Body Types

Without a custom serializer, objects and arrays are JSON stringified and get `content-type: application/json` when no explicit content type is set.

```ts
await api.post('/users', { name: 'Ada' })
```

Native body values such as `FormData`, `URLSearchParams`, `Blob`,
`ArrayBuffer`, `ArrayBufferView`, strings, and `ReadableStream` are passed as
fetch bodies; cross-realm instances are detected via `toString` tags, so
`FormData` from another realm works. `SharedArrayBuffer` and non-serializable
values (for example functions) throw. `GET`/`HEAD` requests with a non-null
body throw `SerializationError` before fetch, and `request()` rejects a
`body` for `GET`/`HEAD` at compile time. Body requests set
`duplex: 'half'` only for `ReadableStream` bodies. `ReadableStream` bodies are
one-shot and are not replayed by built-in retries.

Use `serializeBody` when an API needs a custom wire format. A narrow serializer narrows accepted bodies for write methods.

```ts
const uploadApi = createHttpClient({
  baseUrl: 'https://api.example.com',
  serializeBody: (body: FormData): BodyInit => body,
})

await uploadApi.post('/files', formData)
```

When modifying this library, preserve runtime serializer behavior and add type tests for accepted and rejected body types. Do not weaken normal JSON/object body inference for clients without a custom serializer.

## Response clone cost

Bodied responses are parsed through a `clone()`, so `response.raw` stays
re-readable. Until the raw branch is consumed or cancelled, the tee keeps the
body buffered in memory — for very large responses, read or cancel
`response.raw` promptly after use.
