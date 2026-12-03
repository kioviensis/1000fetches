import { InvalidBaseUrlError } from '../errors'
import type { RequestParamsType, SerializeParams } from '../types'
import { serializeQueryParams } from './serialization'

export function validateAndNormalizeBaseUrl(baseUrl?: string): string {
  if (!baseUrl) {
    return ''
  }

  if (baseUrl.includes('?') || baseUrl.includes('#')) {
    throw new InvalidBaseUrlError(
      `Invalid baseUrl: "${baseUrl}". Must not contain a query string or hash fragment.`,
      baseUrl
    )
  }

  if (baseUrl.startsWith('//')) {
    throw new InvalidBaseUrlError(
      `Invalid baseUrl: "${baseUrl}". Scheme-relative URLs are not supported.`,
      baseUrl
    )
  }

  if (baseUrl.startsWith('/')) {
    return baseUrl.replace(/\/$/, '')
  }

  try {
    new URL(baseUrl)
  } catch {
    throw new InvalidBaseUrlError(
      `Invalid baseUrl: "${baseUrl}". Must be a valid absolute URL or relative path starting with "/".`,
      baseUrl
    )
  }

  return baseUrl.endsWith('/') ? baseUrl.slice(0, -1) : baseUrl
}

export function constructUrl(baseUrl: string, requestUrl: string): string {
  if (isSchemeRelativeOrSchemeOnly(requestUrl)) {
    throw new InvalidBaseUrlError(
      `Request URL "${requestUrl}" must not be scheme-relative or scheme-only.`,
      requestUrl
    )
  }

  if (isAbsoluteUrl(requestUrl)) {
    return requestUrl
  }

  return isAbsoluteUrl(baseUrl)
    ? constructAbsoluteUrl(baseUrl, requestUrl)
    : constructRelativeUrl(baseUrl, requestUrl)
}

export function appendQueryString(url: string, queryString: string): string {
  const normalizedQuery = queryString.startsWith('?')
    ? queryString.slice(1)
    : queryString

  if (!normalizedQuery) {
    return url
  }

  const { path, search, hash } = splitUrl(url)
  const nextSearch = search
    ? `${search}&${normalizedQuery}`
    : `?${normalizedQuery}`

  return `${path}${nextSearch}${hash}`
}

export function buildFinalRequestUrl({
  baseUrl,
  requestUrl,
  params,
  serializeParams,
  method,
  usesNativeFetch,
}: {
  baseUrl: string
  requestUrl: string
  params?: RequestParamsType
  serializeParams?: SerializeParams
  method: string
  usesNativeFetch: boolean
}): string {
  const joinedUrl = baseUrl ? constructUrl(baseUrl, requestUrl) : requestUrl
  const finalUrl = appendRequestQueryParams({
    url: joinedUrl,
    params,
    serializeParams,
    context: { method, url: joinedUrl },
  })

  assertRequestUrlSupported(finalUrl, usesNativeFetch)

  return finalUrl
}

function appendRequestQueryParams({
  url,
  params,
  serializeParams,
  context,
}: {
  url: string
  params?: RequestParamsType
  serializeParams?: SerializeParams
  context?: { method?: string; url?: string }
}): string {
  if (!params) {
    return url
  }

  const queryString = serializeParams
    ? serializeParams(params)
    : serializeQueryParams(params, context)

  return queryString ? appendQueryString(url, queryString) : url
}

export function assertRequestUrlSupported(
  url: string,
  usesNativeFetch: boolean
): void {
  if (isSchemeRelativeOrSchemeOnly(url)) {
    throw new InvalidBaseUrlError(
      `Request URL "${url}" must not be scheme-relative or scheme-only.`,
      url
    )
  }

  if (!usesNativeFetch || isAbsoluteUrl(url) || supportsRelativeRequestUrls()) {
    return
  }

  throw new InvalidBaseUrlError(
    `Relative request URL "${url}" requires an absolute baseUrl in non-browser environments. Pass an absolute baseUrl or use a custom fetch implementation.`,
    url
  )
}

function constructAbsoluteUrl(baseUrl: string, requestUrl: string): string {
  const baseUrlObj = new URL(baseUrl)
  const basePath = baseUrlObj.pathname.replace(/\/$/, '')
  const { path, search, hash } = splitUrl(requestUrl)

  if (path.startsWith('/')) {
    baseUrlObj.pathname = basePath + path
  } else if (path) {
    baseUrlObj.pathname = basePath + '/' + path
  }

  if (search) {
    baseUrlObj.search = mergeSearch(baseUrlObj.search, search)
  }

  if (hash) {
    baseUrlObj.hash = hash
  }

  return baseUrlObj.toString()
}

function constructRelativeUrl(baseUrl: string, requestUrl: string): string {
  const {
    path: basePath,
    search: baseSearch,
    hash: baseHash,
  } = splitUrl(baseUrl)
  const {
    path: requestPath,
    search: requestSearch,
    hash: requestHash,
  } = splitUrl(requestUrl)

  const pathname = requestPath
    ? joinPathSegments(basePath, requestPath)
    : basePath || requestPath

  return `${pathname}${mergeSearch(baseSearch, requestSearch)}${
    requestHash || baseHash
  }`
}

function splitUrl(url: string): {
  path: string
  search: string
  hash: string
} {
  const hashIndex = url.indexOf('#')
  const hash = hashIndex === -1 ? '' : url.slice(hashIndex)
  const withoutHash = hashIndex === -1 ? url : url.slice(0, hashIndex)
  const searchIndex = withoutHash.indexOf('?')

  return {
    path: searchIndex === -1 ? withoutHash : withoutHash.slice(0, searchIndex),
    search: searchIndex === -1 ? '' : withoutHash.slice(searchIndex),
    hash,
  }
}

function mergeSearch(baseSearch: string, requestSearch: string): string {
  if (!baseSearch) {
    return requestSearch
  }

  if (!requestSearch) {
    return baseSearch
  }

  return `${baseSearch}&${requestSearch.slice(1)}`
}

function joinPathSegments(basePath: string, requestPath: string): string {
  if (!basePath) {
    return requestPath.startsWith('/') ? requestPath : `/${requestPath}`
  }

  if (!requestPath) {
    return basePath
  }

  return requestPath.startsWith('/')
    ? `${basePath}${requestPath}`
    : `${basePath}/${requestPath}`
}

// A scheme with no // (e.g. mailto:) is not fetchable relative to baseUrl; treat it as non-relative so it rejects, matching isAbsoluteUrl's // requirement.
function isSchemeRelativeOrSchemeOnly(url: string): boolean {
  return url.startsWith('//') || /^[a-zA-Z][a-zA-Z\d+\-.]*:(?!\/\/)/.test(url)
}

export function isAbsoluteUrl(url: string): boolean {
  return /^[a-zA-Z][a-zA-Z\d+\-.]*:\/\//.test(url)
}

function supportsRelativeRequestUrls(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.location !== 'undefined' &&
    window.location.origin !== 'null'
  )
}
