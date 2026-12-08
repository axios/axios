# Header methods <Badge type="tip" text="New" />

With the introduction of the new `AxiosHeaders` class, Axios provides a set of methods to manipulate headers. These methods are used to set, get, and delete headers in a more convenient way than directly manipulating the headers object.

## Constructor `new AxiosHeaders(headers?)`

The `AxiosHeaders` class constructor accepts an optional object with headers to initialize the instance. The headers object can contain any number of headers, and the keys are case-insensitive.

```js
constructor(headers?: RawAxiosHeaders | AxiosHeaders | string);
```

For convenience, you can pass a string with headers separated by a newline character. The headers are then parsed and added to the instance.

```js
const headers = new AxiosHeaders(`
Host: www.bing.com
User-Agent: curl/7.54.0
Accept: */*`);

console.log(headers);

// Object [AxiosHeaders] {
//   host: 'www.bing.com',
//   'user-agent': 'curl/7.54.0',
//   accept: '*/*'
// }
```

## Set

The `set` method is used to set headers on the instance of `AxiosHeaders`. The method can be called with a single header name and value, an object with multiple headers, or a string with headers separated by a newline character. The method also accepts an optional `rewrite` parameter that controls the behaviour of setting the header.

```js
set(headerName, value: AxiosHeaderValue, rewrite?: boolean | AxiosHeaderMatcher);
set(headerName, value, rewrite?: (this: AxiosHeaders, value: string, name: string) => boolean);
set(headers?: RawAxiosHeaders | AxiosHeaders | string, rewrite?: boolean);
set(headers?: Iterable<[string, AxiosHeaderValue]>, rewrite?: boolean);
```

The rewrite argument controls the overwriting behaviour:

- `false` - do not overwrite if header's value is set (is not undefined)
- `undefined` (default) - overwrite the header unless its value is set to false
- `true` - rewrite anyway

The option can also accept a user-defined function that determines whether the value should be overwritten or not. The function receives the current value, header name, and the headers object as arguments.

Empty or whitespace-only header names are ignored.

Iterable key/value pairs, such as a `Map`, are accepted:

```js
const headers = new AxiosHeaders();

headers.set(
  new Map([
    ['X-Trace-Id', 'abc123'],
    ['Accept', 'application/json'],
  ])
);
```

`AxiosHeaders` keeps the case of the first matching key it sees. You can use this to preserve specific header casing by seeding a key with `undefined` and then setting values later. See [Preserving a specific header case](/pages/advanced/headers#preserving-a-specific-header-case).

## Get

The `get` method is used to retrieve the value of a header. The method is called with a header name and an optional parser. Without a parser, it returns the raw header value. Pass `true` to parse the value into key-value pairs, a regular expression to extract part of the value, or a function that receives the value and the header name. When the header is present, any other truthy parser throws a `TypeError`.

```js
get(headerName: string, parser: typeof AxiosHeaders.parseParameters): AxiosHeaderParameters;
get(headerName: string, parser: RegExp): RegExpExecArray | null;
get(headerName: string, matcher?: true | AxiosHeaderParser): AxiosHeaderValue;
```

An example of some of the possible usages of the `get` method is shown below:

```js
const headers = new AxiosHeaders({
  'Content-Type': 'multipart/form-data; boundary=Asrf456BGe4h',
});

console.log(headers.get('Content-Type'));
// multipart/form-data; boundary=Asrf456BGe4h

console.log(headers.get('Content-Type', true)); // parse key-value pairs from a string separated with \s,;= delimiters:
// [Object: null prototype] {
//   'multipart/form-data': undefined,
//    boundary: 'Asrf456BGe4h'
// }

const quotedHeaders = new AxiosHeaders({
  'Content-Type': 'multipart/form-data; boundary="a,b"',
});

console.log({
  ...quotedHeaders.get('Content-Type', AxiosHeaders.parseParameters),
});
// { boundary: 'a,b' }

console.log(
  headers.get('Content-Type', (value, name, headers) => {
    return String(value).replace(/a/g, 'ZZZ');
  })
);
// multipZZZrt/form-dZZZtZZZ; boundZZZry=Asrf456BGe4h

console.log(headers.get('Content-Type', /boundary=(\w+)/)?.[0]);
// boundary=Asrf456BGe4h
```

`AxiosHeaders.parseParameters` is an opt-in parser for normalized HTTP parameter values. It returns a null-prototype map with case-insensitive parameter names. Quoted-string delimiters are removed, escaped DQUOTE and backslash pairs are decoded, and commas or semicolons inside quoted values remain part of the value. For unquoted values, only RFC optional whitespace (space and horizontal tab) around the value is removed.

The parser omits unsafe object-materialization keys (`__proto__`, `constructor`, and `prototype`). Passing `true` remains the legacy tokenizer and keeps its existing output for backward compatibility.

## Has

The `has` method is used to check if a header exists in the instance of `AxiosHeaders`. The method can be called with a single header name and an optional matcher.

```js
has(header: string, matcher?: AxiosHeaderMatcher): boolean;
```

::: info
Returns true if the header is set (has no undefined value).
:::

## Delete

The `delete` method is used to delete a header from the instance of `AxiosHeaders`. The method can be called with a single header name and an optional matcher.

```js
delete(header: string | string[], matcher?: AxiosHeaderMatcher): boolean;
```

::: info
Returns true if at least one header has been removed.
:::

## Clear

The `clear` method is used to delete all headers from the instance of `AxiosHeaders` if nothing is passed. If a matcher is passed, only the headers that match the matcher are removed, in this case, the matcher is used to match against the header name rather than the value.

```js
clear(matcher?: AxiosHeaderMatcher): boolean;
```

::: info
Returns true if at least one header has been cleared.
:::

## Normalize

If the headers object was changed directly, it can cause duplicates with the same name but in different cases. This method normalizes the headers object by combining duplicate keys into one. Axios uses this method internally before calling each request and response transformer, and once more after the transformers run. Set format to true for converting headers name to lowercase and capitalize the initial letters (cOntEnt-type => Content-Type) or false to keep the original format.

```js
const headers = new AxiosHeaders({
  foo: '1',
});

headers.Foo = '2';
headers.FOO = '3';

console.log(headers.toJSON()); // [Object: null prototype] { foo: '1', Foo: '2', FOO: '3' }
console.log(headers.normalize().toJSON()); // [Object: null prototype] { foo: '3' }
console.log(headers.normalize(true).toJSON()); // [Object: null prototype] { Foo: '3' }
```

::: info
Returns `this` for chaining.
:::

## Concat

Merges the instance with targets into a new AxiosHeaders instance. If the target is a string, it will be parsed as RAW HTTP headers. If the target is an AxiosHeaders instance, it will be merged with the current instance.

This is useful for case presets when composing headers. For example:

```js
const headers = AxiosHeaders.concat(
  { 'content-type': undefined },
  { 'Content-Type': 'application/octet-stream' }
);
```

```js
concat(...targets: Array<AxiosHeaders | RawAxiosHeaders | string | undefined | null>): AxiosHeaders;
```

::: info
Returns a new AxiosHeaders instance.
:::

## toJSON

Resolve all internal headers values into a new null prototype object. Set `asStrings` to true to resolve arrays as a string containing all elements, separated by commas.

```js
toJSON(asStrings: true): Record<string, string>;
toJSON(asStrings?: false): Record<string, string | string[]>;
```

## toString

Returns the headers as a CRLF-free HTTP header block, one `name: value` pair per line.

```js
toString(): string;
```

## getSetCookie

Returns the `Set-Cookie` header values as an array. A single value is wrapped in an array, and a missing header returns an empty array.

```js
getSetCookie(): string[];
```

## From

Returns a new `AxiosHeaders` instance created from the raw headers passed in, or simply returns the given headers object if it's an `AxiosHeaders` instance.

```js
from(thing?: AxiosHeaders | RawAxiosHeaders | string): AxiosHeaders;
```

## Shortcuts

The following shortcuts are available:

- `setContentType`, `getContentType`, `hasContentType`
- `setContentLength`, `getContentLength`, `hasContentLength`
- `setAccept`, `getAccept`, `hasAccept`
- `setUserAgent`, `getUserAgent`, `hasUserAgent`
- `setContentEncoding`, `getContentEncoding`, `hasContentEncoding`
- `setAcceptEncoding`, `getAcceptEncoding`, `hasAcceptEncoding`
- `setAuthorization`, `getAuthorization`, `hasAuthorization`

Each `get` shortcut passes its optional parser argument to [`get`](#get).
