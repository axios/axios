import axios = require('axios');

const utf8AuthConfig: axios.AxiosRequestConfig = {
  auth: { username: 'π', password: 'x' },
  transitional: { encodeBasicAuthUsername: true },
};
const legacyAuthConfig: axios.AxiosRequestConfig = {
  transitional: { encodeBasicAuthUsername: false },
};
const invalidAuthConfig: axios.AxiosRequestConfig = {
  transitional: {
    // @ts-expect-error -- the encoding opt-in only accepts booleans
    encodeBasicAuthUsername: 'true',
  },
};

const headers = new axios.AxiosHeaders();
const iterableHeaders: Iterable<[string, axios.AxiosHeaderValue]> = [['x-test', 'ok']];
headers.set(iterableHeaders);
const serializedHeaders: string = headers.toString();
const parsedParameters: axios.AxiosHeaderParameters = axios.AxiosHeaders.parseParameters(
  'multipart/form-data; boundary="test"'
);
headers.set('content-type', 'multipart/form-data; boundary="test"');
const parsedHeaderParameters: axios.AxiosHeaderParameters = headers.get(
  'content-type',
  axios.AxiosHeaders.parseParameters
);

const encodingHeaders = new axios.AxiosHeaders();
encodingHeaders.setContentEncoding('gzip');
encodingHeaders.setAcceptEncoding('gzip, br');
const contentEncodingValue: axios.AxiosHeaderValue = encodingHeaders.getContentEncoding();
const contentEncodingTokens: axios.AxiosHeaderValue = encodingHeaders.getContentEncoding(true);
const contentEncodingMatch: RegExpExecArray | null = encodingHeaders.getContentEncoding(/gzip/);
const contentEncodingParameters: axios.AxiosHeaderParameters = encodingHeaders.getContentEncoding(
  axios.AxiosHeaders.parseParameters
);
const acceptEncodingParameters: axios.AxiosHeaderParameters = encodingHeaders.getAcceptEncoding(
  axios.AxiosHeaders.parseParameters
);
// @ts-expect-error -- getContentEncoding rejects string matchers, which throw at runtime
encodingHeaders.getContentEncoding('gzip');
const acceptEncodingValue: axios.AxiosHeaderValue = encodingHeaders.getAcceptEncoding();
const acceptEncodingTokens: axios.AxiosHeaderValue = encodingHeaders.getAcceptEncoding(true);
const acceptEncodingMatch: RegExpExecArray | null = encodingHeaders.getAcceptEncoding(/gzip/);
const hasAcceptEncoding: boolean = encodingHeaders.hasAcceptEncoding('gzip');
// @ts-expect-error -- getAcceptEncoding only accepts a RegExp, true, or a parser function
encodingHeaders.getAcceptEncoding(1);

const contentHeaders = new axios.AxiosHeaders({
  'Content-Type': 'text/plain',
  'Content-Length': '12',
  Accept: 'application/json',
  'User-Agent': 'axios/1.23.0',
  Authorization: 'Bearer token',
});
const contentTypeValue: axios.AxiosHeaderValue = contentHeaders.getContentType();
const contentLengthValue: axios.AxiosHeaderValue = contentHeaders.getContentLength();
const acceptValue: axios.AxiosHeaderValue = contentHeaders.getAccept();
const userAgentValue: axios.AxiosHeaderValue = contentHeaders.getUserAgent();
const authorizationValue: axios.AxiosHeaderValue = contentHeaders.getAuthorization();
const contentTypeMatch: RegExpExecArray | null = contentHeaders.getContentType(/text\/plain/);
const contentLengthMatch: RegExpExecArray | null = contentHeaders.getContentLength(/\d+/);
const acceptMatch: RegExpExecArray | null = contentHeaders.getAccept(/json/);
const userAgentMatch: RegExpExecArray | null = contentHeaders.getUserAgent(/axios/);
const authorizationMatch: RegExpExecArray | null = contentHeaders.getAuthorization(/Bearer/);
// @ts-expect-error -- getContentType() without a parser returns the header value, not a RegExp match
const invalidContentTypeMatch: RegExpExecArray | null = contentHeaders.getContentType();
// @ts-expect-error -- getContentLength() without a parser returns the header value, not a RegExp match
const invalidContentLengthMatch: RegExpExecArray | null = contentHeaders.getContentLength();
// @ts-expect-error -- getAccept() without a parser returns the header value, not a RegExp match
const invalidAcceptMatch: RegExpExecArray | null = contentHeaders.getAccept();
// @ts-expect-error -- getUserAgent() without a parser returns the header value, not a RegExp match
const invalidUserAgentMatch: RegExpExecArray | null = contentHeaders.getUserAgent();
// @ts-expect-error -- getAuthorization() without a parser returns the header value, not a RegExp match
const invalidAuthorizationMatch: RegExpExecArray | null = contentHeaders.getAuthorization();

const source = axios.CancelToken.source();
source.token.subscribe((cancel) => {
  const message: string | undefined = cancel && cancel.message;
  console.log(message);
});
source.token.unsubscribe(() => {});
const signal: AbortSignal = source.token.toAbortSignal();

const cancel = new axios.CanceledError<{ ok: true }>(
  'stop',
  {} as axios.InternalAxiosRequestConfig,
  {}
);
const cancelFlag: boolean | undefined = cancel.__CANCEL__;
const cancelCtor: typeof axios.CanceledError = axios.Cancel;
const cancelFromAlias = new cancelCtor('from alias');

const status = axios.HttpStatusCode.WebServerIsDown;
const unknownErrorStatus = axios.HttpStatusCode.WebServerReturnsAnUnknownError;
const contentTooLargeStatus = axios.HttpStatusCode.ContentTooLarge;
const unprocessableContentStatus = axios.HttpStatusCode.UnprocessableContent;

class CustomBlob {
  constructor(_parts?: any[]) {}
}

const serializerOptions: axios.FormSerializerOptions = {
  maxDepth: 2,
  Blob: CustomBlob,
};

axios.toFormData({ file: new Uint8Array([1]) }, undefined, serializerOptions);

interface SearchBody {
  includeArchived: boolean;
}

interface SearchParams {
  query: string;
  page?: number;
}

const paramsConfig: axios.AxiosRequestConfig<SearchBody, SearchParams> = {
  data: { includeArchived: false },
  params: { query: 'axios', page: 1 },
  paramsSerializer: (params) => {
    const query: string = params.query;
    const page: number | undefined = params.page;
    // @ts-expect-error -- serializer params use the request params type
    const invalidQuery: number = params.query;
    void invalidQuery;
    return `${query}:${page ?? 1}`;
  },
  withXSRFToken: (config) => config.params?.query === 'axios',
};

const customParamsSerializer: axios.CustomParamsSerializer<SearchParams> = (params) => params.query;
const rawParamsConfig: axios.RawAxiosRequestConfig<SearchBody, SearchParams> = paramsConfig;
const internalParamsConfig = {
  ...paramsConfig,
  headers: new axios.AxiosHeaders(),
} as axios.InternalAxiosRequestConfig<SearchBody, SearchParams>;
const paramsResponse = {} as axios.AxiosResponse<unknown, SearchBody, {}, SearchParams>;
const paramsError = {} as axios.AxiosError<unknown, SearchBody, SearchParams>;
declare const paramsPromise: axios.AxiosPromise<unknown, SearchBody, SearchParams>;

const responseDuration: number | undefined = paramsResponse.duration;
const errorResponseDuration: number | undefined = paramsError.response?.duration;
paramsResponse.duration = 25;
paramsResponse.duration = undefined;
// @ts-expect-error -- response duration is numeric when present
paramsResponse.duration = '25';
// Custom adapters can still return a response without timing metadata.
const untimedResponse: axios.AxiosResponse = {
  data: null,
  status: 200,
  statusText: 'OK',
  headers: {},
  config: internalParamsConfig,
};

const internalQuery: string = internalParamsConfig.params!.query;
const responseQuery: string = paramsResponse.config.params!.query;
const errorQuery: string = paramsError.config!.params!.query;

paramsPromise.then((response) => {
  const promiseData: SearchBody | undefined = response.config.data;
  const promiseParams: SearchParams | undefined = response.config.params;
  // @ts-expect-error -- AxiosPromise preserves the request data type
  const invalidPromiseData: { includeArchived: string } | undefined = response.config.data;
  // @ts-expect-error -- AxiosPromise preserves the request params type
  const invalidPromiseParams: { query: number } | undefined = response.config.params;
  void promiseData;
  void promiseParams;
  void invalidPromiseData;
  void invalidPromiseParams;
});

axios.get('/search', paramsConfig).then((response) => {
  const duration: number | undefined = response.duration;
  // @ts-expect-error -- inferred response duration is not a string
  const invalidDuration: string = response.duration;
  void duration;
  void invalidDuration;
  const aliasData: SearchBody | undefined = response.config.data;
  const aliasParams: SearchParams | undefined = response.config.params;
  // @ts-expect-error -- default alias responses preserve the request data type
  const invalidAliasData: { includeArchived: string } | undefined = response.config.data;
  // @ts-expect-error -- default alias responses preserve the request params type
  const invalidAliasParams: { query: number } | undefined = response.config.params;
  void aliasData;
  void aliasParams;
  void invalidAliasData;
  void invalidAliasParams;
});

const legacyParamsConfig: axios.AxiosRequestConfig = {
  params: 'legacy values remain accepted',
  paramsSerializer: (params) => {
    const legacyParams: Record<string, any> = params;
    // @ts-expect-error -- the default serializer input remains a params record, not any
    const legacyParamsNumber: number = params;
    void legacyParamsNumber;
    return String(legacyParams.query);
  },
};

axios.get<unknown, axios.AxiosResponse<unknown>, any, SearchParams>('/search', {
  params: { query: 'axios' },
});

const invalidParamsConfig: axios.AxiosRequestConfig<unknown, SearchParams> = {
  // @ts-expect-error -- params must match the explicit request params type
  params: { query: 1 },
};

axios.get<unknown, axios.AxiosResponse<unknown>, any, SearchParams>('/search', {
  // @ts-expect-error -- request aliases enforce their trailing params type
  params: { query: 1 },
});

const mergedParamsConfig = axios.mergeConfig<SearchBody, SearchParams>(
  rawParamsConfig,
  paramsConfig
);
const mergedQuery: string = mergedParamsConfig.params!.query;

console.log(
  serializedHeaders,
  parsedParameters,
  parsedHeaderParameters,
  signal.aborted,
  cancelFlag,
  cancelFromAlias.message,
  status,
  customParamsSerializer,
  internalQuery,
  responseQuery,
  errorQuery,
  legacyParamsConfig,
  mergedQuery,
  invalidParamsConfig
);
