# Pre-Release Changelog

## Unreleased

## Features

## Bug Fixes

- **Node HTTP adapter - one socket error listener across axios copies:** When several copies of axios run in the same process and share Node's keep-alive agents, the copies that include this change now share one axios `error` listener per pooled socket; a copy from an earlier release still adds its own. Copies come from nested `node_modules`, SDKs that bundle axios, or application bundles evaluated in their own `vm` context. Previously each copy added its own, because the socket's listener and owner markers were module-local symbols. Since v1.15.2, a socket that served ten or more copies therefore logged `MaxListenersExceededWarning: Possible EventEmitter memory leak detected. 11 error listeners added to [TLSSocket]`, and each listener kept its copy's module reachable while the socket stayed open. The markers now come from the global symbol registry (`Symbol.for('axios.http.socketListener')` and `Symbol.for('axios.http.currentReq')`), so the first copy's listener routes a socket error to whichever copy's request currently owns the socket. The `free` listener that releases the socket's owner when the agent takes the socket back ([#11542](https://github.com/axios/axios/pull/11542)) is installed with it, so the copies share that listener too. A single copy behaves as before. No public API or type changes. (**[#11554](https://github.com/axios/axios/issues/11554)**, **[#11555](https://github.com/axios/axios/pull/11555)**)
- **AxiosHeaders.accessor registry persistence and isolation:** `AxiosHeaders.accessor()` now preserves its internal accessor registry across calls instead of overwriting it via a duplicate assignment (`this[$internals] = this[$internals] = { accessors: {} }`). Previously, re-registering an existing built-in shortcut such as `Content-Type` overwrote its reserved-name getter/setter descriptors on `AxiosHeaders.prototype` with read-only data properties, causing subsequent assignments like `headers.set('getContentType', ...)` to throw a `TypeError`. The registry now uses a null-prototype map isolated per constructor (inheriting parent registrations along the constructor prototype chain), so header names present on `Object.prototype` (such as `constructor` or polluted keys) register normally, subclass registrations do not leak across constructors, and empty or nullish header names are ignored instead of defining spurious prototype properties. No public API or type changes. ([#11574](https://github.com/axios/axios/pull/11574))

## Documentation

- **v1.23.0 release notes and docs:** Added the published v1.23.0 release notes to `CHANGELOG.md` with two wording corrections about error serialization, cleared the entries that release shipped from `PRE_RELEASE_CHANGELOG.md`, and applied and cleared both pending `PRE_RELEASE_DOCS.md` entries. The README and the English, Spanish, French, and Chinese docs now cover the `serializeErrorResponse` option (what the `AxiosError#toJSON()` response snapshot contains, how `redact` applies to it, which values are omitted, size limits per adapter, and use with pino, by version) and the labels that replace Node agents in the serialized config. Documentation only; no runtime, public API, or type changes. ([#11645](https://github.com/axios/axios/pull/11645))

## Maintenance

<!-- Record test-only changes, internal refactors, tooling, dependency updates, and CI changes without a user-visible behavior change here. -->
