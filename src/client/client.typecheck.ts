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

jsonClient.head('/users')

// @ts-expect-error the head builder cannot carry a body
jsonClient.head('/users', { body: { name: 'Ada' } })

// @ts-expect-error the get builder cannot carry a body
jsonClient.get('/users', { body: { name: 'Ada' } })

jsonClient.request('/users')
