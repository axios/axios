# 错误处理

axios 可能会抛出多种不同类型的错误，有些来自 axios 本身，有些来自服务器或客户端。下表列出了所抛出错误的基本结构：

| 属性    | 说明                                                                                                                                                                                         |
| ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| message | 错误信息的简要摘要，以及失败时的状态码。                                                                                                                                                     |
| name    | 错误名称：通常为 `AxiosError`，取消请求时为 `CanceledError`，封装底层错误时可能保留其原始名称。使用 `axios.isAxiosError(error)` 识别 Axios 错误，使用 `axios.isCancel(error)` 检测请求取消。 |
| stack   | 提供错误的堆栈跟踪。                                                                                                                                                                         |
| config  | 包含用户在发起请求时定义的特定实例配置的 axios 配置对象。                                                                                                                                    |
| code    | 表示 axios 内部识别的错误，下表列出了 axios 内部错误的具体说明。                                                                                                                             |
| status  | HTTP 响应状态码。常见 HTTP 响应状态码的含义请参阅[此处](https://en.wikipedia.org/wiki/List_of_HTTP_status_codes)。                                                                           |

以下是 axios 内部可能出现的错误列表：

| 错误代码                  | 说明                                                                                    |
| ------------------------- | --------------------------------------------------------------------------------------- |
| ERR_BAD_OPTION_VALUE      | axios 配置中提供了无效或不支持的值。                                                    |
| ERR_BAD_OPTION            | axios 配置中提供了无效选项。                                                            |
| ECONNABORTED              | `http` 和 `xhr` 适配器默认在请求超时时返回此错误码。浏览器中止请求时，`xhr` 适配器也可能返回此错误码。   |
| ETIMEDOUT                 | 对于 Axios 自身的超时错误，无论 `transitional.clarifyTimeoutError` 如何设置，`fetch` 适配器都会返回此错误码。`http` 和 `xhr` 适配器在该选项为 `true` 时返回此错误码。 |
| ECONNREFUSED              | 服务器拒绝了连接。由 Node.js 的 `http` 适配器设置，原始系统错误可通过 `error.cause` 获取；`xhr` 和 `fetch` 适配器则会报告 `ERR_NETWORK`。 |
| ERR_NETWORK               | 网络相关问题。在浏览器中，此错误也可能由 [CORS](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/CORS) 或[混合内容](https://developer.mozilla.org/en-US/docs/Web/Security/Mixed_content)策略违规引起。出于安全考虑，浏览器不允许 JS 代码获知错误的真实原因，请检查控制台。 |
| ERR_FR_TOO_MANY_REDIRECTS | 请求重定向次数过多，超过了 axios 配置中指定的最大重定向次数。                           |
| ERR_DEPRECATED            | 使用了 axios 中已废弃的功能或方法。                                                     |
| ERR_BAD_RESPONSE          | 响应无法正确解析或格式异常，通常与 `5xx` 状态码的响应有关。                             |
| ERR_BAD_REQUEST           | 请求格式异常或缺少必要参数，通常与 `4xx` 状态码的响应有关。                             |
| ERR_CANCELED              | 功能或方法被用户通过 AbortSignal（或 CancelToken）显式取消。                            |
| ERR_NOT_SUPPORT           | 当前 axios 环境不支持该功能或方法。                                                     |
| ERR_INVALID_URL           | axios 请求提供了无效的 URL。                                                            |
| ERR_FORM_DATA_DEPTH_EXCEEDED | 在序列化 `params` 或表单数据时，对象超过了配置的 `maxDepth`，默认上限为 100 层。将 FormData 解析为 JSON 时（通过 `axios.formToJSON()`，或以 `Content-Type: application/json` 发送符合规范的 `FormData`（具有 `entries()` 方法）或 HTML 表单时），有固定的 100 层上限，且不受 `maxDepth` 影响。详见 [`paramsSerializer`](/zh/pages/advanced/request-config#paramsserializer) 和 [`formSerializer`](/zh/pages/advanced/request-config#formserializer)。 |

## 处理错误

axios 的默认行为是在请求失败时 reject Promise。不过，你也可以捕获错误并按需处理。以下是捕获错误的示例：

```js
axios.get("/user/12345").catch(function (error) {
  if (error.response) {
    // 请求已发出，服务器返回了不在 2xx 范围内的状态码
    console.log(error.response.data);
    console.log(error.response.status);
    console.log(error.response.headers);
  } else if (error.request) {
    // 请求已发出，但未收到响应
    // `error.request` 在浏览器中是 XMLHttpRequest 实例，在 node.js 中是 http.ClientRequest 实例
    console.log(error.request);
  } else {
    // 在设置请求时触发了错误
    console.log("Error", error.message);
  }
  console.log(error.config);
});
```

## 格式错误的 HTTP(S) URL

如果 `http:` 或 `https:` 请求的 `url` 或 `baseURL` 在协议后缺少 `//`，axios 会拒绝请求。例如，`https:example.com` 和 `https:/example.com` 会以代码为 `ERR_INVALID_URL` 的 `AxiosError` 拒绝，而不会由浏览器或 Node.js URL 解析器静默规范化。请使用 `https://example.com` 等格式正确的 URL。

错误消息会指出有问题的 URL，例如：

```text
Invalid URL "https:example.com": missing "//" after protocol
```

此行为可防止格式错误的 URL 绕过 `baseURL` 或 URL 允许列表。报告的 URL 会先规范化控制字符，并隐藏凭据、查询参数值和片段内容；协议、主机、路径和查询参数名称会保留，以便识别请求。消息级脱敏始终生效，因为 `AxiosError.message` 一定会包含在 `toJSON()` 中；请求配置的 `redact` 选项无法清理已创建的消息。

使用 `validateStatus` 配置选项，可以覆盖默认条件（`status >= 200 && status < 300`）。对于具有 HTTP 状态码的响应，函数返回 `true` 时，响应 Promise 会兑现；返回 `false` 时，Promise 会被拒绝。

```js
axios.get("/user/12345", {
  validateStatus: function (status) {
    return status < 500; // 仅在状态码小于 500 时 resolve
  },
});
```

在此示例中，`404` 响应会使 Promise 兑现，`500` 响应会使 Promise 被拒绝。

使用 `toJSON` 方法，可以获取包含更多错误信息的对象。

```js
axios.get("/user/12345").catch(function (error) {
  console.log(error.toJSON());
});
```

为避免从 `error.config` 中泄露敏感信息，可在请求配置中传入 `redact` 数组。当调用 `AxiosError#toJSON()` 时，匹配的配置键会在任意深度上以不区分大小写的方式被脱敏。除普通对象和 `AxiosHeaders` 之外、带有 `toJSON()` 方法的对象（例如 `URL` 对象）会按原样序列化且不会被扫描，URL 字符串中的凭据也不会被匹配。如需脱敏整个值，请列出父级键，例如 `auth` 或 `proxy`。

```js
axios.get("/user/12345", {
  headers: { Authorization: "Bearer token" },
  redact: ["authorization"]
}).catch(function (error) {
  console.log(error.toJSON().config.headers.Authorization); // [REDACTED ****]
});
```

序列化配置时，`toJSON()` 会直接对匹配的对象键进行脱敏，而不读取其值，因此该键上的 getter 不会执行。以下情况除外：

- `redact` 和 `serializeErrorResponse`，因为 `toJSON()` 必须读取它们才能确定如何处理。
- `AxiosHeaders` 对象中的请求头，因为该对象会先被转换为普通对象，然后才对其键进行脱敏。
- 数组元素。配置中的数组索引不参与匹配，因此 `redact: ['0']` 不会对数组的第一个元素进行脱敏。
- 因带有 `toJSON()` 方法而按原样序列化的对象，其内容仍会被读取。

在响应快照中，嵌套在 `headers` 或 `data` 内的被脱敏键，其 getter 仍会执行。

配置中的 Node agent 会显示为 `[Agent]` 或 `[HttpsProxyAgent]` 之类的标签，而不是其字段，因为遍历正在使用的 agent 的套接字池可能会产生极大的输出，甚至耗尽堆内存。以下内容会被替换为标签：

- 任意深度上位于 `httpAgent` 或 `httpsAgent` 键下的类实例，但 `RegExp`、`URLSearchParams` 以及带有 `toJSON()` 方法的值除外。
- 对 `config.httpAgent` 或 `config.httpsAgent` 上所设 agent 的任何其他引用。
- 没有 `toJSON()` 方法、但具有 Node agent 结构的类实例（具有 `addRequest()` 方法，以及自有数据属性 `sockets`、`freeSockets` 和 `requests`），例如通过作为 `data` 发送的响应流访问到的 agent。

在 agent 键下，普通对象、数组、`Date`、`RegExp` 和 `URLSearchParams` 值，以及带有 `toJSON()` 方法的值，仍按原有方式序列化。如果需要在日志中记录 agent 的详细信息，请直接从 agent 读取。

```js
import https from 'node:https';
import axios from 'axios';

try {
  await axios.get('https://example.com/user/12345', { httpsAgent: new https.Agent() });
} catch (error) {
  console.log(error.toJSON().config.httpsAgent); // '[Agent]'
}
```

## 错误响应快照

默认情况下，`error.toJSON()` 会省略 `response`，以避免循环 JSON。在请求配置或实例默认值中设置 `serializeErrorResponse: true`，即可包含一个 `response` 快照，其中有 `status`、`statusText`、`headers` 和 `data`。快照绝不会包含 `response.config` 或 `response.request`。非布尔值会以 `ERR_BAD_OPTION_VALUE` 被拒绝。

```js
try {
  await axios.get('/user/12345', {
    serializeErrorResponse: true,
    redact: ['authorization', 'set-cookie', 'token'],
  });
} catch (error) {
  console.log(error.toJSON().response);
  // { status: 422, statusText: '...', headers: { ... }, data: { ... } }
}
```

::: warning 警告
快照包含 `set-cookie` 等响应头以及响应体，但不包括[被省略的值](#被省略的值)。在将其写入日志之前，请将 `set-cookie` 和响应体中的敏感键添加到 `redact`。
:::

### 对快照进行脱敏

- `redact` 会在 `headers` 和 `data` 的任意深度上匹配键名，且不区分大小写。数组或 `Set` 的索引（例如 `'0'`）也算作键。
- 列出 `data`、`headers` 或 `statusText` 会替换整个字段。
- 同一个 `redact` 列表同时作用于配置和响应，因此为隐藏请求体或请求头而列出 `data` 或 `headers` 时，响应体或响应头也会被隐藏。
- `status` 永远不会被脱敏，因为错误本身已通过 `error.status` 暴露它，而且错误消息中通常也包含它。
- 字符串响应体（例如文本响应，或解析失败的 JSON）会按原样复制，绝不会被扫描，因此 `redact` 无法脱敏其中的值。如需隐藏整个响应体，请列出 `data`。

### 值的序列化方式

快照遵循 `JSON.stringify` 的规则：

- 响应体中的 `toJSON()` 方法（包括普通对象上的）会以其键名作为参数被调用，并在应用 `redact` 之前展开。
- 原始值的包装对象会被解包。函数和 symbol 会被丢弃，被丢弃的数组元素或数组空位会变为 `null`。
- 数组按索引逐个读取，而不是通过数组自身的 `forEach`。

它与 `JSON.stringify` 有以下不同：

- bigint 会变为字符串，循环引用会被丢弃而不是抛出错误。
- `NaN`、`Infinity`、`-Infinity` 和 `-0` 在快照中保持原值，只有在快照被转换为 JSON 字符串时才会变为 `null` 或 `0`。
- `Set` 会变为由其值组成的数组。
- `__proto__`、`constructor` 和 `prototype` 键会被丢弃。
- 快照中的对象（数组除外）原型为 null，因此 `console.log` 会将其打印为 `[Object: null prototype]`。
- 添加到 `Object.prototype` 或 `Array.prototype` 上的 `toJSON` 会被忽略。快照中的数组带有一个值为 `undefined` 的不可枚举自有属性 `toJSON`，因此日志工具将其字符串化时，也不会执行这类方法。

### 被省略的值

快照会省略：

- 流式响应体和二进制响应体（`Buffer`、`ArrayBuffer`、类型化数组、`DataView`、`Blob` 和 `File`）。
- 嵌套在 `response.data` 中的 axios 错误，包括在其他 realm（例如 iframe 或 `vm` 上下文）中创建的错误。
- 嵌套深度超过 100 层的值。

如果响应体无法读取，则会省略 `data` 或整个 `response`，而 `toJSON()` 不会抛出错误。

### 限制大小

快照本身没有大小限制。请设置 [`maxContentLength`](/zh/pages/advanced/request-config#maxcontentlength) 来限制响应体大小，并注意该限制是否生效取决于适配器：

- Node.js HTTP 适配器会执行该限制。
- fetch 适配器在能够确定大小时执行该限制：根据已声明的 `Content-Length`、在读取响应体时测量、根据 `data:` URL 解码后的估算大小，或在不支持响应流的环境中根据读取完成后的响应体。
- XHR 适配器不执行该限制，因此在使用 XHR 的浏览器中，快照的响应体没有大小上限。

与 `JSON.stringify` 一样，通过多个属性访问到的同一个值会按属性各复制一次。因此，如果自定义 `transformResponse` 生成的数据大量复用对象，快照可能会很大。

### 与 pino 配合使用

pino-std-serializers 7.1.0 及更早版本（pino 10.4.0 使用的版本）中默认的 `err` 序列化器会复制错误的可枚举属性，从不调用 `toJSON()`。使用这些版本时，`serializeErrorResponse` 和 `redact` 不起作用，pino 会记录原始的 `response`。后续版本可能会调用 `toJSON()`。传入一个调用它的自定义 `err` 序列化器，则适用于任何版本：

```js
import axios from 'axios';
import pino from 'pino';

const logger = pino({
  serializers: {
    err: (err) => (axios.isAxiosError(err) ? err.toJSON() : pino.stdSerializers.err(err)),
  },
});
```

## 错误中的响应耗时

当错误携带响应时（例如被 `validateStatus` 拒绝的非 2xx 状态），`error.response.duration` 保存以毫秒为单位的适配器耗时。并非所有错误都有响应：网络错误、超时和取消都没有 `error.response`，因此也没有耗时。读取前请先检查是否存在响应：

```js
try {
  await axios.get('/users');
} catch (error) {
  if (axios.isAxiosError(error) && error.response) {
    console.log(error.response.status, error.response.duration);
  }
}
```

严格 JSON 解析失败时，附加在错误上的响应仍会保留耗时。该值的具体含义请参阅[响应耗时](/zh/pages/advanced/response-schema#响应耗时)。

## 包装的错误堆栈

当 axios 包装底层错误（例如 Node.js 套接字或 DNS 故障）时，原始错误仍可通过 `error.cause` 访问。包装后的 `error.stack` 还会在 `Caused by:` 行之后包含被包装错误的堆栈，因此只读取 `stack` 的错误上报工具也能看到底层故障。axios 帧和重建的调用方帧排在前面，后面原样附上被包装的堆栈：

```text
Error: getaddrinfo ENOTFOUND api.example.invalid
    at AxiosError.from (.../axios/lib/core/AxiosError.js)
    ...
    at Axios.request (.../axios/lib/core/Axios.js)
    at async loadUser (/app/users.js:4:5)
Caused by: Error: getaddrinfo ENOTFOUND api.example.invalid
    at GetAddrInfoReqWrap.onlookupall [as oncomplete] (node:dns:...)
```

如需以编程方式访问，请使用 `error.cause`；它就是同一个原始错误对象：

```js
try {
  await axios.get('https://api.example.invalid/users');
} catch (error) {
  if (axios.isAxiosError(error) && error.cause) {
    console.log(error.cause.code); // 例如 'ENOTFOUND'
  }
}
```

请注意以下几点：

- `error.toJSON().stack` 也会返回这个组合后的字符串。它是原样输出的诊断信息：`redact` 不会清理堆栈字符串。
- 已经会打印 `error.cause` 的、支持 cause 的工具可能会将部分堆栈内容显示两次。
- 只有通过 `AxiosError.from()` 包装、且其 cause 具有可用堆栈的错误才会增加该部分。缺失、为空或无法读取的堆栈会被跳过。
- 每次包装已经包装过的错误都会再增加一个嵌套部分，因此字符串会随每次包装而变长。
- 在 `AxiosError.from()` 的 `customProps` 参数中传入的 `stack` 仍会替换生成的堆栈。
- `Caused by:` 标记是诊断文本，并非可供解析的稳定格式。
- 包装无法恢复平台从未提供的细节。例如，浏览器 XHR 的 `Network Error` 通常没有底层错误堆栈，因此被隐藏的 CORS、DNS 或 TLS 原因仍然无法获取。

## 处理超时

对于 Axios 自身的超时错误，`http` 和 `xhr` 适配器默认以 `ECONNABORTED` 拒绝请求。设置 `transitional.clarifyTimeoutError: true` 可使这两个适配器返回 `ETIMEDOUT`。无论此选项如何设置，`fetch` 适配器都会返回 `ETIMEDOUT`。

```js
async function fetchWithTimeout() {
  try {
    const response = await axios.get("https://example.com/data", {
      timeout: 5000, // 5 秒
      transitional: {
        // 让 http 和 xhr 适配器在请求超时时返回 ETIMEDOUT。
        clarifyTimeoutError: true,
      },
    });

    console.log("Response:", response.data);
  } catch (error) {
    if (axios.isAxiosError(error)) {
      if (error.code === "ECONNABORTED" || error.code === "ETIMEDOUT") {
        console.error("请求超时，请重试。");
        return;
      }

      console.error("Axios 错误：", error.message);
      return;
    }

    console.error("意外错误：", error);
  }
}
```

::: tip 在生产环境中始终设置 `timeout`
若不设置超时，停滞的请求可能会无限挂起。匹配的配置选项请参阅 [`timeout`](/zh/pages/advanced/request-config#timeout) 与 [`transitional.clarifyTimeoutError`](/zh/pages/advanced/request-config#transitional)。
:::
