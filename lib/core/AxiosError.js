'use strict';

import utils from '../utils.js';
import AxiosHeaders from './AxiosHeaders.js';

export const REDACTED = '[REDACTED ****]';

function hasOwnOrPrototypeToJSON(source) {
  if (utils.hasOwnProp(source, 'toJSON')) {
    return true;
  }

  let prototype = Object.getPrototypeOf(source);

  while (prototype && prototype !== Object.prototype) {
    if (utils.hasOwnProp(prototype, 'toJSON')) {
      return true;
    }

    prototype = Object.getPrototypeOf(prototype);
  }

  return false;
}

// Build a plain-object snapshot of `config` and replace the value of any key
// (case-insensitive) listed in `redactKeys` with REDACTED. Walks through arrays
// and AxiosHeaders, and short-circuits on circular references.
function redactConfig(config, redactKeys) {
  const lowerKeys = new Set(redactKeys.map((k) => String(k).toLowerCase()));
  const seen = [];

  const visit = (source) => {
    if (source === null || typeof source !== 'object') return source;
    if (utils.isBuffer(source)) return source;
    if (seen.indexOf(source) !== -1) return undefined;

    if (source instanceof AxiosHeaders) {
      source = source.toJSON();
    }

    seen.push(source);

    let result;
    if (utils.isArray(source)) {
      result = [];
      source.forEach((v, i) => {
        const reducedValue = visit(v);
        if (!utils.isUndefined(reducedValue)) {
          result[i] = reducedValue;
        }
      });
    } else {
      if (!utils.isPlainObject(source) && hasOwnOrPrototypeToJSON(source)) {
        seen.pop();
        return source;
      }

      result = Object.create(null);
      for (const [key, value] of Object.entries(source)) {
        const reducedValue = lowerKeys.has(key.toLowerCase()) ? REDACTED : visit(value);
        if (!utils.isUndefined(reducedValue)) {
          result[key] = reducedValue;
        }
      }
    }

    seen.pop();
    return result;
  };

  return visit(config);
}

function isAxiosErrorLike(value) {
  return (
    value &&
    typeof value === 'object' &&
    (value instanceof AxiosError || value.isAxiosError === true)
  );
}

function isUnsafeSnapshotKey(key) {
  return key === '__proto__' || key === 'constructor' || key === 'prototype';
}

// Response bodies are controlled by the server, so the snapshot only walks this
// many levels deep. Deeper values are omitted, like cyclic back-edges, which
// keeps `toJSON()` well clear of the call stack limit.
const MAX_SNAPSHOT_DEPTH = 100;

// Binary bodies are omitted rather than copied byte by byte into the snapshot.
function isBinarySnapshotValue(value) {
  return (
    utils.isArrayBuffer(value) ||
    utils.isArrayBufferView(value) ||
    utils.isBlob(value) ||
    utils.isFile(value)
  );
}

// Cycle-safe plain snapshot for error response payloads. Expands custom `toJSON`
// hooks (on plain objects too) before applying `redact` keys so secrets cannot
// bypass redaction. Like `JSON.stringify`, a `toJSON` result is not expanded a
// second time, and a hook returning its own object serializes that object's
// fields. Functions (including `toJSON` hooks) and symbols are dropped and
// bigints become strings, so the snapshot is always safe to `JSON.stringify`.
// Axios errors, streams and binary bodies are omitted. Returns undefined instead
// of throwing when the value cannot be read (for example, a throwing getter).
function snapshotErrorResponseValue(source, redactKeys) {
  const lowerKeys = new Set((redactKeys || []).map((k) => String(k).toLowerCase()));
  const seen = [];

  const visit = (value, depth, isToJSONResult) => {
    if (typeof value === 'bigint') {
      return value.toString();
    }
    if (typeof value === 'function' || typeof value === 'symbol') {
      return undefined;
    }
    if (value === null || typeof value !== 'object') {
      return value;
    }
    if (
      depth > MAX_SNAPSHOT_DEPTH ||
      isBinarySnapshotValue(value) ||
      utils.isStream(value) ||
      utils.isReadableStream(value) ||
      isAxiosErrorLike(value) ||
      seen.indexOf(value) !== -1
    ) {
      return undefined;
    }

    // Only hooks on the value or its own prototype chain are used, so a
    // polluted `Object.prototype.toJSON` is never called. The property is read
    // once, so a getter cannot return a different hook from the one checked.
    let hook;
    if (!isToJSONResult && hasOwnOrPrototypeToJSON(value)) {
      try {
        hook = value.toJSON;
      } catch (err) {
        return undefined;
      }
    }

    if (utils.isFunction(hook)) {
      let expanded;
      try {
        expanded = hook.call(value);
      } catch (err) {
        return undefined;
      }
      // A hook that returns its own object falls through and serializes that
      // object's fields. Otherwise keep the source in `seen` while walking the
      // result, so a result that points back at it is treated as a cycle.
      if (expanded !== value) {
        seen.push(value);
        const result = visit(expanded, depth, true);
        seen.pop();
        return result;
      }
    }

    seen.push(value);

    let result;
    if (typeof Set !== 'undefined' && value instanceof Set) {
      result = [];
      for (const v of value) {
        const reducedValue = visit(v, depth + 1, false);
        if (!utils.isUndefined(reducedValue)) {
          result.push(reducedValue);
        }
      }
    } else if (utils.isArray(value)) {
      result = [];
      value.forEach((v, i) => {
        const reducedValue = visit(v, depth + 1, false);
        if (!utils.isUndefined(reducedValue)) {
          result[i] = reducedValue;
        }
      });
    } else {
      result = Object.create(null);
      for (const [key, nested] of Object.entries(value)) {
        if (isUnsafeSnapshotKey(key)) {
          continue;
        }
        const reducedValue = lowerKeys.has(key.toLowerCase())
          ? REDACTED
          : visit(nested, depth + 1, false);
        if (!utils.isUndefined(reducedValue)) {
          result[key] = reducedValue;
        }
      }
    }

    seen.pop();
    return result;
  };

  try {
    return visit(source, 0, false);
  } catch (err) {
    return undefined;
  }
}

// Build a plain-object snapshot of the error `response` without `config` or
// `request` references that would re-introduce circular JSON issues (#4836).
function serializeErrorResponse(response, redactKeys) {
  if (!response || typeof response !== 'object') {
    return undefined;
  }

  const keys = utils.isArray(redactKeys) ? redactKeys : [];
  const lowerKeys = new Set(keys.map((k) => String(k).toLowerCase()));
  const snapshot = Object.create(null);

  if (utils.hasOwnProp(response, 'status')) {
    snapshot.status = lowerKeys.has('status') ? REDACTED : response.status;
  }

  if (utils.hasOwnProp(response, 'statusText')) {
    snapshot.statusText = lowerKeys.has('statustext') ? REDACTED : response.statusText;
  }

  if (utils.hasOwnProp(response, 'headers') && response.headers != null) {
    if (lowerKeys.has('headers')) {
      snapshot.headers = REDACTED;
    } else {
      const serializedHeaders = snapshotErrorResponseValue(response.headers, keys);
      if (!utils.isUndefined(serializedHeaders)) {
        snapshot.headers = serializedHeaders;
      }
    }
  }

  if (utils.hasOwnProp(response, 'data')) {
    if (lowerKeys.has('data')) {
      snapshot.data = REDACTED;
    } else {
      const serializedData = snapshotErrorResponseValue(response.data, keys);
      if (!utils.isUndefined(serializedData)) {
        snapshot.data = serializedData;
      }
    }
  }

  return snapshot;
}

function stringifySafely(value) {
  try {
    return String(value);
  } catch (err) {
    return '';
  }
}

function aggregateErrorMessage(error) {
  const message = error.errors
    .map((entry) => {
      try {
        return entry && entry.message ? stringifySafely(entry.message) : stringifySafely(entry);
      } catch (err) {
        return '';
      }
    })
    .filter(Boolean)
    .join('; ');

  return message || error.name || 'AggregateError';
}

// Shared with `Axios.prototype.request`, which splices the reconstructed
// caller frames in ahead of this marker.
export const CAUSED_BY_SEPARATOR = '\nCaused by: ';
const $causeStack = Symbol('causeStack');

// Match the section we appended, not marker-like text in an error message or
// a replacement stack supplied by the caller. Do not re-read the cause's stack.
export function getCauseStackIndex(error, stack) {
  const causeStack = utils.hasOwnProp(error, $causeStack) && error[$causeStack];

  return causeStack && stack.endsWith(causeStack) ? stack.length - causeStack.length : -1;
}

/**
 * Append the stack of a wrapped error to `target.stack`.
 *
 * `cause` already exposes the original error for tooling that walks the standard
 * cause chain, but many error reporters read `stack` and nothing else. Inlining
 * the wrapped stack there means those reporters surface the underlying failure
 * instead of the axios frames that normalized it (see #6670).
 *
 * Every read is defensive: a custom `Error.prepareStackTrace` hook, a runtime
 * without stack support, or a replaced `stack` property can leave the value
 * missing, non-string, or read-only, and normalizing an error must not throw
 * because of that.
 *
 * @param {Error} target The AxiosError being built.
 * @param {Error} source The error being wrapped.
 *
 * @returns {void}
 */
function appendCauseStack(target, source) {
  try {
    const sourceStack = source && source.stack;

    if (typeof sourceStack !== 'string' || !sourceStack) {
      return;
    }

    const targetStack = target.stack;

    if (typeof targetStack !== 'string' || !targetStack) {
      return;
    }

    // Each call to `from()` creates a fresh target. Re-wrapping includes the
    // previous stack verbatim, adding one cause section per wrap.
    const causeStack = CAUSED_BY_SEPARATOR + sourceStack;
    target.stack = targetStack + causeStack;
    Object.defineProperty(target, $causeStack, { __proto__: null, value: causeStack });
  } catch (e) {
    // Ignore failures from custom stack hooks or un-writable stack properties.
  }
}

class AxiosError extends Error {
  static from(error, code, config, request, response, customProps) {
    // `AggregateError` (thrown by Node on dual-stack/Happy-Eyeballs connection
    // failures) has an empty `message`; its detail lives in `errors[]`. Without
    // this, the wrapped error surfaces with a blank message (see #6721).
    let message = error.message;
    if (!message && utils.isArray(error.errors) && error.errors.length) {
      message = aggregateErrorMessage(error);
    }

    const axiosError = new AxiosError(message, code || error.code, config, request, response);
    // Match native `Error` `cause` semantics: non-enumerable. The wrapped
    // error often carries circular internals (sockets, requests, agents), so
    // an enumerable `cause` makes structured loggers (pino/winston) and any
    // own-property walk throw "Converting circular structure to JSON".
    // Regression from #6982; see #7205. `__proto__: null` mirrors the
    // `message` descriptor below (prototype-pollution-safe descriptor).
    Object.defineProperty(axiosError, 'cause', {
      __proto__: null,
      value: error,
      writable: true,
      enumerable: false,
      configurable: true,
    });
    axiosError.name = error.name;

    // Inline the wrapped stack for reporters that read only `stack`; the `cause`
    // property above already covers cause-aware tooling.
    appendCauseStack(axiosError, error);

    // Preserve status from the original error if not already set from response
    if (error.status != null && axiosError.status == null) {
      axiosError.status = error.status;
    }

    customProps && Object.assign(axiosError, customProps);
    return axiosError;
  }

  /**
   * Create an Error with the specified message, config, error code, request and response.
   *
   * @param {string} message The error message.
   * @param {string} [code] The error code (for example, 'ECONNABORTED').
   * @param {Object} [config] The config.
   * @param {Object} [request] The request.
   * @param {Object} [response] The response.
   *
   * @returns {Error} The created error.
   */
  constructor(message, code, config, request, response) {
    super(message);

    // Make message enumerable to maintain backward compatibility
    // The native Error constructor sets message as non-enumerable,
    // but axios < v1.13.3 had it as enumerable
    Object.defineProperty(this, 'message', {
      // Null-proto descriptor so a polluted Object.prototype.get cannot turn
      // this data descriptor into an accessor descriptor on the way in.
      __proto__: null,
      value: message,
      enumerable: true,
      writable: true,
      configurable: true,
    });

    this.name = 'AxiosError';
    this.isAxiosError = true;
    code && (this.code = code);
    config && (this.config = config);
    request && (this.request = request);
    if (response) {
      this.response = response;
      this.status = response.status;
    }
  }

  toJSON() {
    // Opt-in redaction: when the request config carries a `redact` array, the
    // value of any matching key (case-insensitive, at any depth) is replaced
    // with REDACTED in the serialized snapshot. Undefined or empty leaves the
    // existing serialization behavior unchanged.
    const config = this.config;
    const redactKeys = config && utils.hasOwnProp(config, 'redact') ? config.redact : undefined;
    const serializedConfig =
      utils.isArray(redactKeys) && redactKeys.length > 0
        ? redactConfig(config, redactKeys)
        : utils.toJSONObject(config);

    const serializeResponse =
      config &&
      utils.hasOwnProp(config, 'serializeErrorResponse') &&
      config.serializeErrorResponse === true;

    const json = {
      // Standard
      message: this.message,
      name: this.name,
      // Microsoft
      description: this.description,
      number: this.number,
      // Mozilla
      fileName: this.fileName,
      lineNumber: this.lineNumber,
      columnNumber: this.columnNumber,
      stack: this.stack,
      // Axios
      config: serializedConfig,
      code: this.code,
      status: this.status,
    };

    if (serializeResponse && this.response) {
      // Loggers call toJSON() while handling an error, so a response that
      // cannot be snapshotted is left out instead of throwing.
      let serializedResponse;
      try {
        serializedResponse = serializeErrorResponse(this.response, redactKeys);
      } catch (err) {
        serializedResponse = undefined;
      }
      if (serializedResponse !== undefined) {
        json.response = serializedResponse;
      }
    }

    return json;
  }
}

// This can be changed to static properties as soon as the parser options in .eslint.cjs are updated.
AxiosError.ERR_BAD_OPTION_VALUE = 'ERR_BAD_OPTION_VALUE';
AxiosError.ERR_BAD_OPTION = 'ERR_BAD_OPTION';
AxiosError.ECONNABORTED = 'ECONNABORTED';
AxiosError.ETIMEDOUT = 'ETIMEDOUT';
AxiosError.ECONNREFUSED = 'ECONNREFUSED';
AxiosError.ERR_NETWORK = 'ERR_NETWORK';
AxiosError.ERR_FR_TOO_MANY_REDIRECTS = 'ERR_FR_TOO_MANY_REDIRECTS';
AxiosError.ERR_DEPRECATED = 'ERR_DEPRECATED';
AxiosError.ERR_BAD_RESPONSE = 'ERR_BAD_RESPONSE';
AxiosError.ERR_BAD_REQUEST = 'ERR_BAD_REQUEST';
AxiosError.ERR_CANCELED = 'ERR_CANCELED';
AxiosError.ERR_NOT_SUPPORT = 'ERR_NOT_SUPPORT';
AxiosError.ERR_INVALID_URL = 'ERR_INVALID_URL';
AxiosError.ERR_FORM_DATA_DEPTH_EXCEEDED = 'ERR_FORM_DATA_DEPTH_EXCEEDED';

export default AxiosError;
