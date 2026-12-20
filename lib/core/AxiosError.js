'use strict';

import utils from '../utils.js';
import AxiosHeaders from './AxiosHeaders.js';

export const REDACTED = '[REDACTED ****]';
export const UNREADABLE = utils.UNREADABLE;

// A Node agent keeps `sockets`, `freeSockets`, and `requests` maps whose
// sockets and requests share subgraphs, most of all Node's timer lists when a
// `timeout` is set. The snapshot walk serializes a shared subgraph once for
// every path that reaches it, so a logged AxiosError could grow without bound
// and exhaust the heap (#11145). During serialization, without mutating the
// live config, a bounded '[Name]' label replaces:
// - a class instance stored under an httpAgent/httpsAgent key at any depth;
// - any other reference, under any key or in an array or Set, to the agent
//   stored as an own data property at config.httpAgent or config.httpsAgent;
// - an object under any key that has the shape of a Node agent: an
//   addRequest() method and own sockets, freeSockets, and requests data
//   properties, such as the agent of a request reached through a stream
//   passed as `data`. The shape check never invokes a getter.
// Under the agent keys, plain objects, arrays, Date, RegExp, URLSearchParams,
// and values with their own or an inherited toJSON keep their usual
// serialization; other class instances, including Map, Set, and typed arrays,
// are labeled. A value with a toJSON method is never labeled by its shape.
// Agents set through a getter or inherited by the config are not collected
// for the identity check; the value at an agent key is inspected (no getter
// runs) even when that key is redacted.
const AGENT_KEYS = ['httpAgent', 'httpsAgent'];
const MAX_AGENT_LABEL_LENGTH = 100;

// The prototype walks below stop at an object they have already visited, so a
// Proxy whose getPrototypeOf trap returns a cycle cannot loop forever.
function hasOwnOrPrototypeToJSON(source) {
  if (utils.hasOwnProp(source, 'toJSON')) {
    return true;
  }

  const seen = new Set([source]);
  let prototype = Object.getPrototypeOf(source);

  while (prototype && prototype !== Object.prototype && !seen.has(prototype)) {
    if (utils.hasOwnProp(prototype, 'toJSON')) {
      return true;
    }

    seen.add(prototype);
    prototype = Object.getPrototypeOf(prototype);
  }

  return false;
}

function isAgentLike(value) {
  if (!utils.isObject(value)) {
    return false;
  }

  try {
    return !(
      utils.isPlainObject(value) ||
      utils.isArray(value) ||
      hasOwnOrPrototypeToJSON(value) ||
      utils.isDate(value) ||
      utils.isRegExp(value) ||
      utils.isURLSearchParams(value)
    );
  } catch (e) {
    // an object that cannot be inspected is labeled rather than walked
    return true;
  }
}

// Return the value of a data property found on `source` (or, with
// `inherited`, on its prototype chain) without invoking an accessor. A missing
// key or an accessor gives undefined.
function readDataProperty(source, key, inherited) {
  const seen = new Set();
  let target = source;

  while (target && !seen.has(target)) {
    seen.add(target);
    const descriptor = Object.getOwnPropertyDescriptor(target, key);

    if (descriptor) {
      return 'value' in descriptor ? descriptor.value : undefined;
    }

    if (!inherited) {
      return undefined;
    }

    target = Object.getPrototypeOf(target);
  }

  return undefined;
}

// The pool maps are own data properties of every Node agent instance, so a
// polluted Object.prototype cannot make an ordinary object match. The check
// reads property descriptors only, so no getter runs, including one on a key
// that `redact` will mask.
function hasAgentShape(value) {
  try {
    return (
      utils.isObject(readDataProperty(value, 'sockets')) &&
      utils.isObject(readDataProperty(value, 'freeSockets')) &&
      utils.isObject(readDataProperty(value, 'requests')) &&
      utils.isFunction(readDataProperty(value, 'addRequest', true)) &&
      !utils.isPlainObject(value) &&
      !hasOwnOrPrototypeToJSON(value)
    );
  } catch (e) {
    // an object that cannot be inspected keeps its usual serialization
    return false;
  }
}

function agentLabel(value) {
  let name;
  try {
    const ctor = value.constructor;
    name = ctor && ctor.name;
  } catch (e) {
    // a throwing constructor or name accessor still gets the generic label
  }
  const isUsableName =
    typeof name === 'string' && name.length > 0 && name.length <= MAX_AGENT_LABEL_LENGTH;
  return `[${isUsableName ? name : 'Agent'}]`;
}

// Collect the agents set directly on the config so other references to the
// same instance are labeled too. Only own data properties are read, so no
// getter runs here.
function createAgentReplacer(config) {
  const knownAgents = new Set();

  if (utils.isObject(config)) {
    for (const key of AGENT_KEYS) {
      let descriptor;
      try {
        descriptor = Object.getOwnPropertyDescriptor(config, key);
      } catch (e) {
        // a config whose own properties cannot be read is still serialized
        continue;
      }
      if (descriptor && 'value' in descriptor && isAgentLike(descriptor.value)) {
        knownAgents.add(descriptor.value);
      }
    }
  }

  return (value, key) => {
    if (
      utils.isObject(value) &&
      (knownAgents.has(value) ||
        (AGENT_KEYS.includes(key) && isAgentLike(value)) ||
        hasAgentShape(value))
    ) {
      return agentLabel(value);
    }

    return value;
  };
}

// Build a plain-object snapshot of `config` and replace the value of any key
// (case-insensitive) listed in `redactKeys` with REDACTED, without reading that
// key's value. Walks through arrays and AxiosHeaders, passes every other child
// through `replaceAgent` before visiting it, and short-circuits on circular
// references.
function redactConfig(config, redactKeys, replaceAgent) {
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
        const reducedValue = visit(replaceAgent(v, i));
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
      for (const key of Object.keys(source)) {
        if (lowerKeys.has(key.toLowerCase())) {
          result[key] = REDACTED;
          continue;
        }

        let value;
        try {
          value = source[key];
        } catch (err) {
          // A config accessor that throws must not make error logging throw.
          result[key] = UNREADABLE;
          continue;
        }

        const reducedValue = visit(replaceAgent(value, key));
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
    const replaceAgent = createAgentReplacer(config);
    const serializedConfig =
      utils.isArray(redactKeys) && redactKeys.length > 0
        ? redactConfig(config, redactKeys, replaceAgent)
        : utils.toJSONObject(config, replaceAgent);

    return {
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
