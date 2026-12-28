# 请求配置

请求配置用于配置 HTTP 请求的各项参数。虽然有大量可用选项，但唯一必填的选项是 `url`。如果配置对象中没有 `method` 字段，默认使用 `GET` 方法。

::: warning 安全提示：解压炸弹防护是可选的
默认情况下 `maxContentLength` 和 `maxBodyLength` 均为 `-1`（不限制）。恶意或被攻陷的服务器可能返回一个很小的 gzip/deflate/brotli/zstd 响应，解压后可达数 GB，从而耗尽 Node.js 进程的内存。

如果你向不完全可信的服务器发起请求，**请设置上限**：

```js
axios.defaults.maxContentLength = 10 * 1024 * 1024; // 10 MB
axios.defaults.maxBodyLength = 10 * 1024 * 1024;
```

详见[安全指南](/zh/pages/misc/security)。
:::

### `url`

`url` 是请求的目标 URL，可以是字符串或 `URL` 实例。

`http:` 或 `https:` URL 必须在协议后包含 `//`。`https:example.com` 和 `https:/example.com` 等格式错误的值会以 `ERR_INVALID_URL` 拒绝；请使用 `https://example.com` 等格式正确的 URL。

### `method`

`method` 是请求使用的 HTTP 方法，默认为 `GET`。

### `baseURL`

`baseURL` 是拼接在 `url` 前面的基础 URL，除非 `url` 是绝对 URL。这对于向同一域名发起请求非常实用，无需在每次请求时重复写域名和 API 版本前缀。

`baseURL` 只是构造 URL 的便利选项，并不是安全边界。如果请求的 `url` 来自不可信输入，应先校验再传给 axios。相对 `url` 可以包含 `..` 路径段；axios 将其与 `baseURL` 拼接后，运行平台的 URL 解析器会规范化路径，可能把请求解析到预期路径前缀之外。`allowAbsoluteUrls: false` 可以阻止绝对 URL 替换 `baseURL`，但不会校验或限制相对路径。

同样的格式规则也适用于 `baseURL`：`http:` 和 `https:` 值必须在协议后包含 `//`。

### `allowAbsoluteUrls`

`allowAbsoluteUrls` 决定绝对 URL 是否可以覆盖已配置的 `baseUrl`。设置为 `true`（默认值）时，绝对 `url` 会覆盖 `baseUrl`；设置为 `false` 时，绝对 `url` 始终会拼接在 `baseUrl` 之后。

### `transformRequest`

`transformRequest` 函数允许你在数据发送到服务器之前对其进行修改。每个函数接收请求数据和请求头（一个 `AxiosHeaders` 实例）作为参数，无论请求方法是什么，每个请求都会运行。数组中的最后一个函数必须返回字符串、Buffer、ArrayBuffer、FormData、Stream、Blob 或 File 实例。

### `transformResponse`

`transformResponse` 函数允许你在数据传递给 `then` 或 `catch` 函数之前对响应数据进行修改，每个函数接收响应数据、响应头（一个 `AxiosHeaders` 实例）和 HTTP 状态码作为参数。

### `parseReviver`

`parseReviver` 函数允许你向默认 `transformResponse` 所使用的原生 `JSON.parse()` 调用直接提供一个自定义的 "reviver" 函数。

这对于执行高性能的类型水合（例如将 ISO 字符串转换为 `Temporal` 或 `Date` 对象）或防止解析过程中的精度丢失尤为有用。

在支持 `JSON.parse` reviver `context` 参数的环境中，reviver 函数会接收第三个 `context` 参数，用于访问原始 JSON `source`，从而能够精确转换那些以标准 JavaScript 数字解析时会丢失精度的大整数（BigInt）。

> 注意：`Temporal` 尚未在所有环境中可用，必要时请考虑使用 polyfill。

```js
const client = axios.create({
  parseReviver: (key, value, context) => {
    // 示例：精度安全的 BigInt 解析
    if (typeof value === 'number' && context?.source) {
      const isInteger = Number.isInteger(value);
      const isUnsafe = !Number.isSafeInteger(value);
      const isValidIntegerString = /^-?\d+$/.test(context.source);

      if (isInteger && isUnsafe && isValidIntegerString) {
        try {
          return BigInt(context.source);
        } catch {
          // 兜底：如果解析失败则返回原始值
        }
      }
    }

    // 示例：将日期水合为 Temporal 对象
    if (
      typeof value === 'string' &&
      /^\d{4}-\d{2}-\d{2}$/.test(value) &&
      typeof Temporal !== 'undefined' &&
      Temporal?.PlainDate
    ) {
      return Temporal.PlainDate.from(value);
    }

    return value;
  },
});
```

### `headers`

`headers` 是随请求发送的 HTTP 请求头。axios 没有固定的默认 `Content-Type`。对于默认请求转换能处理的数据类型，axios 会根据请求的 `data` 推断：例如，普通对象以 `application/json` 发送，`URLSearchParams` 以 `application/x-www-form-urlencoded;charset=utf-8` 发送。对于 `post`、`put` 和 `patch` 请求，如果经过请求转换后仍然没有 `Content-Type`（例如纯字符串请求体），axios 会回退为 `application/x-www-form-urlencoded`。

### `params`

`params` 是随请求发送的 URL 查询参数，必须是普通对象或 URLSearchParams 对象。如果 `url` 中已包含查询参数，它们将与 `params` 对象合并。

### `paramsSerializer`

`paramsSerializer` 函数允许你在参数发送到服务器之前自定义 `params` 对象的序列化方式，有多个可用选项，详见本页末尾的完整请求配置示例。

在 TypeScript 中，`AxiosRequestConfig<D, P>` 使用 `P` 表示 `params`，自定义 `paramsSerializer` 会接收同一个类型：

```ts
interface SearchParams {
  query: string;
  page?: number;
}

const config: AxiosRequestConfig<unknown, SearchParams> = {
  params: { query: "axios", page: 1 },
  paramsSerializer: (params) => `${params.query}:${params.page ?? 1}`,
};
```

#### 严格的 RFC 3986 百分号编码

axios 默认会将 `%3A`、`%24`、`%2C` 和 `%20` 解码回 `:`、`$`、`,` 和 `+`，以提升可读性（其中 `+` 遵循查询字符串中表示空格的 `application/x-www-form-urlencoded` 约定）。这些字符在 [RFC 3986](https://datatracker.ietf.org/doc/html/rfc3986#section-3.4) 中对查询组件而言都是合法的，因此默认输出是正确的。但部分后端要求严格的百分号编码，会拒绝这种可读形式。

可通过 `encode` 选项覆盖默认编码器：

```js
// 单次请求：对查询值使用严格的 RFC 3986 百分号编码
axios.get('/foo', {
  params: { filter: JSON.stringify({ startedAt: '2026-01-23' }) },
  paramsSerializer: { encode: encodeURIComponent },
});

// 也可在实例默认值中设置
const client = axios.create({
  paramsSerializer: { encode: encodeURIComponent },
});
```

### `data`

`data` 是作为请求体发送的数据，可以是字符串、普通对象、Buffer、ArrayBuffer、FormData、Stream 或 URLSearchParams，仅适用于 `PUT`、`POST`、`DELETE` 和 `PATCH` 请求方法。在未设置 `transformRequest` 的情况下，必须是以下类型之一：

- string、普通对象、ArrayBuffer、ArrayBufferView、URLSearchParams
- 仅浏览器：FormData、File、Blob
- React Native：FormData
- 仅 Node.js：Stream、Buffer、FormData（form-data 包）

对于浏览器、Web Worker 和 React Native 的 `FormData`，不要手动设置 `Content-Type`；运行时会自行添加 multipart boundary。

对于提供了 `getHeaders()` 方法的 Node.js `FormData` 对象，axios 默认会复制其返回的所有请求头，以保持 v1 兼容性。如果 `FormData` 对象是自定义的或不完全可信，可设置 `formDataHeaderPolicy: 'content-only'`，仅复制 `Content-Type` 和 `Content-Length`，其他请求头则通过请求 `headers` 配置显式设置。

### `formDataHeaderPolicy` <Badge type="warning" text="仅 Node.js" />

控制 axios 如何复制 Node.js `FormData#getHeaders()` 返回的请求头。默认值为 `'legacy'`，即复制所有返回的请求头以保留现有的 v1 行为。设置为 `'content-only'` 时，仅从 `getHeaders()` 复制 `Content-Type` 和 `Content-Length`。

### 使用 Symbol 键的自定义选项

配置合并会保留自身的、可枚举的 Symbol 属性。TypeScript 应用可以通过模块扩充为 `AxiosRequestConfig` 添加特定 Symbol 键，然后在请求拦截器或适配器的 `InternalAxiosRequestConfig` 中读取该选项。继承的或不可枚举的 Symbol 属性不会被复制。示例请参阅 [TypeScript 指南](/zh/pages/advanced/type-script#使用-symbol-键的自定义请求配置)。

### `timeout`

`timeout` 是请求超时前等待的毫秒数。如果请求耗时超过 `timeout`，请求将被中止。

### `withCredentials`

`withCredentials` 属性指示跨域 Access-Control 请求是否应携带 cookie、授权请求头或 TLS 客户端证书等凭据。该设置对同源请求无效。

### `adapter`

`adapter` 允许自定义请求处理方式，便于测试。返回一个 Promise 并提供有效的响应，详见[适配器](/zh/pages/advanced/adapters)文档。我们还提供了多个内置适配器，Node.js 默认使用 `http`，浏览器默认使用 `xhr`。内置适配器列表如下：

- fetch
- http
- xhr

你也可以传入一个适配器数组，axios 将使用当前环境支持的第一个适配器。

### `auth`

`auth` 表示使用 HTTP Basic 认证，并提供凭据。这将设置 `Authorization` 请求头，覆盖任何通过 `headers` 自定义的 `Authorization` 请求头。如果省略 `auth`，Node.js HTTP 和 fetch 适配器可以从请求 URL 中提取 Basic 认证凭据，例如 `https://user:pass@example.com`；URL 中经过百分号编码的凭据会先解码，且 `auth` 始终优先于 URL 中的凭据。在 Node.js HTTP 适配器中，Basic 认证会在同源重定向时保留，并在跨源重定向时剥离。请注意，仅 HTTP Basic 认证可通过此参数配置，Bearer 令牌等请改用自定义 `Authorization` 请求头。

在 XHR 和 fetch 适配器中，Latin-1 范围之外（U+00FF 以上）的用户名会以 `ERR_BAD_OPTION_VALUE` 拒绝，除非你通过 [`transitional.encodeBasicAuthUsername`](#transitional) 启用 UTF-8 用户名编码。详见[认证](/zh/pages/advanced/authentication#utf-8-用户名)。

### `responseType`

`responseType` 指示服务器响应的数据类型，可以是以下之一：

- arraybuffer
- document
- json
- text
- stream
- blob（仅浏览器）
- formdata（仅 fetch 适配器）

### `responseEncoding` <Badge type="warning" text="仅 Node.js" />

`responseEncoding` 指示解码响应时使用的编码，支持以下选项：

- ascii
- ASCII
- ansi
- ANSI
- binary
- BINARY
- base64
- BASE64
- base64url
- BASE64URL
- hex
- HEX
- latin1
- LATIN1
- ucs-2
- UCS-2
- ucs2
- UCS2
- utf-8
- UTF-8
- utf8
- UTF8
- utf16le
- UTF16LE

::: tip
注意：当 `responseType` 为 `stream` 或客户端请求时，此选项将被忽略
:::

### `xsrfCookieName`

`xsrfCookieName` 是用作 `XSRF` 令牌值的 cookie 名称。

### `xsrfHeaderName`

`xsrfHeaderName` 是用作 `XSRF` 令牌值的请求头名称。

### `withXSRFToken`

`withXSRFToken` 控制 axios 在浏览器请求中是否读取 XSRF cookie 并设置 XSRF 请求头。可选值如下：

- `undefined` _（默认）_ — 仅在同源请求时设置 XSRF 请求头。
- `true` — 始终设置 XSRF 请求头，包括跨域请求。
- `false` — 永不设置 XSRF 请求头。
- `(config: InternalAxiosRequestConfig) => boolean | undefined` — 回调函数，按请求决定是否设置，会接收内部 config 对象。

```ts
withXSRFToken: boolean | undefined | ((config: InternalAxiosRequestConfig) => boolean | undefined);
```

::: warning 跨域 XSRF 与 `withCredentials`
`withCredentials` 控制跨站请求是否携带凭据（cookie、HTTP 认证）。在较旧版本的 axios 中，设置 `withCredentials: true` 会隐式地让 axios 在跨域请求中设置 XSRF 请求头。新版本 axios 将这两个关注点分开：要在跨域请求中发送 XSRF 请求头，必须**同时**设置 `withCredentials: true` 和 `withXSRFToken: true`。

```js
axios.get('/user', { withCredentials: true, withXSRFToken: true });
```

:::

当 XHR 适配器需要读取 XSRF cookie，且浏览器支持 [Cookie Store API](https://developer.mozilla.org/en-US/docs/Web/API/Cookie_Store_API) 时，它会通过 `window.cookieStore` 异步读取该 cookie，而不是同步读取 `document.cookie`。不支持 Cookie Store 的浏览器，或 Cookie Store 读取失败时，会像以前一样使用 `document.cookie`。两种途径都只会对 cookie 值进行一次 URI 解码，格式错误的转义序列保持不变。cookie 查找时间计入请求的 `timeout`，并且使用 `AbortSignal` 或 `CancelToken` 的取消操作在查找期间同样有效。这一行为是自动的，无需任何配置；fetch 适配器和其他 cookie 处理保持不变。

### `onUploadProgress`

`onUploadProgress` 函数允许你监听上传进度。

### `onDownloadProgress`

`onDownloadProgress` 函数允许你监听下载进度。回调经过节流；关于如何从这些事件中读取部分响应数据，请参阅[进度捕获](/zh/pages/advanced/progress-capturing#增量读取响应数据)。

### `maxContentLength` <Badge type="warning" text="Node.js HTTP/fetch" />

`maxContentLength` 属性定义响应内容允许的最大字节数。Node.js HTTP 适配器会对缓冲响应和流式响应执行该限制。fetch 适配器会在响应声明了长度、响应流可跟踪，或响应大小可确定时执行该限制。超出限制时会以 `ERR_BAD_RESPONSE` 拒绝；参阅 [Fetch 适配器响应大小限制](/zh/pages/advanced/fetch-adapter#响应大小限制)。XHR 适配器不会执行该限制。

> ⚠️ **安全提示：** 默认值为 `-1`（不限制）。响应不加限制再加上 gzip/deflate/brotli/zstd 解压，会带来解压炸弹导致的拒绝服务风险。
> 在访问不完全可信的服务器时，请显式设置该限制。

### `maxBodyLength` <Badge type="warning" text="Node.js HTTP/fetch" />

`maxBodyLength` 属性定义请求体允许的最大字节数。Node.js HTTP 适配器会执行该限制；fetch 适配器会在请求体长度可确定时执行该限制。

### `redact`

`redact` 属性是一个可选的配置键名数组，用于在 `AxiosError` 通过 `toJSON()` 序列化时对匹配的键进行脱敏。匹配不区分大小写，并会在序列化后的请求配置中递归进行，命中的值会被替换为 `[REDACTED ****]`。启用 [`serializeErrorResponse`](#serializeerrorresponse) 后，同一列表也会应用于响应快照。

匹配会遍历普通对象（即使它定义了 `toJSON()`）、数组、类实例以及 `AxiosHeaders`（会先被转换为普通对象）。其他带有 `toJSON()` 方法的对象（例如 `URL` 对象，或定义了 `toJSON()` 的类实例）会按原样序列化，其内容不会被扫描。此外，`redact` 只匹配键名，因此 URL 字符串中的凭据（例如 `url: 'http://user:pass@example.com'`）不会被脱敏。如需脱敏整个值，请列出它的父级键，例如 `redact: ['auth', 'proxy']`。

Node agent 会被替换为 `[Agent]` 之类的标签，而不会被遍历；序列化配置时不会读取被脱敏的对象键的值，但 `AxiosHeaders` 和少数其他值除外。参阅[错误处理](/zh/pages/advanced/error-handling)。

`redact` 仅影响错误序列化，不会修改请求数据、请求头或原始配置对象。

```js
axios
  .get('/user/12345', {
    headers: { Authorization: 'Bearer token' },
    auth: { username: 'me', password: 'secret' },
    redact: ['authorization', 'password'],
  })
  .catch((error) => {
    console.log(error.toJSON().config);
  });
```

### `serializeErrorResponse`

当 `serializeErrorResponse` 为 `true` 时，`AxiosError#toJSON()` 会包含一个 `response` 快照，其中有错误响应的 `status`、`statusText`、`headers` 和 `data`。默认情况下会省略 `response`，以避免循环 JSON。该选项可以按请求设置，也可以在实例默认值中设置。非布尔值会以 `ERR_BAD_OPTION_VALUE` 被拒绝。

快照包含 `set-cookie` 等响应头以及响应体，但不包括[被省略的值](/zh/pages/advanced/error-handling#被省略的值)，例如流、二进制数据和嵌套过深的值。请在 [`redact`](#redact) 中列出敏感键。`redact` 会应用于快照所含 `headers` 和 `data` 的每一层；列出 `data` 或 `headers` 会同时隐藏配置和响应中的整个对应字段。字符串响应体不会被扫描。

```js
axios
  .get('/user/12345', {
    serializeErrorResponse: true,
    redact: ['authorization', 'set-cookie'],
  })
  .catch((error) => {
    console.log(error.toJSON().response);
  });
```

有关序列化规则、被省略的值和大小限制，请参阅[错误响应快照](/zh/pages/advanced/error-handling#错误响应快照)。

### `validateStatus`

`validateStatus` 函数允许你覆盖默认的状态码验证逻辑。默认情况下，axios 会在状态码不在 200-299 范围内时拒绝 Promise。你可以提供自定义的 `validateStatus` 函数来覆盖此行为，该函数应在状态码在你希望接受的范围内时返回 `true`。

默认情况下，显式设置 `validateStatus: undefined` 会保留旧行为并 resolve 所有响应状态码，因为 `transitional.validateStatusUndefinedResolves` 默认值为 `true`。如果希望显式的 `validateStatus: undefined` 表现得像未设置 `validateStatus` 一样，请将 `transitional.validateStatusUndefinedResolves` 设置为 `false`；这样 axios 会使用已配置/默认的验证器，并默认拒绝非 2xx 响应。

`validateStatus: null` 仍会接受所有响应状态码。如果你禁用了该过渡行为，但确实希望所有状态码都 resolve，请使用 `validateStatus: null` 或返回 `true` 的验证器。

```js
axios.get('/user/12345', {
  validateStatus: undefined,
  transitional: {
    validateStatusUndefinedResolves: false,
  },
});
```

### `maxRedirects` <Badge type="warning" text="Node.js HTTP/fetch" />

`maxRedirects` 属性定义 Node.js HTTP 适配器跟随的最大重定向次数，设置为 0 时不跟随任何重定向。

在 fetch 适配器中，只有 `maxRedirects: 0` 会生效：它会请求平台的手动重定向模式。此时响应会暴露哪些内容取决于 fetch 运行时；参阅 [Fetch 适配器重定向](/zh/pages/advanced/fetch-adapter#重定向)。在 fetch 适配器中，正数值不会限制重定向次数。

### `sensitiveHeaders` <Badge type="warning" text="仅 Node.js" />

`sensitiveHeaders` 属性是一个可选数组，用于列出承载密钥的自定义请求头名称（例如 `X-API-Key`）。Node.js HTTP 适配器在跟随重定向到不同源时会移除这些请求头。匹配不区分大小写。同源重定向会保留这些请求头。如果 `maxRedirects` 为 `0`，axios 不会跟随重定向，`sensitiveHeaders` 也不会使用。

```js
axios.get('https://api.example.com/users', {
  headers: { 'X-API-Key': 'secret' },
  sensitiveHeaders: ['X-API-Key'],
});
```

### `beforeRedirect`

`beforeRedirect` 函数允许你在请求重定向前对其进行修改，可用于调整重定向时的请求选项、检查最新的响应头或通过抛出错误来取消请求。当 `maxRedirects` 设置为 0 时，不会使用 `beforeRedirect`。

```js
beforeRedirect: (options, { headers }) => {
  if (options.hostname === 'example.com' && options.protocol === 'https:') {
    options.auth = 'user:password';
  }
};
```

::: warning 安全提示：在重定向时重新注入凭据
`beforeRedirect` 钩子在重定向过程中**敏感请求头被剥离之后**运行。出于安全考虑，`follow-redirects` 库会在协议降级（HTTPS → HTTP）时移除凭据。由于 `beforeRedirect` 在此之后运行，如果不检查目标协议就重新注入凭据，可能会泄露敏感数据。仅对可信的 HTTPS 目标重新添加凭据，避免在被降级的重定向上重新添加凭据。
:::

### `socketPath` <Badge type="warning" text="仅 Node.js" />

`socketPath` 属性定义用于替代 TCP 连接的 UNIX 套接字路径，例如 `/var/run/docker.sock`，用于向 Docker 守护进程发送请求。`socketPath` 和 `proxy` 只能指定其中一个，如果两者都指定，则使用 `socketPath`。

:::warning 安全提示
设置 `socketPath` 后，请求 URL 中的主机名和端口将被忽略，axios 会直接与指定的 Unix 域套接字通信。如果请求配置中有任何部分来自用户输入（例如在转发或合并请求选项的代理/Webhook 处理程序中），攻击者可以注入 `socketPath` 将流量重定向到特权本地套接字，如 `/var/run/docker.sock`、`/run/containerd/containerd.sock` 或 `/run/systemd/private`，从而完全绕过基于主机名的 SSRF 防护（CWE-918）。应对来自不可信输入的配置进行过滤或仅允许特定键，并/或使用 `allowedSocketPaths`（见下文）限制接受的套接字路径。
:::

### `allowedSocketPaths` <Badge type="warning" text="仅 Node.js" />

限制可通过 `socketPath` 使用的套接字路径。接受一个字符串或字符串数组。设置后，axios 会解析 `socketPath` 并与每个条目（同样解析后）比较；若无匹配，请求将以 `ERR_BAD_OPTION_VALUE` 错误码的 `AxiosError` 被拒绝。未设置（默认）时，`socketPath` 行为与以往一致。

```js
const client = axios.create({
  allowedSocketPaths: ['/var/run/docker.sock'],
});

// 允许
await client.get('http://localhost/v1.45/info', { socketPath: '/var/run/docker.sock' });

// 拒绝 — 不在白名单中
await client.get('http://localhost/pods', { socketPath: '/var/run/kubelet.sock' });
```

空数组 (`allowedSocketPaths: []`) 会阻止所有套接字路径。

路径会在解析 `.` 和 `..` 片段之后进行比较（不跟随符号链接），请求也会连接到该规范化后的路径。例如，即使 `link` 是指向目录的符号链接，`/run/link/../app.sock` 也会按 `/run/app.sock` 进行检查和连接。绝对路径的 `socketPath` 会连接到其规范化后的绝对路径。相对路径的 `socketPath` 会连接到其解析后的绝对路径。只有当该路径超过 Unix 套接字路径 103 字节的长度限制时，才会改为连接相对于当前工作目录的路径，并且仅在该路径更短时才这样做。该相对路径会在连接打开时按当时的工作目录解析，因此在此类请求尚未完成时，请避免更改工作目录。Windows 命名管道和 Linux 抽象套接字名称（以 `\0` 开头）会严格按原样进行比较和连接。未设置 `allowedSocketPaths` 时，`socketPath` 会按原样使用。

### `transport`

`transport` 属性定义请求使用的传输方式，适用于通过不同协议（如 `http2`）发起请求的场景。

### `httpAgent` 和 `httpsAgent`

`httpAgent` 和 `httpsAgent` 分别定义在 Node.js 中执行 HTTP 和 HTTPS 请求时使用的自定义代理，可用于添加 `keepAlive` 等默认未启用的选项。

### `proxy`

`proxy` 定义代理服务器的主机名、端口和协议，也可以通过常规的 `http_proxy` 和 `https_proxy` 环境变量来定义代理。

如果你使用环境变量配置代理，还可以定义 `no_proxy`（或 `NO_PROXY`）环境变量，以逗号分隔的方式列出不需要代理的域名。

`no_proxy` 条目也可以是 IPv4 或 IPv6 CIDR 范围。当请求 URL 的主机是位于该范围内的 IP 地址时，CIDR 条目会绕过代理；进行 CIDR 匹配时不会解析主机名。

```sh
NO_PROXY=10.0.0.0/8,2001:db8::/32
# http://10.1.2.3/ 和 http://[2001:db8::1]/ 会直接连接
```

- 接受带方括号的 IPv6 范围，例如 `[2001:db8::]/32`。
- IPv4 映射的 IPv6 范围（例如 `::ffff:10.0.0.0/104`）在前缀允许时会被视为等效的 IPv4 范围。否则，IPv4 和 IPv6 范围只匹配各自地址族的地址。
- 格式错误的 CIDR 条目永远不会绕过代理。
- `/0` 前缀覆盖整个地址族：`0.0.0.0/0` 会让所有 IPv4 目标绕过代理，`::/0` 对所有 IPv6 目标同样如此。

主机名、通配符、显式端口和回环地址条目保持原有行为。

在支持原生环境变量代理的 Node.js 版本中，当所选 `httpAgent` 或 `httpsAgent` 启用了 `proxyEnv` 时，axios 会将环境变量代理处理交给 Node，包括使用 `NODE_USE_ENV_PROXY=1`、`--use-env-proxy` 或 `NODE_OPTIONS=--use-env-proxy` 启动的进程。没有 `proxyEnv` 的自定义 agent 仍继续使用 axios 的环境变量代理解析。显式的 `proxy` 配置仍由 axios 处理。

HTTP/2 请求（`httpVersion: 2`）无法使用代理：它们会忽略代理环境变量和 agent 的 `proxyEnv` 设置，显式的 `proxy` 对象会以 `ERR_NOT_SUPPORT` 拒绝。参阅 [HTTP2](/zh/pages/advanced/http2#代理)。

设置为 `false` 可禁用代理，忽略环境变量。`auth` 表示使用 HTTP Basic 认证连接代理并提供凭据，这将设置 `Proxy-Authorization` 请求头，覆盖任何通过 `headers` 自定义的 `Proxy-Authorization` 请求头。如果代理服务器使用 HTTPS，则必须将协议设置为 `https`。

通过代理转发时，如果用户在 `headers` 中提供了 `Host` 请求头，axios 会保留它（不区分大小写匹配 `host` / `Host` / `HOST`）。这样你就可以指向一个与请求 URL 不同的虚拟主机——例如，访问 `127.0.0.1:4000`，但让代理将请求当作 `example.com` 处理。如果未提供 `Host` 请求头，axios 仍会像以前一样将其默认设为请求 URL 的 `hostname:port`。

对于 `https://` 目标，axios 会通过代理建立 CONNECT 隧道，并与源站执行端到端 TLS。`Proxy-Authorization` 只会发送在 CONNECT 请求上，不会发送到被 TLS 包裹的源站请求中。`httpsAgent` 的 TLS 选项（如 `ca`、`cert`、`key` 和 `rejectUnauthorized`）会转发给生成的隧道代理，因此仍会应用到源站 TLS 连接。如果你提供的是 `HttpsProxyAgent`，axios 会让该代理自行处理隧道。

```js
proxy: {
  protocol: "https",
  host: "127.0.0.1",
  hostname: "localhost", // 如果同时定义了 "host" 和 "hostname"，则优先使用 "hostname"
  port: 9000,
  auth: {
    username: "mikeymike",
    password: "rapunz3l"
  }
},
```

如果未配置 `httpsAgent`，当前的 `https.globalAgent.options` 会应用于隧道源站的 TLS 连接，与不使用代理时发出的请求一致。显式的 `httpsAgent` 优先于全局 agent，且两者的 TLS 设置不会合并，因此请求专用的 agent 必须包含它所需的所有 CA。源站 TLS 选项会在每次请求时读取，因此之后对所选 agent 选项的修改或替换 `https.globalAgent`，都会影响后续请求。全局 agent 选项仅应用于隧道源站，不会应用于与 HTTPS 代理之间的 TLS 连接。

```js
import fs from 'node:fs';
import https from 'node:https';

// 为整个进程信任私有 CA
https.globalAgent.options.ca = fs.readFileSync('/path/to/corp-ca.pem');

// 未设置 httpsAgent：隧道源站连接使用全局 CA
await axios.get('https://internal-api.example.com/data', {
  proxy: { protocol: 'http', host: 'proxy.corp.net', port: 3128 },
});
```

### `cancelToken`

`cancelToken` 属性允许你创建一个取消令牌，用于取消请求。详见[取消请求](/zh/pages/advanced/cancellation)文档。

### `signal`

`signal` 属性允许你向请求传入一个 `AbortSignal` 实例，从而通过 `AbortController` API 取消请求。

### `decompress` <Badge type="warning" text="仅 Node.js" />

`decompress` 属性指示是否自动解压响应数据，默认值为 `true`。当当前 Node.js 运行时提供对应的 zlib 解压器时，Node.js HTTP 适配器支持 gzip、deflate、brotli 和 zstd。

### `insecureHTTPParser`

指示是否使用接受无效 HTTP 请求头的不安全 HTTP 解析器，可用于与不符合规范的 HTTP 实现互通。不建议使用不安全解析器。

请注意，`insecureHTTPParser` 选项仅在 Node.js 12.10.0 及更高版本中可用。请阅读 [Node.js 文档](https://nodejs.org/en/blog/vulnerability/february-2020-security-releases/#strict-http-header-parsing-none)以获取更多信息。完整选项列表见[此处](https://nodejs.org/dist/latest-v12.x/docs/api/http.html#http_http_request_url_options_callback)。

### `transitional`

`transitional` 属性允许你启用或禁用某些过渡性功能，可用选项如下：

- `silentJSONParsing`：若设置为 `true` _（默认）_，axios 会在 JSON 解析失败时静默忽略错误，并保留原始响应字符串。设置为 `false` 则会抛出 `SyntaxError`。

  ::: tip 重要说明
  此选项仅在 `responseType` **显式**设置为 `'json'` 时生效。当未指定 `responseType` 时，axios 会通过 `forcedJSONParsing` 尝试解析为 JSON，若失败则不论此设置如何，都会静默返回原始字符串。如果希望无效 JSON 抛出错误，请同时设置：

  ```js
  { responseType: 'json', transitional: { silentJSONParsing: false } }
  ```

  :::

- `forcedJSONParsing`：强制 axios 将响应解析为 JSON，即使响应不是有效的 JSON。适用于返回无效 JSON 的 API。
- `clarifyTimeoutError`：设为 `true` 时，`http` 和 `xhr` 适配器在请求超时时返回 `ETIMEDOUT`。这两个适配器默认返回 `ECONNABORTED`。无论此选项如何设置，`fetch` 适配器都会返回 `ETIMEDOUT`。
- `validateStatusUndefinedResolves`：若设置为 `true` _（默认）_，显式的 `validateStatus: undefined` 会出于兼容性 resolve 所有响应状态码。设置为 `false` 后，显式的 `undefined` 会像未设置 `validateStatus` 一样处理，axios 将使用已配置/默认的验证器。如果你确实希望所有状态码都 resolve，请使用 `validateStatus: null` 或返回 `true` 的验证器。
- `advertiseZstdAcceptEncoding`：设为 `true` 时，如果当前 Node.js 运行时支持 zstd 解压，axios 会在默认 `Accept-Encoding` 请求头中加入 `zstd`。在受支持且 `decompress` 为 `true` 时，zstd 响应仍会自动解压。
- `legacyInterceptorReqResOrdering`：设置为 true 时使用旧版拦截器请求/响应排序。
- `encodeBasicAuthUsername`：设为 `true` 时，XHR 和 fetch 适配器在构建 Basic `Authorization` 请求头时会以 UTF-8 编码 `auth.username`。为保持兼容，默认值为 `false`。参阅[认证](/zh/pages/advanced/authentication#utf-8-用户名)。

### `env`

`env` 属性允许你设置一些配置选项，例如用于自动将数据序列化为 FormData 对象的 FormData 类。

- FormData: window?.FormData || global?.FormData

### `formSerializer`

`formSerializer` 选项允许你配置普通对象作为请求 `data` 时如何序列化为 `multipart/form-data`。可用选项：

- `visitor` — 对每个值递归调用的自定义访问者函数
- `dots` — 使用点号表示法代替方括号表示法
- `metaTokens` — 保留特殊的键后缀（如 `{}`）
- `indexes` — 控制数组键的方括号格式（`null` / `false` / `true`）
- `maxDepth` _（默认：`100`）_ — 抛出 `AxiosError`（错误码 `ERR_FORM_DATA_DEPTH_EXCEEDED`）前的最大嵌套深度。设置为 `Infinity` 可禁用。
- `Blob` — 在符合规范的 `FormData` 中转换类 ArrayBuffer 值时使用的 Blob 构造函数。

详见 [multipart/form-data](/zh/pages/advanced/multipart-form-data-format) 页面以及本页末尾的完整请求配置示例。

### `maxRate` <Badge type="warning" text="仅 Node.js" />

`maxRate` 属性定义上传和/或下载的最大**带宽**（字节/秒）。接受单个数字（同时适用于两个方向）或两元素数组 `[uploadRate, downloadRate]`，每个元素为字节/秒限制。例如，`100 * 1024` 表示 100 KB/s。详见[速率限制](/zh/pages/advanced/rate-limiting)中的示例。

## 完整请求配置示例

```js
{
  url: "/posts",
  method: "get",
  baseURL: "https://jsonplaceholder.typicode.com",
  allowAbsoluteUrls: true,
  transformRequest: [function (data, headers) {
    return data;
  }],
  transformResponse: [function (data) {
    return data;
  }],
  headers: {"X-Requested-With": "XMLHttpRequest"},
  params: {
    postId: 5
  },
  paramsSerializer: {
    // 自定义编码函数，以迭代方式逐个序列化键值对。
    encode?: (param: string): string => { /* 在此执行自定义操作并返回转换后的字符串 */ },

    // 对整个参数进行自定义序列化的函数，允许用户模拟 1.x 之前的行为。
    serialize?: (params: Record<string, any>, options?: ParamsSerializerOptions ),

    // 配置数组索引在参数中的格式。
    // 三种可用选项：
      // (1) indexes: null（不添加方括号）
      // (2)（默认）indexes: false（添加空方括号）
      // (3) indexes: true（添加带索引的方括号）
    indexes: false,

    // 序列化参数时的最大对象嵌套深度。超过时抛出 AxiosError
    // (ERR_FORM_DATA_DEPTH_EXCEEDED)。默认：100。设置为 Infinity 可禁用。
    maxDepth: 100

  },
  data: {
    firstName: "Fred"
  },
  // `data` 是请求专属的：axios 不会从默认值继承或深度合并它。
  // 如需添加共享请求体字段，请使用请求拦截器或 transformRequest。
  formDataHeaderPolicy: "legacy",
  // 另一种将数据发送到请求体的语法，仅适用于 POST 方法，只发送值，不发送键
  data: "Country=Brasil&City=Belo Horizonte",
  timeout: 1000,
  withCredentials: false,
  adapter: function (config) {
    // 在此执行自定义逻辑
  },
  adapter: "xhr",
  auth: {
    username: "janedoe",
    password: "s00pers3cret"
  },
  responseType: "json",
  responseEncoding: "utf8",
  xsrfCookieName: "XSRF-TOKEN",
  xsrfHeaderName: "X-XSRF-TOKEN",
  withXSRFToken: boolean | undefined | ((config: InternalAxiosRequestConfig) => boolean | undefined),
  onUploadProgress: function ({loaded, total, progress, bytes, estimated, rate, upload = true}) {
    // 在此处理 axios 进度事件
  },
  onDownloadProgress: function ({loaded, total, progress, bytes, estimated, rate, download = true}) {
    // 在此处理 axios 进度事件
  },
  maxContentLength: 2000,
  maxBodyLength: 2000,
  redact: ['authorization', 'password'],
  serializeErrorResponse: false,
  validateStatus: function (status) {
    return status >= 200 && status < 300;
  },
  maxRedirects: 21,
  sensitiveHeaders: ['X-API-Key'],
  beforeRedirect: (options, { headers }) => {
    if (options.hostname === "typicode.com") {
      options.auth = "user:password";
    }
  },
  socketPath: null,
  allowedSocketPaths: null,
  transport: undefined,
  httpAgent: new http.Agent({ keepAlive: true }),
  httpsAgent: new https.Agent({ keepAlive: true }),
  proxy: {
    protocol: "https",
    host: "127.0.0.1",
    // hostname: "127.0.0.1" // 如果同时定义了 "host" 和 "hostname"，则优先使用 "hostname"
    port: 9000,
    auth: {
      username: "mikeymike",
      password: "rapunz3l"
    }
  },
  cancelToken: new CancelToken(function (cancel) {
    cancel("Operation has been canceled.");
  }),
  signal: new AbortController().signal,
  decompress: true,
  insecureHTTPParser: undefined,
  transitional: {
    silentJSONParsing: true,
    forcedJSONParsing: true,
    clarifyTimeoutError: false,
    validateStatusUndefinedResolves: true,
    advertiseZstdAcceptEncoding: false,
    legacyInterceptorReqResOrdering: true,
    encodeBasicAuthUsername: false,
  },
  env: {
    FormData: window?.FormData || global?.FormData
  },
  formSerializer: {
      // 自定义访问者函数，用于序列化表单值
      visitor: (value, key, path, helpers) => {};

      // 使用点号表示法代替方括号格式
      dots: boolean;

      // 在参数键中保留特殊结尾（如 {}）
      metaTokens: boolean;

      // 使用数组索引格式：
        // null - 不添加方括号
        // false - 添加空方括号
        // true - 添加带索引的方括号
      indexes: boolean;

      // 最大对象嵌套深度。超过时抛出 AxiosError (ERR_FORM_DATA_DEPTH_EXCEEDED)。
      // 默认：100。设置为 Infinity 可禁用。
      maxDepth: 100;
  },
  maxRate: [
    100 * 1024, // 上传限制 100KB/s
    100 * 1024  // 下载限制 100KB/s
  ]
}
```
