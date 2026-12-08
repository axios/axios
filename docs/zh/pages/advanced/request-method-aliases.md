# 请求别名

axios 提供了一组发起 HTTP 请求的别名方法，这些别名是 `request` 方法的快捷方式，设计简洁、使用方便。

axios 尽量遵循 RFC 7231 和 RFC 5789 规范，别名方法与这些规范中定义的 HTTP 方法保持一致。

### `axios`

axios 可以通过仅传入配置对象来发起 HTTP 请求，完整的配置对象文档见[此处](/zh/pages/advanced/request-config)。

```ts
axios<T, R, D, P>(
  url: string | AxiosRequestConfig<D, P>,
  config?: AxiosRequestConfig<D, P>
): Promise<R>;
```

请求方法的泛型参数顺序为 `<T, R, D, P>`：响应数据、自定义响应、请求数据和查询参数。`P` 添加在最后，因此现有的显式 `T`、`R` 和 `D` 参数含义保持不变。未提供自定义 `R` 时，默认 `AxiosResponse` 会在 `response.config` 中保留 `D` 和 `P`。

## 方法别名

以下是可用的请求别名方法：

### `request`

`request` 方法是发起 HTTP 请求的主方法，接受一个配置对象并返回解析为响应对象的 Promise，可用于发起任意类型的 HTTP 请求。

```ts
axios.request<T, R, D, P>(config: AxiosRequestConfig<D, P>): Promise<R>;
```

### `get`

`get` 方法用于发起 GET 请求，接受 URL 和可选配置对象，返回解析为响应对象的 Promise。

```ts
axios.get<T, R, D, P>(url: string, config?: AxiosRequestConfig<D, P>): Promise<R>;
```

### `delete`

`delete` 方法用于发起 DELETE 请求，接受 URL 和可选配置对象，返回解析为响应对象的 Promise。

```ts
axios.delete<T, R, D, P>(url: string, config?: AxiosRequestConfig<D, P>): Promise<R>;
```

### `head`

`head` 方法用于发起 HEAD 请求，接受 URL 和可选配置对象，返回解析为响应对象的 Promise。

```ts
axios.head<T, R, D, P>(url: string, config?: AxiosRequestConfig<D, P>): Promise<R>;
```

### `options`

`options` 方法用于发起 OPTIONS 请求，接受 URL 和可选配置对象，返回解析为响应对象的 Promise。

```ts
axios.options<T, R, D, P>(url: string, config?: AxiosRequestConfig<D, P>): Promise<R>;
```

### `post`

`post` 方法用于发起 POST 请求，接受 URL、可选数据对象和可选配置对象，返回解析为响应对象的 Promise。

```ts
axios.post<T, R, D, P>(url: string, data?: D, config?: AxiosRequestConfig<D, P>): Promise<R>;
```

### `put`

`put` 方法用于发起 PUT 请求，接受 URL、可选数据对象和可选配置对象，返回解析为响应对象的 Promise。

```ts
axios.put<T, R, D, P>(url: string, data?: D, config?: AxiosRequestConfig<D, P>): Promise<R>;
```

### `patch`

`patch` 方法用于发起 PATCH 请求，接受 URL、可选数据对象和可选配置对象，返回解析为响应对象的 Promise。

```ts
axios.patch<T, R, D, P>(url: string, data?: D, config?: AxiosRequestConfig<D, P>): Promise<R>;
```

### `query`

`query` 方法用于发起 QUERY 请求，这是一种安全且幂等的、可以携带请求体的方法。它接受 URL、可选数据对象和可选配置对象，返回解析为响应对象的 Promise。当读取类操作的参数过于复杂或敏感、不适合放在 URL 中时，可以使用该方法。

```ts
axios.query<T, R, D, P>(url: string, data?: D, config?: AxiosRequestConfig<D, P>): Promise<R>;
```

```js
// 将复杂的搜索条件作为请求体发送
const { data } = await axios.query("/api/search", {
  selector: ["name", "email"],
  filter: { active: true, role: "admin" },
});
```

::: warning 草案规范
QUERY 方法目前由 IETF 的 [Internet-Draft](https://datatracker.ietf.org/doc/draft-ietf-httpbis-safe-method-w-body/) 定义，尚未成为正式标准。其语义乃至方法名称都可能在最终发布前发生变化，并且服务器、代理和 CDN 的支持情况参差不齐。在用于生产环境之前，请确认你的整个链路都能够正确处理 `QUERY` 请求。
:::

### `getUri`

`getUri` 方法在不发起请求的情况下为给定配置构建 URL。它会应用 `baseURL`、`params` 和 `paramsSerializer`，并执行与请求相同的 url 检查。可用于构建链接、调试序列化逻辑，或在另一个请求中复用解析后的 URL。

`getUri` 不会运行请求拦截器，因此拦截器设置的 url、`params` 或 `baseURL` 不会反映在结果中。

```ts
axios.getUri(config?: AxiosRequestConfig): string;
```

```js
const url = axios.getUri({
  url: "/users",
  baseURL: "https://api.example.com",
  params: { active: true, role: "admin" },
});
// "https://api.example.com/users?active=true&role=admin"
```

::: tip
在实例上调用 `getUri`（`instance.getUri(config)`）会继承该实例的 `baseURL`、`params` 和 `paramsSerializer` 默认值。
:::

当 url 为 `null` 或 `undefined` 且未设置 `baseURL` 时，axios 会像处理请求一样先解析适配器：未知的适配器名称会抛出不带 `code` 的 `AxiosError`（`Unknown adapter`），在当前环境中不可用的适配器（例如 Node.js 中的 `xhr`）会抛出 `ERR_NOT_SUPPORT`。对于内置适配器，`getUri` 随后会抛出代码为 `ERR_INVALID_URL` 的 `AxiosError`，与请求被拒绝的方式相同。自定义适配器，或由 Node.js HTTP 适配器处理的 `socketPath`，可以免于这项检查，但不会为 `getUri` 提供 URL：`getUri` 仍然根据 `url` 和 `params` 构建结果，因此会返回 `null`、`undefined` 或仅包含查询字符串的值，例如 `?q=1`。空字符串 url 仍然被接受。由于拦截器不会运行，url 只会由拦截器设置的配置也会使 `getUri` 抛出错误。

```js
axios.getUri({ params: { q: 1 } });
// 抛出 AxiosError (ERR_INVALID_URL)

axios.getUri({ url: "", params: { q: 1 } });
// "?q=1"
```

## 表单数据快捷方法

这些方法与上述对应方法等价，但会预设 `Content-Type` 为 `multipart/form-data`，是上传文件或提交 HTML 表单的推荐方式。

### `postForm`

```ts
axios.postForm<T, R, D, P>(url: string, data?: D, config?: AxiosRequestConfig<D, P>): Promise<R>;
```

```js
// 从浏览器文件输入框上传文件
await axios.postForm("/api/upload", {
  file: document.querySelector("#fileInput").files[0],
  description: "Profile photo",
});
```

### `putForm`

```ts
axios.putForm<T, R, D, P>(url: string, data?: D, config?: AxiosRequestConfig<D, P>): Promise<R>;
```

```js
// 用表单数据替换资源
await axios.putForm("/api/users/1/avatar", {
  avatar: document.querySelector("#avatarInput").files[0],
});
```

### `patchForm`

```ts
axios.patchForm<T, R, D, P>(url: string, data?: D, config?: AxiosRequestConfig<D, P>): Promise<R>;
```

```js
// 使用表单数据更新特定字段
await axios.patchForm("/api/users/1", {
  displayName: "New Name",
  avatar: document.querySelector("#avatarInput").files[0],
});
```

::: tip
`postForm`、`putForm` 和 `patchForm` 接受与基础方法相同的所有数据类型——普通对象、`FormData`、`FileList` 以及 `HTMLFormElement`。更多示例请参阅[文件上传](/zh/pages/advanced/file-posting)。
:::
