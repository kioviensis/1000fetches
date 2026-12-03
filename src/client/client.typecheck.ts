import { createHttpClient } from './index'

const jsonClient = createHttpClient()

jsonClient.request('/users', { method: 'POST', body: { name: 'Ada' } })

jsonClient.request('/users', { method: 'DELETE', body: { name: 'Ada' } })

// @ts-expect-error GET requests cannot carry a body
jsonClient.request('/users', { method: 'GET', body: { name: 'Ada' } })

// @ts-expect-error HEAD requests cannot carry a body
jsonClient.request('/users', { method: 'HEAD', body: { name: 'Ada' } })

// @ts-expect-error requests without a method default to GET and cannot carry a body
jsonClient.request('/users', { body: { name: 'Ada' } })

jsonClient.request('/users', { method: 'GET' })

jsonClient.request('/users', { method: 'HEAD' })

jsonClient.request('/users')
