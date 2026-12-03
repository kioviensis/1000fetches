# Path Params And URLs

Use path params for templated URL segments. Do not interpolate path params manually.

```ts
await api.get('/users/:userId/projects/:projectId', {
  pathParams: { userId, projectId },
})
```

Use `params` for query string values.

```ts
await api.get('/search', {
  params: {
    q: query,
    page,
    tags,
  },
})
```

`NaN` and `Infinity` param values throw `SerializationError` naming the key. Path templates interpolate only the path part — colon params in a query string stay verbatim. Inherited keys (prototype chain) do not interpolate; non-finite and `'.'`/`'..'` path values throw `PathParameterError`.

Request URLs that are scheme-relative (`//host/x`) or scheme-only (`data:...`) throw `InvalidBaseUrlError`. `baseUrl` also rejects `//`, `?`, and `#` values.

For Node native `fetch`, provide an absolute `baseUrl` unless using a custom fetch implementation that supports relative URLs.

```ts
const api = createHttpClient({
  baseUrl: 'https://api.example.com',
})
```

Root-relative base URLs are useful in browser apps:

```ts
const api = createHttpClient({
  baseUrl: '/api',
})
```

Use `serializeParams` only when the default `URLSearchParams` behavior does not match the target API.
