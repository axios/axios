# API reference

Below is a list of all the available functions and classes in the axios package. These functions may be used and imported in your project. All of these functions and classes are protected by our renewed promise to follow semantic versioning. This means that you can rely on these functions and classes to remain stable and unchanged in future releases unless a major version change is made.

## Instance

The `axios` instance is the main object that you will use to make HTTP requests. It is a factory function that creates a new instance of the `Axios` class. The `axios` instance has a number of methods that you can use to make HTTP requests. These methods are documented in the [Request aliases section](/pages/advanced/request-method-aliases) of the documentation.

## TypeScript request types

The public request types use separate generics for request data and query params:

```ts
AxiosRequestConfig<D = any, P = any>
RawAxiosRequestConfig<D = any, P = any>
InternalAxiosRequestConfig<D = any, P = any>
AxiosDefaults<D = any, P = any>
CreateAxiosDefaults<D = any, P = any>

AxiosResponse<T = any, D = any, H = {}, P = any>
AxiosPromise<T = any, D = any, P = any>
AxiosError<T = unknown, D = any, P = any>
CanceledError<T, D = any, P = any>
```

`D` is the request body type and `P` is the query params type. `AxiosResponse`, `AxiosPromise`, errors, defaults, callable instances, request aliases, adapters, and `mergeConfig()` preserve both on the request config. Custom params serializers receive the same `P`.

Request methods use the generic order `<T, R, D, P>`, with `P` added last so existing explicit generic arguments remain compatible. When no custom response type `R` is supplied, the resolved `AxiosResponse` keeps `D` and `P` on `response.config`; an explicitly supplied `R` continues to control the resolved value. All request-data and params generics default to `any` for backward compatibility.

## Classes

### `Axios`

The `Axios` class is the main class that you will use to make HTTP requests. It is a factory function that creates a new instance of the `Axios` class. The `Axios` class has a number of methods that you can use to make HTTP requests. These methods are documented in the [Request aliases section](/pages/advanced/request-method-aliases) of the documentation.

#### `constructor`

Creates a new instance of the `Axios` class. The constructor takes an optional configuration object as an argument.

```ts
constructor(instanceConfig?: AxiosRequestConfig);
```

#### `request`

Handles request invocation and response resolution. This is the main method that you will use to make HTTP requests. It takes a configuration object as an argument and returns a promise that resolves to the response object.

```ts
request<T, R, D, P>(config: AxiosRequestConfig<D, P>): Promise<R>;
```

### `CancelToken` <Badge type="danger" text="Deprecated in favour of AbortController" />

The `CancelToken` class was based on the `tc39/proposal-cancelable-promises` proposal. It was used to create a token that could be used to cancel an HTTP request. The `CancelToken` class is now deprecated in favour of the `AbortController` API.

As of version 0.22.0, the `CancelToken` class is deprecated and will be removed in a future release. It is recommended that you use the `AbortController` API instead.

The class is exported mainly for backwards compatibility and will be removed in a future release. We strongly discourage its use in new projects; the legacy interop helpers below are listed only for existing code.

The legacy methods remain typed for existing integrations:

```ts
subscribe(listener: (cancel: Cancel | any) => void): void;
unsubscribe(listener: (cancel: Cancel | any) => void): void;
toAbortSignal(): AbortSignal;
```

## Functions

### `AxiosError`

The `AxiosError` class is an error class that is thrown when an HTTP request fails. It extends the `Error` class and adds additional properties to the error object.

#### `constructor`

Creates a new instance of the `AxiosError` class. The constructor takes an optional message, code, config, request, and response as arguments.

```ts
constructor(message?: string, code?: string, config?: InternalAxiosRequestConfig<D, P>, request?: any, response?: AxiosResponse<T, D, {}, P>);
```

#### `properties`

The `AxiosError` class provides the following properties:

```ts
// Config instance.
config?: InternalAxiosRequestConfig<D, P>;

// Error code.
code?: string;

// Request instance.
request?: any;

// Response instance.
response?: AxiosResponse<T, D, {}, P>;

// Boolean indicating if the error is an `AxiosError`.
isAxiosError: boolean;

// Error status code.
status?: number;

// Helper method to convert the error to a JSON object.
// Includes `stack`, which can contain a wrapped `Caused by:` section.
toJSON: () => object;

// Error cause: the original error wrapped by `AxiosError.from()`.
cause?: Error;
```

When `AxiosError.from()` wraps an error with a usable stack, `stack` also includes that stack after a `Caused by:` line. `cause` remains the supported programmatic link to the original error. See [Wrapped error stacks](/pages/advanced/error-handling#wrapped-error-stacks).

### `AxiosHeaders`

The `AxiosHeaders` class is a utility class that is used to manage HTTP headers. It provides methods for manipulating headers, such as adding, removing, and getting headers.

Only the main methods are documented here. For a full list of methods, please refer to the type declaration file.

#### `constructor`

Creates a new instance of the `AxiosHeaders` class. The constructor takes an optional headers object as an argument.

```ts
constructor(headers?: RawAxiosHeaders | AxiosHeaders | string);
```

#### `set`

Adds a header to the headers object.
Empty or whitespace-only header names are ignored.

```ts
set(headerName?: string, value?: AxiosHeaderValue, rewrite?: boolean | AxiosHeaderMatcher): AxiosHeaders;
set(headers?: RawAxiosHeaders | AxiosHeaders | string, rewrite?: boolean): AxiosHeaders;
set(headers?: Iterable<[string, AxiosHeaderValue]>, rewrite?: boolean): AxiosHeaders;
```

#### `get`

Gets a header from the headers object.

```ts
get(headerName: string, parser: typeof AxiosHeaders.parseParameters): AxiosHeaderParameters;
get(headerName: string, parser: RegExp): RegExpExecArray | null;
get(headerName: string, matcher?: true | AxiosHeaderParser): AxiosHeaderValue;
```

Pass `AxiosHeaders.parseParameters` to parse normalized HTTP parameters into a hardened null-prototype map:

```js
const headers = new AxiosHeaders({
  "Content-Type": 'multipart/form-data; boundary="a,b"',
});

console.log({
  ...headers.get("Content-Type", AxiosHeaders.parseParameters),
});
// { boundary: "a,b" }
```

Parameter names are case-insensitive. The parser removes quoted-string delimiters, decodes escaped quotes and backslashes, preserves commas and semicolons inside quoted values, and trims only RFC optional whitespace around unquoted values. It omits `__proto__`, `constructor`, and `prototype`. `get(name, true)` remains the legacy tokenizer.

#### `has`

Checks if a header exists in the headers object.

```ts
has(header: string, matcher?: AxiosHeaderMatcher): boolean;
```

#### `delete`

Removes a header from the headers object.

```ts
delete(header: string | string[], matcher?: AxiosHeaderMatcher): boolean;
```

#### `clear`

Removes all headers from the headers object.

```ts
clear(matcher?: AxiosHeaderMatcher): boolean;
```

#### `normalize`

Normalizes the headers object.

```ts
normalize(format: boolean): AxiosHeaders;
```

#### `concat`

Concatenates headers objects.

```ts
concat(...targets: Array<AxiosHeaders | RawAxiosHeaders | string | undefined | null>): AxiosHeaders;
```

#### `toJSON`

Converts the headers object to a JSON object.

```ts
toJSON(asStrings: true): Record<string, string>;
toJSON(asStrings?: false): Record<string, string | string[]>;
```

#### `toString`

Returns the headers as a CRLF-free HTTP header block, one `name: value` pair per line.

```ts
toString(): string;
```

### `CanceledError` <Badge type="tip" text="Extended AxiosError" />

The `CanceledError` class is an error class that is thrown when an HTTP request is canceled. It extends the `AxiosError` class.

```ts
constructor(message?: string, config?: InternalAxiosRequestConfig<D, P>, request?: any);
__CANCEL__?: boolean;
```

### `Cancel` <Badge type="tip" text="Alias for CanceledError" />

The `Cancel` class is an alias for the `CanceledError` class. It is exported for backwards compatibility and will be removed in a future release.

```ts
Cancel: typeof CanceledError;
```

### `isCancel`

A function that checks if an error is a `CanceledError`. Useful for distinguishing intentional cancellations from unexpected errors.

```ts
isCancel<T = any, D = any, P = any>(value: any): value is CanceledError<T, D, P>;
```

```js
import axios from 'axios';

const controller = new AbortController();

axios.get('/api/data', { signal: controller.signal }).catch((error) => {
  if (axios.isCancel(error)) {
    console.log('Request was cancelled:', error.message);
  } else {
    console.error('Unexpected error:', error);
  }
});

controller.abort('User navigated away');
```

### `isAxiosError`

A function that checks if an error is an `AxiosError`. Use this in `catch` blocks to safely access axios-specific error properties like `error.response` and `error.config`.

```ts
isAxiosError(value: any): value is AxiosError;
```

```js
import axios from 'axios';

try {
  await axios.get('/api/resource');
} catch (error) {
  if (axios.isAxiosError(error)) {
    // error.response, error.config, error.code are all available
    console.error('HTTP error', error.response?.status, error.message);
  } else {
    // A non-axios error (e.g. a programming mistake)
    throw error;
  }
}
```

### `all` <Badge type="danger" text="Deprecated in favour of Promise.all" />

The `all` function is a utility function that takes an array of promises and returns a single promise that resolves when all of the promises in the array have resolved. The `all` function is now deprecated in favour of the `Promise.all` method. It is recommended that you use the `Promise.all` method instead.

As of version 0.22.0, the `all` function is deprecated and will be removed in a future release. It is recommended that you use the `Promise.all` method instead.

### `spread`

The `spread` function is a utility function that can be used to spread an array of arguments into a function call. This is useful when you have an array of arguments that you want to pass to a function that takes multiple arguments.

```ts
spread<T, R>(callback: (...args: T[]) => R): (array: T[]) => R;
```

### `toFormData`

Converts a plain JavaScript object (or a nested one) to a `FormData` instance. Useful when you want to programmatically build multipart form data from an object.

```ts
toFormData(sourceObj: object, formData?: FormData, options?: FormSerializerOptions): FormData;
```

```js
import { toFormData } from 'axios';

const data = { name: 'Jay', avatar: fileBlob };
const form = toFormData(data);
// form is now a FormData instance ready to post
await axios.post('/api/users', form);
```

### `formToJSON`

Converts a `FormData` instance back to a plain JavaScript object. Useful for reading form data in a structured format.

Only dot notation and bracket notation are structural: `.`, `[`, and `]` split paths, while `-`, spaces, `+`, `*`, and `&` stay in literal keys. `foo.bar` and `foo[bar]` create nested objects, and `foo[]` creates an array.

```ts
formToJSON(form: FormData): object;
```

```js
import { formToJSON } from 'axios';

const form = new FormData();
form.append('user-name', 'johndoe');
form.append('user.name', 'john');

const obj = formToJSON(form);
console.log(obj);
// { "user-name": "johndoe", user: { name: "john" } }
```

### `getAdapter`

Resolves and returns an adapter function by name or by passing an array of candidate names. axios uses this internally to select the best available adapter for the current environment.

```ts
getAdapter(
  adapters: AxiosAdapterConfig | AxiosAdapterConfig[] | undefined,
  config?: AxiosRequestConfig
): AxiosAdapter;
```

`adapters` can be an adapter name, an adapter function, or an array of either. The optional `config` is passed to the adapter getters. The built-in `fetch` adapter reads `env.fetch`, `env.Request`, `env.Response`, and `env.Blob` from it, and uses the global implementation for each one that `config.env` does not set, or for all of them when `config` is omitted. Other request fields are not used while resolving the built-in `fetch` adapter; they take effect when the returned adapter is called with a request config. Custom adapter getters may inspect any forwarded field. The declaration accepts `undefined`, but at runtime `undefined` and unknown adapter names throw an `AxiosError` (`Unknown adapter`).

```js
import { getAdapter } from 'axios';

// Get the fetch adapter explicitly
const fetchAdapter = getAdapter('fetch');

// Get the best available adapter from a priority list
const adapter = getAdapter(['fetch', 'xhr', 'http']);

// Get a fetch adapter bound to a custom fetch implementation
const customFetchAdapter = getAdapter('fetch', { env: { fetch: customFetch } });
```

::: tip
axios creates and caches a fetch adapter for each distinct combination of `env.fetch`, `env.Request`, `env.Response`, and `env.Blob`, so reuse the same `customFetch` reference instead of passing a new function on every call.
:::

### `mergeConfig`

Merges two axios config objects together, applying the same deep-merge strategy that axios uses internally when combining defaults with per-request options. Later values take precedence.

```ts
mergeConfig<D = any, P = any>(
  config1: AxiosRequestConfig<D, P>,
  config2: AxiosRequestConfig<D, P>
): AxiosRequestConfig<D, P>;
```

```js
import { mergeConfig } from 'axios';

const base = { baseURL: 'https://api.example.com', timeout: 5000 };
const override = { timeout: 10000, headers: { 'X-Custom': 'value' } };

const merged = mergeConfig(base, override);
// { baseURL: "https://api.example.com", timeout: 10000, headers: { "X-Custom": "value" } }
```

## Constants

### `HttpStatusCode`

An object that contains a list of HTTP status codes as named constants. Use this to write readable conditionals instead of bare numbers.

```js
import axios, { HttpStatusCode } from 'axios';

try {
  const response = await axios.get('/api/resource');
} catch (error) {
  if (axios.isAxiosError(error)) {
    if (error.response?.status === HttpStatusCode.NotFound) {
      console.error('Resource not found');
    } else if (error.response?.status === HttpStatusCode.Unauthorized) {
      console.error('Authentication required');
    }
  }
}
```

For statuses 413 and 422, prefer the RFC 9110 names `ContentTooLarge` and `UnprocessableContent`:

```js
if (error.response?.status === HttpStatusCode.ContentTooLarge) {
  console.error('Upload is too large'); // 413
} else if (error.response?.status === HttpStatusCode.UnprocessableContent) {
  console.error('Validation failed'); // 422
}
```

The older names `PayloadTooLarge` and `UnprocessableEntity` remain available as deprecated aliases throughout v1.x. Numeric reverse lookups still return the legacy names for backward compatibility, so `HttpStatusCode[413]` is `'PayloadTooLarge'` and `HttpStatusCode[422]` is `'UnprocessableEntity'`.

## Miscellaneous

### `VERSION`

The current version of the `axios` package. This is a string that represents the version number of the package. It is updated with each release of the package.
