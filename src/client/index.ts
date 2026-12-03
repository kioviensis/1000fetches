import type { HttpClientConfig } from '../core'
import { createHttpRequest } from '../core'
import {
  createContractRequestOptions,
  validateResponseContractShape,
  validateResponsePromiseWithContract,
} from '../contract'
import { InvalidContractError } from '../errors'
import { assertValidTimeout } from '../request/abort'
import { validateAndNormalizeBaseUrl } from '../request/url'
import { createSchemaValidator } from '../schema'
import type { SchemaValidator } from '../schema'
import type {
  ContractableResponse,
  EnforcedPathParamsOptions,
  HttpMethod,
  ExtractableResponse,
  HttpRequestOptions,
  InferContractSuccess,
  RequestParamsType,
  ResponseContract,
  ResponseType,
} from '../types'
import type {
  AssertSupportedPath,
  HasRequiredParams,
  RequirePathParams,
} from '../utils'

interface ForbiddenBodyError {
  readonly __error: 'GET/HEAD requests cannot carry a body; use post/put/patch or request(url, { method: "POST" })'
}

interface UnsupportedPathPattern {
  readonly __error: 'Optional path params are supported only at the end of the path'
}

type BodylessPathParamsOptions<
  TParams extends RequestParamsType,
  Path extends string,
> = Omit<EnforcedPathParamsOptions<never, TParams, Path>, 'body'> & {
  body?: ForbiddenBodyError
}

type PathOptionsArgs<Path extends string, TOptions> = [
  AssertSupportedPath<Path>,
] extends [never]
  ? [options: UnsupportedPathPattern]
  : HasRequiredParams<AssertSupportedPath<Path>> extends true
    ? [options: TOptions]
    : [options?: TOptions]

type MethodScopedRequestOptions<
  TMethod extends HttpMethod,
  TBody,
  TParams extends RequestParamsType,
> = Omit<HttpRequestOptions<TBody, TParams>, 'method' | 'body'> & {
  method?: TMethod
  body?: Uppercase<TMethod> extends 'GET' | 'HEAD' ? ForbiddenBodyError : TBody
}

type EnforcedHttpRequestOptions<
  TMethod extends HttpMethod,
  TBody,
  TParams extends RequestParamsType,
  Path extends string,
> = RequirePathParams<
  AssertSupportedPath<Path>,
  string extends Path
    ? MethodScopedRequestOptions<TMethod, TBody, TParams>
    : Omit<MethodScopedRequestOptions<TMethod, TBody, TParams>, 'pathParams'>
>

function createExtractableResponse<T>(
  promise: Promise<ResponseType<T>>
): ExtractableResponse<T> {
  const extractable = promise as ExtractableResponse<T>
  extractable.data = async () => (await promise).data
  extractable.void = async () => {
    await promise
  }
  return extractable
}

/**
 * Creates a chainable response that allows adding contract validation and extracting data
 */
function createContractableResponse<
  Path extends string,
  TResponse,
  TSerializedBody,
  TBody extends TSerializedBody,
  TParams extends RequestParamsType,
>(
  url: Path,
  options: HttpRequestOptions<TBody, TParams>,
  requestHandler: ReturnType<typeof createHttpRequest<TSerializedBody>>,
  schemaValidator: SchemaValidator
): ContractableResponse<TResponse> {
  let transportPromise: Promise<ResponseType<unknown>> | undefined
  let baseStartError: unknown

  const startTransport = (
    requestOptions: HttpRequestOptions<TBody, TParams>
  ) => {
    transportPromise ??= requestHandler<Path, unknown, TBody, TParams>(
      url,
      requestOptions
    )
    return transportPromise
  }

  const basePromise = new Promise<ResponseType<TResponse>>(
    (resolve, reject) => {
      queueMicrotask(() => {
        if (baseStartError !== undefined) {
          reject(baseStartError)
          return
        }

        startTransport(options).then(
          response => resolve(response as ResponseType<TResponse>),
          reject
        )
      })
    }
  )

  void basePromise.catch(() => undefined)

  const baseResponse = createExtractableResponse(
    basePromise
  ) as ContractableResponse<TResponse>

  baseResponse.contract = <C extends ResponseContract>(
    contract: C
  ): ExtractableResponse<InferContractSuccess<C>> => {
    try {
      validateResponseContractShape(contract)
      baseStartError = undefined

      if (transportPromise !== undefined) {
        throw new InvalidContractError(
          'Cannot attach a response contract after the request has started',
          contract
        )
      }

      const contractOptions = createContractRequestOptions(options, contract)
      const responsePromise = startTransport(contractOptions)

      return createExtractableResponse(
        validateResponsePromiseWithContract(
          contract,
          responsePromise,
          schemaValidator
        )
      )
    } catch (error) {
      if (transportPromise === undefined) {
        baseStartError = error
      }

      return createExtractableResponse(Promise.reject(error))
    }
  }

  return baseResponse
}

/**
 * Creates a complete HTTP client with method builders
 */
export function createHttpClient<TSerializedBody = unknown>(
  config: HttpClientConfig<TSerializedBody> = {}
) {
  if (config.timeout !== undefined) {
    assertValidTimeout(config.timeout)
  }

  const validatedConfig: HttpClientConfig<TSerializedBody> = {
    ...config,
    baseUrl: validateAndNormalizeBaseUrl(config.baseUrl),
  }

  const requestHandler = createHttpRequest<TSerializedBody>(validatedConfig)
  const schemaValidator = config.schemaValidator ?? createSchemaValidator()

  function get<
    Path extends string = string,
    TParams extends RequestParamsType = RequestParamsType,
  >(
    url: Path,
    ...args: PathOptionsArgs<Path, BodylessPathParamsOptions<TParams, Path>>
  ) {
    return createContractableResponse<
      Path,
      unknown,
      TSerializedBody,
      never,
      TParams
    >(
      url,
      {
        ...(args[0] ?? {}),
        method: 'GET',
      } as HttpRequestOptions<never, TParams>,
      requestHandler,
      schemaValidator
    )
  }

  function createBodyMethod(method: 'POST' | 'PUT' | 'PATCH') {
    return <
      Path extends string = string,
      TBody extends TSerializedBody = TSerializedBody,
      TParams extends RequestParamsType = RequestParamsType,
    >(
      url: Path,
      body?: TBody,
      ...args: PathOptionsArgs<
        Path,
        EnforcedPathParamsOptions<TBody, TParams, Path>
      >
    ) =>
      createContractableResponse<
        Path,
        unknown,
        TSerializedBody,
        TBody,
        TParams
      >(
        url,
        {
          ...(args[0] ?? {}),
          method,
          body,
        },
        requestHandler,
        schemaValidator
      )
  }

  return {
    get,

    head: <
      Path extends string = string,
      TParams extends RequestParamsType = RequestParamsType,
    >(
      url: Path,
      ...args: PathOptionsArgs<Path, BodylessPathParamsOptions<TParams, Path>>
    ) =>
      createContractableResponse<
        Path,
        unknown,
        TSerializedBody,
        never,
        TParams
      >(
        url,
        {
          ...(args[0] ?? {}),
          method: 'HEAD',
        } as HttpRequestOptions<never, TParams>,
        requestHandler,
        schemaValidator
      ),

    post: createBodyMethod('POST'),

    put: createBodyMethod('PUT'),

    patch: createBodyMethod('PATCH'),

    delete: <
      Path extends string = string,
      TParams extends RequestParamsType = RequestParamsType,
    >(
      url: Path,
      ...args: PathOptionsArgs<Path, BodylessPathParamsOptions<TParams, Path>>
    ) =>
      createContractableResponse<
        Path,
        unknown,
        TSerializedBody,
        never,
        TParams
      >(
        url,
        {
          ...(args[0] ?? {}),
          method: 'DELETE',
        } as HttpRequestOptions<never, TParams>,
        requestHandler,
        schemaValidator
      ),

    /**
     * Generic request method for custom HTTP methods and full control
     */
    request: <
      Path extends string = string,
      TBody extends TSerializedBody = TSerializedBody,
      TParams extends RequestParamsType = RequestParamsType,
      TMethod extends HttpMethod = 'GET',
    >(
      url: Path,
      ...args: PathOptionsArgs<
        Path,
        EnforcedHttpRequestOptions<TMethod, TBody, TParams, Path>
      >
    ) =>
      createContractableResponse<
        Path,
        unknown,
        TSerializedBody,
        TBody,
        TParams
      >(
        url,
        (args[0] as HttpRequestOptions<TBody, TParams>) ?? {},
        requestHandler,
        schemaValidator
      ),
  }
}

export type HttpClient = ReturnType<typeof createHttpClient>
