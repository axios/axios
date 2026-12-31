'use strict';

import utils from '../utils.js';
import AxiosHeaders from './AxiosHeaders.js';

export const REDACTED = '[REDACTED ****]';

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

  // Hooks on the shared built-in prototypes come from prototype pollution, not
  // from the value's own class, so they are never used.
  while (
    prototype &&
    prototype !== Object.prototype &&
    prototype !== Array.prototype &&
    !seen.has(prototype)
  ) {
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
        const reducedValue = lowerKeys.has(key.toLowerCase())
          ? REDACTED
          : visit(replaceAgent(source[key], key));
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

// A response body is parsed server data, so a plain object carrying
// `isAxiosError: true` is not treated as an error. Only real errors are. The
// internal `[[ErrorData]]` check also matches an error from another realm (an
// iframe or a `vm` context), which fails `instanceof` here.
function isAxiosErrorLike(value) {
  if (value instanceof AxiosError) {
    return true;
  }
  if (!(value instanceof Error) && Object.prototype.toString.call(value) !== '[object Error]') {
    return false;
  }
  return utils.hasOwnProp(value, 'isAxiosError') && value.isAxiosError === true;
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

// Arrays keep their prototype so callers can still use array methods on the
// snapshot. A non-enumerable own `toJSON` set to undefined shadows any hook a
// polluted `Array.prototype` or `Object.prototype` adds, and `JSON.stringify`
// ignores it because it is not a function.
function createSnapshotArray(length) {
  const array = new Array(length);
  Object.defineProperty(array, 'toJSON', { __proto__: null, value: undefined });
  return array;
}

// Define each element as an own property, so neither an accessor nor a value
// that a polluted `Array.prototype` adds at that index is ever used.
function setSnapshotElement(array, index, value) {
  Object.defineProperty(array, index, {
    __proto__: null,
    value,
    writable: true,
    enumerable: true,
    configurable: true,
  });
}

// Iterate Sets with the built-in iterator, so a subclass cannot substitute its own.
// It checks the internal Set slot itself, so it also accepts a Set created in
// another realm (an iframe or a `vm` context) and throws for a lookalike.
const setValues = typeof Set !== 'undefined' ? Set.prototype.values : null;

// `valueOf` of each boxed primitive type, read once. Calling one on a value
// without the matching internal slot throws, so a spoofed `Symbol.toStringTag`
// cannot pass an ordinary object off as a boxed primitive.
const boxedPrimitiveValueOf = {
  '[object Number]': Number.prototype.valueOf,
  '[object String]': String.prototype.valueOf,
  '[object Boolean]': Boolean.prototype.valueOf,
};
if (utils.isFunction(utils.global.BigInt)) {
  boxedPrimitiveValueOf['[object BigInt]'] = utils.global.BigInt.prototype.valueOf;
}

// Return `{ value }` with the primitive inside a boxed `Number`, `String`,
// `Boolean` or `BigInt` object, as `JSON.stringify` unwraps them, or undefined.
function unboxPrimitive(value) {
  const valueOf = boxedPrimitiveValueOf[Object.prototype.toString.call(value)];
  if (!valueOf) {
    return undefined;
  }
  try {
    return { value: valueOf.call(value) };
  } catch (err) {
    return undefined;
  }
}

// Cycle-safe plain snapshot for error response payloads. Expands custom `toJSON`
// hooks (on plain objects too) before applying `redact` keys so secrets cannot
// bypass redaction. Like `JSON.stringify`, a hook is called with its property
// key, a `toJSON` result is not expanded a second time, a hook returning its
// own object serializes that object's fields, boxed primitives are unwrapped,
// and a dropped array element becomes `null` so later elements keep their
// index. Functions (including `toJSON` hooks) and symbols are dropped and
// bigints become strings, so the snapshot is always safe to `JSON.stringify`.
// Axios errors, streams and binary bodies are omitted. Objects in the snapshot
// have a null prototype and arrays shadow `toJSON`, so a polluted prototype
// hook cannot run when a logger stringifies the snapshot. Returns undefined instead of throwing when the value
// cannot be read (for example, a throwing getter).
function snapshotErrorResponseValue(source, rootKey, redactKeys) {
  const lowerKeys = new Set((redactKeys || []).map((k) => String(k).toLowerCase()));
  // The ancestors being walked. A Set, not an array, so an index setter that a
  // polluted `Array.prototype` adds cannot drop entries and hide a cycle.
  const seen = new Set();

  const visit = (value, key, depth, isToJSONResult) => {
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
      seen.has(value)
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
        expanded = hook.call(value, key);
      } catch (err) {
        return undefined;
      }
      // A hook that returns its own object falls through and serializes that
      // object's fields. Otherwise keep the source in `seen` while walking the
      // result, so a result that points back at it is treated as a cycle.
      if (expanded !== value) {
        seen.add(value);
        const result = visit(expanded, key, depth, true);
        seen.delete(value);
        return result;
      }
    }

    const unboxed = unboxPrimitive(value);
    if (unboxed) {
      return visit(unboxed.value, key, depth, true);
    }

    let setIterator;
    if (
      setValues &&
      (value instanceof Set || Object.prototype.toString.call(value) === '[object Set]')
    ) {
      try {
        setIterator = setValues.call(value);
      } catch (err) {
        // Not a real Set: serialize its fields like any other object.
      }
    }

    seen.add(value);

    // Like `JSON.stringify`, a dropped array element becomes `null` so the
    // elements after it keep their index.
    // An index listed in `redact` is redacted, as an object key with the same
    // name would be.
    const toElement = (element, index) => {
      const elementKey = String(index);
      if (lowerKeys.has(elementKey)) {
        return REDACTED;
      }
      const reducedValue = visit(element, elementKey, depth + 1, false);
      return utils.isUndefined(reducedValue) ? null : reducedValue;
    };

    let result;
    if (setIterator) {
      result = createSnapshotArray(0);
      for (const element of setIterator) {
        setSnapshotElement(result, result.length, toElement(element, result.length));
      }
    } else if (utils.isArray(value)) {
      // Walk the indices directly rather than through an overridable
      // `forEach`, as `JSON.stringify` does. A hole becomes an own `null`,
      // which is what `JSON.stringify` writes for it, so the snapshot never
      // reads an inherited value at that index.
      result = createSnapshotArray(value.length);
      for (let i = 0; i < result.length; i++) {
        setSnapshotElement(result, i, utils.hasOwnProp(value, i) ? toElement(value[i], i) : null);
      }
    } else {
      result = Object.create(null);
      for (const [entryKey, nested] of Object.entries(value)) {
        if (isUnsafeSnapshotKey(entryKey)) {
          continue;
        }
        const reducedValue = lowerKeys.has(entryKey.toLowerCase())
          ? REDACTED
          : visit(nested, entryKey, depth + 1, false);
        if (!utils.isUndefined(reducedValue)) {
          result[entryKey] = reducedValue;
        }
      }
    }

    seen.delete(value);
    return result;
  };

  try {
    return visit(source, rootKey, 0, false);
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

  // `status` is never redacted: the error already exposes it as `status`, and
  // its message usually includes it.
  if (utils.hasOwnProp(response, 'status')) {
    snapshot.status = response.status;
  }

  if (utils.hasOwnProp(response, 'statusText')) {
    snapshot.statusText = lowerKeys.has('statustext') ? REDACTED : response.statusText;
  }

  if (utils.hasOwnProp(response, 'headers') && response.headers != null) {
    if (lowerKeys.has('headers')) {
      snapshot.headers = REDACTED;
    } else {
      const serializedHeaders = snapshotErrorResponseValue(response.headers, 'headers', keys);
      if (!utils.isUndefined(serializedHeaders)) {
        snapshot.headers = serializedHeaders;
      }
    }
  }

  if (utils.hasOwnProp(response, 'data')) {
    if (lowerKeys.has('data')) {
      snapshot.data = REDACTED;
    } else {
      const serializedData = snapshotErrorResponseValue(response.data, 'data', keys);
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
const CUSTOM_INSPECT = Symbol.for('nodejs.util.inspect.custom');
const MAX_INSPECT_NODES = 1000;
const MAX_INSPECT_ARRAY_BUFFER_BYTES = 256;
const INSPECT_OMIT = Symbol('inspectOmit');

function isErrorLike(value) {
  return value instanceof Error || Object.prototype.toString.call(value) === '[object Error]';
}

function isDataView(value) {
  return (
    utils.isArrayBufferView(value) &&
    Object.prototype.toString.call(value) === '[object DataView]'
  );
}

function isInspectLeafObject(value) {
  return (
    utils.isDate(value) ||
    utils.isRegExp(value) ||
    utils.isBuffer(value) ||
    utils.isArrayBuffer(value) ||
    utils.isArrayBufferView(value) ||
    (typeof URL !== 'undefined' && value instanceof URL)
  );
}

function isArrayIndexKey(key, length) {
  const idx = Number(key);
  return Number.isInteger(idx) && idx >= 0 && idx < length && String(idx) === key;
}

function cloneInspectLeaf(value, maxArrayBufferBytes = MAX_INSPECT_ARRAY_BUFFER_BYTES) {
  if (utils.isDate(value)) {
    return new Date(value.getTime());
  }
  if (utils.isRegExp(value)) {
    const clone = new RegExp(value.source, value.flags);
    clone.lastIndex = value.lastIndex;
    return clone;
  }
  if (typeof URL !== 'undefined' && value instanceof URL) {
    return new URL(value.href);
  }
  if (utils.isBuffer(value)) {
    return Buffer.from(value.buffer, value.byteOffset, value.byteLength);
  }
  if (utils.isArrayBuffer(value)) {
    const limit =
      typeof maxArrayBufferBytes === 'number' && maxArrayBufferBytes >= 0
        ? Math.min(maxArrayBufferBytes, MAX_INSPECT_ARRAY_BUFFER_BYTES)
        : MAX_INSPECT_ARRAY_BUFFER_BYTES;
    return ArrayBuffer.prototype.slice.call(value, 0, Math.min(value.byteLength, limit));
  }
  if (utils.isArrayBufferView(value)) {
    if (isDataView(value)) {
      return new DataView(value.buffer, value.byteOffset, value.byteLength);
    }
    return new value.constructor(value.buffer, value.byteOffset, value.length);
  }
  return value;
}

function getLeafCustomKeys(value) {
  if (utils.isArrayBufferView(value) && !isDataView(value)) {
    if (value.byteLength > 4096) {
      return null;
    }
    return Object.keys(value).filter((k) => !isArrayIndexKey(k, value.length));
  }
  return Object.keys(value);
}

function createShadowError(source) {
  let message;
  try {
    message = source.message;
  } catch (err) {
    message = '';
  }

  const clone = new Error(message === undefined ? '' : message);

  try {
    const proto = Object.getPrototypeOf(source);
    if (proto && typeof proto === 'object') {
      Object.setPrototypeOf(clone, proto);
    }
  } catch (err) {
    // Keep Error.prototype when prototype inspection fails.
  }

  // Shadow the custom inspect hook on the returned view so Node's
  // util.inspect formats it with its native Error formatter without
  // recursing back into this hook or disabling customInspect on children.
  Object.defineProperty(clone, CUSTOM_INSPECT, {
    __proto__: null,
    value: undefined,
    writable: true,
    enumerable: false,
    configurable: true,
  });

  if (utils.hasOwnProp(source, 'stack')) {
    try {
      Object.defineProperty(clone, 'stack', {
        __proto__: null,
        value: source.stack,
        writable: true,
        enumerable: false,
        configurable: true,
      });
    } catch (err) {
      delete clone.stack;
    }
  } else {
    delete clone.stack;
  }

  return clone;
}

function trackRequestRefs(target, blockedRequests) {
  if (!target || typeof target !== 'object') {
    return;
  }
  try {
    const req = readDataProperty(target, 'request');
    if (req && typeof req === 'object') {
      blockedRequests.add(req);
    }
  } catch (err) {
    // Ignore hostile proxies whose property descriptors throw.
  }
  try {
    const res = readDataProperty(target, 'response');
    if (res && typeof res === 'object') {
      const resReq = readDataProperty(res, 'request');
      if (resReq && typeof resReq === 'object') {
        blockedRequests.add(resReq);
      }
    }
  } catch (err) {
    // Ignore hostile proxies whose property descriptors throw.
  }
}

function buildRedactedInspectView(rootError, depth, options, config, redactKeys) {
  const view = createShadowError(rootError);

  // When Node inspects past its depth budget it prints `[AxiosError]` (or
  // the subclass name) as long as the error has at least one own enumerable
  // property; avoid walking config/response/cause in that case.
  if (typeof depth === 'number' && depth < 0) {
    Object.defineProperty(view, 'isAxiosError', {
      __proto__: null,
      value: true,
      writable: true,
      enumerable: true,
      configurable: true,
    });
    return view;
  }

  const maxArrayLength =
    options && typeof options.maxArrayLength === 'number' && options.maxArrayLength >= 0
      ? options.maxArrayLength
      : MAX_INSPECT_NODES;
  const maxArrayBufferBytes = Math.min(maxArrayLength, MAX_INSPECT_ARRAY_BUFFER_BYTES);
  const lowerKeys = new Set(redactKeys.map((k) => String(k).toLowerCase()));
  const replaceAgent = createAgentReplacer(config);
  const blockedRequests = new Set();
  try {
    trackRequestRefs(rootError, blockedRequests);
  } catch (err) {
    // Ignore hostile proxies on rootError.
  }

  let rawResponse;
  try {
    rawResponse = readDataProperty(rootError, 'response');
  } catch (err) {
    rawResponse = undefined;
  }
  const seen = new Map();
  seen.set(rootError, view);
  let visitedNodes = 0;

  const sanitizeConfigSnapshot = (cfg, activeRedactKeys, activeLowerKeys) => {
    if (activeLowerKeys.has('config')) {
      return REDACTED;
    }
    try {
      const replacer = cfg === config ? replaceAgent : createAgentReplacer(cfg);
      return redactConfig(cfg, activeRedactKeys, replacer);
    } catch (err) {
      return INSPECT_OMIT;
    }
  };

  const sanitizeResponseSnapshot = (res, activeRedactKeys, activeLowerKeys) => {
    if (activeLowerKeys.has('response')) {
      return REDACTED;
    }
    try {
      return res ? serializeErrorResponse(res, activeRedactKeys) : res;
    } catch (err) {
      return INSPECT_OMIT;
    }
  };

  const copySanitizedOwnProps = (
    source,
    target,
    keys,
    currentDepth,
    activeRedactKeys,
    activeLowerKeys
  ) => {
    for (const k of keys) {
      if (visitedNodes >= MAX_INSPECT_NODES) {
        break;
      }
      if (isUnsafeSnapshotKey(k)) {
        continue;
      }
      visitedNodes++;
      let sanitizedChild = INSPECT_OMIT;
      if (activeLowerKeys.has(k.toLowerCase())) {
        sanitizedChild = REDACTED;
      } else {
        try {
          sanitizedChild = sanitizeValue(
            source[k],
            currentDepth + 1,
            activeRedactKeys,
            activeLowerKeys
          );
        } catch (err) {
          sanitizedChild = INSPECT_OMIT;
        }
      }
      if (sanitizedChild !== INSPECT_OMIT) {
        Object.defineProperty(target, k, {
          __proto__: null,
          value: sanitizedChild,
          writable: true,
          enumerable: true,
          configurable: true,
        });
      }
    }
  };

  const sanitizeValue = (value, currentDepth, activeRedactKeys, activeLowerKeys) => {
    if (value === null || (typeof value !== 'object' && typeof value !== 'function')) {
      return value;
    }
    if (typeof value === 'function') {
      return value;
    }
    if (value === rootError) {
      return view;
    }
    if (blockedRequests.has(value)) {
      return INSPECT_OMIT;
    }
    if (config && value === config) {
      return sanitizeConfigSnapshot(config, activeRedactKeys, activeLowerKeys);
    }
    if (rawResponse && value === rawResponse) {
      return sanitizeResponseSnapshot(rawResponse, activeRedactKeys, activeLowerKeys);
    }
    if (seen.has(value)) {
      return seen.get(value);
    }
    if (currentDepth > MAX_SNAPSHOT_DEPTH || visitedNodes >= MAX_INSPECT_NODES) {
      return INSPECT_OMIT;
    }

    const agentReplacement = replaceAgent(value);
    if (agentReplacement !== value) {
      return agentReplacement;
    }

    if (utils.isStream(value) || utils.isReadableStream(value)) {
      return INSPECT_OMIT;
    }

    if (isInspectLeafObject(value)) {
      let customKeys;
      try {
        customKeys = getLeafCustomKeys(value);
      } catch (err) {
        return INSPECT_OMIT;
      }
      if (customKeys === null) {
        // Large Buffer/TypedArray: return a clean zero-copy view without custom props.
        try {
          return cloneInspectLeaf(value, maxArrayBufferBytes);
        } catch (err) {
          return INSPECT_OMIT;
        }
      }
      if (customKeys.length === 0) {
        return value;
      }
      visitedNodes++;
      let clone;
      try {
        clone = cloneInspectLeaf(value, maxArrayBufferBytes);
      } catch (err) {
        return INSPECT_OMIT;
      }
      seen.set(value, clone);
      copySanitizedOwnProps(
        value,
        clone,
        customKeys,
        currentDepth,
        activeRedactKeys,
        activeLowerKeys
      );
      return clone;
    }

    visitedNodes++;

    if (utils.isURLSearchParams(value)) {
      const clone = new URLSearchParams();
      seen.set(value, clone);
      try {
        for (const [paramKey, paramValue] of value.entries()) {
          if (visitedNodes >= MAX_INSPECT_NODES) {
            break;
          }
          visitedNodes++;
          clone.append(
            paramKey,
            activeLowerKeys.has(String(paramKey).toLowerCase()) ? REDACTED : paramValue
          );
        }
      } catch (err) {
        // Ignore iteration failures on hostile URLSearchParams.
      }
      try {
        copySanitizedOwnProps(
          value,
          clone,
          Object.keys(value),
          currentDepth,
          activeRedactKeys,
          activeLowerKeys
        );
      } catch (err) {
        // Ignore hostile own-property reads.
      }
      return clone;
    }

    if (typeof Map !== 'undefined' && value instanceof Map) {
      const clone = new Map();
      seen.set(value, clone);
      try {
        for (const [mk, mv] of value.entries()) {
          if (visitedNodes >= MAX_INSPECT_NODES) {
            break;
          }
          visitedNodes++;
          const isMatchedKey =
            (typeof mk === 'string' || typeof mk === 'number') &&
            activeLowerKeys.has(String(mk).toLowerCase());
          if (isMatchedKey) {
            clone.set(mk, REDACTED);
          } else {
            const sanitizedKey = sanitizeValue(
              mk,
              currentDepth + 1,
              activeRedactKeys,
              activeLowerKeys
            );
            if (sanitizedKey === INSPECT_OMIT) {
              continue;
            }
            const sanitizedVal = sanitizeValue(
              mv,
              currentDepth + 1,
              activeRedactKeys,
              activeLowerKeys
            );
            if (sanitizedVal === INSPECT_OMIT) {
              continue;
            }
            clone.set(sanitizedKey, sanitizedVal);
          }
        }
      } catch (err) {
        // Ignore iteration failures on hostile Map.
      }
      try {
        copySanitizedOwnProps(
          value,
          clone,
          Object.keys(value),
          currentDepth,
          activeRedactKeys,
          activeLowerKeys
        );
      } catch (err) {
        // Ignore hostile own-property reads.
      }
      return clone;
    }

    if (typeof Set !== 'undefined' && value instanceof Set) {
      const clone = new Set();
      seen.set(value, clone);
      try {
        for (const item of value.values()) {
          if (visitedNodes >= MAX_INSPECT_NODES) {
            break;
          }
          visitedNodes++;
          const sanitizedItem = sanitizeValue(
            item,
            currentDepth + 1,
            activeRedactKeys,
            activeLowerKeys
          );
          if (sanitizedItem !== INSPECT_OMIT) {
            clone.add(sanitizedItem);
          }
        }
      } catch (err) {
        // Ignore iteration failures on hostile Set.
      }
      try {
        copySanitizedOwnProps(
          value,
          clone,
          Object.keys(value),
          currentDepth,
          activeRedactKeys,
          activeLowerKeys
        );
      } catch (err) {
        // Ignore hostile own-property reads.
      }
      return clone;
    }

    if (value instanceof AxiosHeaders) {
      const headerObj = value.toJSON();
      const clone = Object.create(null);
      seen.set(value, clone);
      for (const k of Object.keys(headerObj)) {
        if (isUnsafeSnapshotKey(k)) {
          continue;
        }
        clone[k] = activeLowerKeys.has(k.toLowerCase()) ? REDACTED : headerObj[k];
      }
      return clone;
    }

    if (isErrorLike(value)) {
      trackRequestRefs(value, blockedRequests);
      const clone = createShadowError(value);
      seen.set(value, clone);
      const isNestedAxiosError = isAxiosErrorLike(value);

      let nestedRedactKeys = activeRedactKeys;
      let nestedLowerKeys = activeLowerKeys;
      if (isNestedAxiosError) {
        try {
          const innerConfig = value.config;
          const innerRedact =
            innerConfig && utils.hasOwnProp(innerConfig, 'redact')
              ? innerConfig.redact
              : undefined;
          if (utils.isArray(innerRedact) && innerRedact.length > 0) {
            nestedRedactKeys = activeRedactKeys.concat(innerRedact);
            nestedLowerKeys = new Set(activeLowerKeys);
            for (const rk of innerRedact) {
              nestedLowerKeys.add(String(rk).toLowerCase());
            }
          }
        } catch (err) {
          // Keep outer redact keys if reading inner config fails.
        }
      }

      if (utils.hasOwnProp(value, 'cause')) {
        let sanitizedCause = INSPECT_OMIT;
        if (nestedLowerKeys.has('cause')) {
          sanitizedCause = REDACTED;
        } else {
          try {
            sanitizedCause = sanitizeValue(
              value.cause,
              currentDepth + 1,
              nestedRedactKeys,
              nestedLowerKeys
            );
          } catch (err) {
            sanitizedCause = INSPECT_OMIT;
          }
        }
        if (sanitizedCause !== INSPECT_OMIT) {
          Object.defineProperty(clone, 'cause', {
            __proto__: null,
            value: sanitizedCause,
            writable: true,
            enumerable: false,
            configurable: true,
          });
        }
      }

      if (
        utils.hasOwnProp(value, 'errors') &&
        !Object.prototype.propertyIsEnumerable.call(value, 'errors')
      ) {
        let sanitizedErrors = INSPECT_OMIT;
        if (nestedLowerKeys.has('errors')) {
          sanitizedErrors = REDACTED;
        } else {
          try {
            sanitizedErrors = sanitizeValue(
              value.errors,
              currentDepth + 1,
              nestedRedactKeys,
              nestedLowerKeys
            );
          } catch (err) {
            sanitizedErrors = INSPECT_OMIT;
          }
        }
        if (sanitizedErrors !== INSPECT_OMIT) {
          Object.defineProperty(clone, 'errors', {
            __proto__: null,
            value: sanitizedErrors,
            writable: true,
            enumerable: false,
            configurable: true,
          });
        }
      }

      for (const k of Object.keys(value)) {
        if (k === 'message' || isUnsafeSnapshotKey(k)) {
          continue;
        }
        if (k === 'request') {
          if (nestedLowerKeys.has('request')) {
            Object.defineProperty(clone, k, {
              __proto__: null,
              value: REDACTED,
              writable: true,
              enumerable: true,
              configurable: true,
            });
          }
          continue;
        }

        let sanitizedChild = INSPECT_OMIT;
        if (nestedLowerKeys.has(k.toLowerCase())) {
          sanitizedChild = REDACTED;
        } else if (isNestedAxiosError && k === 'config') {
          try {
            sanitizedChild = sanitizeConfigSnapshot(
              value.config,
              nestedRedactKeys,
              nestedLowerKeys
            );
          } catch (err) {
            sanitizedChild = INSPECT_OMIT;
          }
        } else if (isNestedAxiosError && k === 'response') {
          try {
            sanitizedChild = sanitizeResponseSnapshot(
              value.response,
              nestedRedactKeys,
              nestedLowerKeys
            );
          } catch (err) {
            sanitizedChild = INSPECT_OMIT;
          }
        } else {
          try {
            sanitizedChild = sanitizeValue(
              value[k],
              currentDepth + 1,
              nestedRedactKeys,
              nestedLowerKeys
            );
          } catch (err) {
            sanitizedChild = INSPECT_OMIT;
          }
        }

        if (sanitizedChild !== INSPECT_OMIT) {
          Object.defineProperty(clone, k, {
            __proto__: null,
            value: sanitizedChild,
            writable: true,
            enumerable: true,
            configurable: true,
          });
        }
      }

      return clone;
    }

    if (utils.isArray(value)) {
      const clone = [];
      seen.set(value, clone);
      const remaining = MAX_INSPECT_NODES - visitedNodes;
      const limit = Math.min(value.length, remaining, maxArrayLength);
      for (let i = 0; i < limit; i++) {
        if (visitedNodes >= MAX_INSPECT_NODES) {
          break;
        }
        visitedNodes++;
        if (!utils.hasOwnProp(value, i)) {
          continue;
        }
        let sanitizedEl = INSPECT_OMIT;
        try {
          sanitizedEl = sanitizeValue(
            value[i],
            currentDepth + 1,
            activeRedactKeys,
            activeLowerKeys
          );
        } catch (err) {
          sanitizedEl = INSPECT_OMIT;
        }
        if (sanitizedEl !== INSPECT_OMIT) {
          clone.push(sanitizedEl);
        }
      }
      return clone;
    }

    const clone = Object.create(null);
    seen.set(value, clone);
    for (const k of Object.keys(value)) {
      if (visitedNodes >= MAX_INSPECT_NODES) {
        break;
      }
      if (isUnsafeSnapshotKey(k)) {
        continue;
      }
      visitedNodes++;
      let sanitizedChild = INSPECT_OMIT;
      if (activeLowerKeys.has(k.toLowerCase())) {
        sanitizedChild = REDACTED;
      } else {
        try {
          sanitizedChild = sanitizeValue(
            value[k],
            currentDepth + 1,
            activeRedactKeys,
            activeLowerKeys
          );
        } catch (err) {
          sanitizedChild = INSPECT_OMIT;
        }
      }
      if (sanitizedChild !== INSPECT_OMIT) {
        clone[k] = sanitizedChild;
      }
    }
    return clone;
  };

  if (utils.hasOwnProp(rootError, 'cause')) {
    let sanitizedCause = INSPECT_OMIT;
    if (lowerKeys.has('cause')) {
      sanitizedCause = REDACTED;
    } else {
      try {
        sanitizedCause = sanitizeValue(rootError.cause, 0, redactKeys, lowerKeys);
      } catch (err) {
        sanitizedCause = INSPECT_OMIT;
      }
    }
    if (sanitizedCause !== INSPECT_OMIT) {
      Object.defineProperty(view, 'cause', {
        __proto__: null,
        value: sanitizedCause,
        writable: true,
        enumerable: false,
        configurable: true,
      });
    }
  }

  for (const key of Object.keys(rootError)) {
    if (key === 'request' || key === 'message' || isUnsafeSnapshotKey(key)) {
      continue;
    }

    let value = INSPECT_OMIT;

    if (lowerKeys.has(key.toLowerCase())) {
      value = REDACTED;
    } else if (key === 'config') {
      value = sanitizeConfigSnapshot(config, redactKeys, lowerKeys);
    } else if (key === 'response') {
      try {
        value = sanitizeResponseSnapshot(rootError.response, redactKeys, lowerKeys);
      } catch (err) {
        value = INSPECT_OMIT;
      }
    } else {
      try {
        value = sanitizeValue(rootError[key], 0, redactKeys, lowerKeys);
      } catch (err) {
        value = INSPECT_OMIT;
      }
    }

    if (value !== INSPECT_OMIT) {
      Object.defineProperty(view, key, {
        __proto__: null,
        value,
        writable: true,
        enumerable: true,
        configurable: true,
      });
    }
  }

  return view;
}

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

    if (serializeResponse) {
      // Loggers call toJSON() while handling an error, so a response that
      // cannot be read or snapshotted is left out instead of throwing.
      let serializedResponse;
      try {
        const response = this.response;
        serializedResponse = response ? serializeErrorResponse(response, redactKeys) : undefined;
      } catch (err) {
        serializedResponse = undefined;
      }
      if (serializedResponse !== undefined) {
        json.response = serializedResponse;
      }
    }

    return json;
  }

  [CUSTOM_INSPECT](depth, options) {
    let config;
    let redactKeys;
    try {
      config = this.config;
      redactKeys = config && utils.hasOwnProp(config, 'redact') ? config.redact : undefined;
    } catch (err) {
      return this;
    }

    if (!utils.isArray(redactKeys) || redactKeys.length === 0) {
      return this;
    }

    return buildRedactedInspectView(this, depth, options, config, redactKeys);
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
