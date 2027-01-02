import platform from '../platform/index.js';
import utils from '../utils.js';
import AxiosError from '../core/AxiosError.js';
import composeSignals from '../helpers/composeSignals.js';
import CanceledError from '../cancel/CanceledError.js';
import { trackStream } from '../helpers/trackStream.js';
import createMultipartBody from '../core/createMultipartBody.js';
import AxiosHeaders from '../core/AxiosHeaders.js';
import {
  progressEventReducer,
  progressEventDecorator,
  asyncDecorator,
} from '../helpers/progressEventReducer.js';
import resolveConfig from '../helpers/resolveConfig.js';
import settle from '../core/settle.js';
import estimateDataURLDecodedBytes from '../helpers/estimateDataURLDecodedBytes.js';
import normalizeURLForProtocolCheck from '../helpers/normalizeURLForProtocolCheck.js';
import { VERSION } from '../env/data.js';
import { toByteStringHeaderObject } from '../helpers/sanitizeHeaderValue.js';

const DEFAULT_CHUNK_SIZE = 64 * 1024;

const DEFAULT_REQUEST_OPTIONS = {
  cache: 'default',
  redirect: 'follow',
  referrer: 'about:client',
  referrerPolicy: '',
  mode: 'cors',
  integrity: '',
  keepalive: false,
  priority: 'auto',
  window: null,
};

const { isFunction } = utils;

// Options the Node.js HTTP adapter applies that fetch has no way to honor.
const UNSUPPORTED_OPTIONS = ['proxy', 'lookup', 'family', 'socketPath', 'transport'];

const REDIRECT_STATUSES = [301, 302, 303, 307, 308];

// Browser globals can also be defined on top of Node.js, for example by jsdom.
const isNodeProcess = () => {
  const proc = utils.global && utils.global.process;

  return utils.kindOf(proc) === 'process' && proc.type !== 'renderer';
};

/**
 * Encode a UTF-8 string to a Latin-1 byte string for use with btoa().
 * This is a modern replacement for the deprecated unescape(encodeURIComponent(str)) pattern.
 *
 * @param {string} str The string to encode
 *
 * @returns {string} UTF-8 bytes as a Latin-1 string
 */
const encodeUTF8 = (str) =>
  encodeURIComponent(str).replace(/%([0-9A-F]{2})/gi, (_, hex) =>
    String.fromCharCode(parseInt(hex, 16))
  );

// Node's WHATWG URL parser returns `username` and `password` percent-encoded.
// Decode before composing the `auth` option so credentials such as
// `my%40email.com:pass` are sent as `my@email.com:pass`. Falls back to the
// original value for malformed input so a bad encoding never throws.
const decodeURIComponentSafe = (value) => {
  if (!utils.isString(value)) {
    return value;
  }

  try {
    return decodeURIComponent(value);
  } catch (error) {
    return value;
  }
};

const test = (fn, ...args) => {
  try {
    return !!fn(...args);
  } catch (e) {
    return false;
  }
};

/**
 * Read the boundary parameter of a multipart/form-data Content-Type.
 *
 * @param {*} contentType The Content-Type header value
 *
 * @returns {string|undefined} The boundary, or undefined when the value is not
 * multipart/form-data or has no non-empty boundary parameter
 */
const getMultipartBoundary = (contentType) => {
  if (
    !utils.isString(contentType) ||
    !/^multipart\/form-data(?:\s*;|$)/i.test(contentType.trim())
  ) {
    return undefined;
  }

  const parameters = AxiosHeaders.parseParameters(contentType);

  // An empty boundary names no boundary, the same as leaving the parameter out.
  return utils.hasOwnProp(parameters, 'boundary') && parameters.boundary !== ''
    ? parameters.boundary
    : undefined;
};

// Marks a body's cancellation result as handled. Reads `then` once and
// does not go through the global Promise or `Promise.prototype.catch`, so a
// rejected cancellation from a custom body cannot surface as an unhandled
// rejection.
const ignoreRejection = (result) => {
  try {
    if (result !== null && (typeof result === 'object' || typeof result === 'function')) {
      const then = result.then;

      if (isFunction(then)) {
        then.call(result, undefined, utils.noop);
      }
    }
  } catch (e) {
    // Ignored: the cancellation has already been requested.
  }
};

// Cancels a body that will not be read. Best-effort, so a body with a missing or
// throwing `cancel` never changes the outcome of the caller.
//
// The response-stream probe needs it because on Node.js 22 and older the body of
// its throwaway `new Response('')` leaves the stream's internal closed promise
// pending until cancelled, which async-leak detectors report for every realm
// that loads axios.
const cancelBody = (body) => {
  if (body == null) {
    return;
  }

  try {
    const cancel = body.cancel;

    if (isFunction(cancel)) {
      ignoreRejection(cancel.call(body));
    }
  } catch (e) {
    // Ignored: an uncancellable probe body is still a valid probe result.
  }
};

const maybeWithAuthCredentials = (url) => {
  const protocolIndex = url.indexOf('://');
  let urlToCheck = url;
  if (protocolIndex !== -1) {
    urlToCheck = urlToCheck.slice(protocolIndex + 3);
  }
  return urlToCheck.includes('@') || urlToCheck.includes(':');
};

/**
 * Read a method of a form-data package object. A method that only comes from
 * Object.prototype is ignored, including a copy of it that the form-data constructor
 * placed on the object itself.
 *
 * @param {Object} form The form-data object
 * @param {string} name The method name
 *
 * @returns {Function|undefined} The method, or undefined when the object has none
 */
const getFormMethod = (form, name) => {
  const method = utils.getSafeProp(form, name);

  return isFunction(method) && method !== Object.prototype[name] ? method : undefined;
};

/**
 * List the values a form-data object has not finished reading.
 *
 * @param {Object} form The form-data object
 *
 * @returns {Array} The current value, followed by the queued ones
 */
const getFormValues = (form) => {
  const queued = utils.getSafeProp(form, '_streams');

  return [utils.getSafeProp(form, '_currentStream')].concat(utils.isArray(queued) ? queued : []);
};

/**
 * Destroy the streams among the values of a form-data object. The destroy() of the form
 * itself only forgets them, which leaves the current one flowing and queued files open.
 *
 * @param {Array} values The values listed by getFormValues()
 */
const destroyFormStreams = (values) => {
  values.forEach((value) => {
    if (!utils.isObject(value) || utils.isArrayBufferView(value)) {
      return;
    }

    // form-data wraps each stream in a DelayedStream, which has no destroy() of its own.
    const source = utils.getSafeProp(value, 'source') || value;
    const destroy = getFormMethod(source, 'destroy');

    try {
      destroy && destroy.call(source);
    } catch (e) {
      // Ignored: the request has already failed.
    }
  });
};

/**
 * Read a form-data package object into a single Uint8Array. The object is a legacy
 * Node.js stream, which fetch cannot send, so its own 'data', 'end' and 'error' events
 * are collected instead. This reads stream values too, and like the Node HTTP adapter,
 * it consumes the form.
 *
 * @param {Object} form The form-data object
 * @param {Object} options
 * @param {Function} options.encode Encodes a string chunk as UTF-8 bytes
 * @param {number} options.limit The maximum number of bytes, or -1 for no limit
 * @param {Function} options.onLimit Returns the error to reject with when the limit is passed
 * @param {Function} options.onBadChunk Returns the error to reject with for a chunk that is
 * neither a string nor binary data
 * @param {AbortSignal} [options.signal] Stops reading when aborted, rejecting with its reason
 *
 * @returns {Promise<Uint8Array>} The serialized form
 */
const readFormData = (form, { encode, limit, onLimit, onBadChunk, signal }) =>
  new Promise((resolve, reject) => {
    const on = getFormMethod(form, 'on');
    const removeListener = getFormMethod(form, 'removeListener');
    const resume = getFormMethod(form, 'resume');
    const destroy = getFormMethod(form, 'destroy');
    const chunks = [];
    // Listed before reading, because the form forgets its values before it emits 'error'.
    const values = getFormValues(form);
    let length = 0;
    let settled = false;

    const finish = (err) => {
      if (settled) {
        return;
      }

      settled = true;

      if (removeListener) {
        // An 'error' listener stays, so an error emitted after this cannot go unhandled. It is a
        // no-op, because onError would keep the serialized body in memory as long as the form.
        on.call(form, 'error', utils.noop);
        removeListener.call(form, 'error', onError);
        removeListener.call(form, 'data', onData);
        removeListener.call(form, 'end', onEnd);
      }

      signal && signal.removeEventListener('abort', onAbort);

      if (err) {
        // Include the live values too: a stream can be supplied lazily while reading.
        destroyFormStreams(values.concat(getFormValues(form)));

        if (destroy) {
          try {
            destroy.call(form);
          } catch (e) {
            // Ignored: the request has already failed.
          }
        }

        reject(err);
        return;
      }

      const body = new Uint8Array(length);
      let offset = 0;

      for (let i = 0; i < chunks.length; i++) {
        body.set(chunks[i], offset);
        offset += chunks[i].byteLength;
      }

      resolve(body);
    };

    function onData(chunk) {
      if (settled) {
        return;
      }

      let bytes;

      if (utils.isString(chunk)) {
        bytes = encode(chunk);
      } else if (utils.isArrayBufferView(chunk)) {
        bytes = new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength);
      } else {
        finish(onBadChunk());
        return;
      }

      length += bytes.byteLength;

      if (limit > -1 && length > limit) {
        finish(onLimit());
        return;
      }

      chunks.push(bytes);
    }

    function onEnd() {
      finish();
    }

    function onError(err) {
      finish(err);
    }

    function onAbort() {
      // Without a reason (old AbortController implementations) this must still reject.
      finish(signal.reason || new CanceledError());
    }

    if (signal) {
      if (signal.aborted) {
        onAbort();
        return;
      }

      signal.addEventListener('abort', onAbort);
    }

    try {
      on.call(form, 'data', onData);
      on.call(form, 'end', onEnd);
      on.call(form, 'error', onError);
      resume.call(form);
    } catch (err) {
      finish(err);
    }
  });

const factory = (env) => {
  const globalObject =
    utils.global !== undefined && utils.global !== null ? utils.global : globalThis;
  const { ReadableStream, TextEncoder } = globalObject;

  env = utils.merge.call(
    {
      skipUndefined: true,
    },
    {
      Request: globalObject.Request,
      Response: globalObject.Response,
      Blob: globalObject.Blob,
    },
    env
  );

  const envFetch = utils.hasOwnProp(env, 'fetch') ? env.fetch : undefined;
  const { Request, Response, Blob } = env;
  const isFetchSupported = envFetch ? isFunction(envFetch) : typeof fetch === 'function';
  const isRequestSupported = isFunction(Request);
  const isResponseSupported = isFunction(Response);

  if (!isFetchSupported) {
    return false;
  }

  const isReadableStreamSupported = isFetchSupported && isFunction(ReadableStream);

  const encodeText =
    isFetchSupported &&
    (typeof TextEncoder === 'function'
      ? (
          (encoder) => (str) =>
            encoder.encode(str)
        )(new TextEncoder())
      : async (str) => new Uint8Array(await new Request(str).arrayBuffer()));

  const supportsRequestStream =
    isRequestSupported &&
    isReadableStreamSupported &&
    test(() => {
      let duplexAccessed = false;

      const request = new Request(platform.origin, {
        body: new ReadableStream(),
        method: 'POST',
        get duplex() {
          duplexAccessed = true;
          return 'half';
        },
      });

      const hasContentType = request.headers.has('Content-Type');

      if (request.body != null) {
        ignoreRejection(request.body.cancel());
      }

      return duplexAccessed && !hasContentType;
    });

  const supportsResponseStream =
    isResponseSupported &&
    isReadableStreamSupported &&
    test(() => {
      const probeBody = new Response('').body;

      try {
        return utils.isReadableStream(probeBody);
      } finally {
        cancelBody(probeBody);
      }
    });

  // Some runtimes reject every explicit cache mode. Use own defaults for both
  // probes so unrelated polluted options cannot affect cache-mode detection.
  const requestDefaults = Object.assign(Object.create(null), DEFAULT_REQUEST_OPTIONS);

  if (isRequestSupported && !test(() => new Request(platform.origin, requestDefaults))) {
    delete requestDefaults.cache;

    // Only omit cache when that makes Request construction succeed. Otherwise
    // retain the explicit default that protects supporting runtimes from pollution.
    if (!test(() => new Request(platform.origin, requestDefaults))) {
      requestDefaults.cache = DEFAULT_REQUEST_OPTIONS.cache;
    }
  }

  // The Fetch standard ignores `body: null` in an init and keeps the body of the
  // request passed with it. Some runtimes, such as Bun, drop that body instead.
  // An inconclusive probe counts as standard behavior.
  const nullInitDropsBody =
    isRequestSupported &&
    test(() => {
      const options = Object.assign(Object.create(null), requestDefaults, {
        method: 'POST',
        body: 'x',
      });
      const request = new Request(platform.origin, options);
      let copy;

      try {
        options.body = null;
        copy = new Request(request, options);

        return request.body != null && copy.body == null;
      } finally {
        cancelBody(copy && copy.body);
        cancelBody(request.body);
      }
    });

  const resolvers = {
    stream: supportsResponseStream && ((res) => res.body),
  };

  isFetchSupported &&
    (() => {
      ['text', 'arrayBuffer', 'blob', 'formData', 'stream'].forEach((type) => {
        !resolvers[type] &&
          (resolvers[type] = (res, config) => {
            let method = res && res[type];

            if (method) {
              return method.call(res);
            }

            throw new AxiosError(
              `Response type '${type}' is not supported`,
              AxiosError.ERR_NOT_SUPPORT,
              config
            );
          });
      });
    })();

  const getBodyLength = async (body) => {
    if (body == null) {
      return 0;
    }

    if (utils.isBlob(body) || utils.isFile(body)) {
      return body.size;
    }

    if (utils.isArrayBufferView(body) || utils.isArrayBuffer(body)) {
      return body.byteLength;
    }

    if (utils.isURLSearchParams(body)) {
      body = body + '';
    }

    if (utils.isString(body)) {
      return (await encodeText(body)).byteLength;
    }
  };

  const resolveBodyLength = async (headers, body) => {
    const length = utils.toFiniteNumber(headers.getContentLength());

    return length == null ? getBodyLength(body) : length;
  };

  const toReplayableBlob = (body) => {
    if (utils.isBlob(body) || utils.isFile(body)) {
      return body;
    }

    if (utils.isString(body) || utils.isArrayBuffer(body) || utils.isArrayBufferView(body)) {
      return new Blob([body]);
    }

    if (utils.isURLSearchParams(body)) {
      return new Blob([body.toString()]);
    }

    return null;
  };

  // A ReadableStream request body cannot be replayed by fetch after a redirect.
  // In Node.js, a Blob body is replayable and fetch calls its stream() method for
  // each attempt, so wrapping a known-size body in a Blob keeps redirects working
  // while still reporting upload progress.
  const createTrackedBlob = (blob, onProgress, flush) => {
    // fetch calls stream() again for each attempt (for example after a 307
    // redirect), so keep counting from the bytes already reported instead of
    // restarting at zero and making upload progress move backward.
    let sentBytes = 0;

    class TrackedBlob extends Blob {
      stream() {
        const offset = sentBytes;

        return trackStream(
          super.stream(),
          DEFAULT_CHUNK_SIZE,
          (loadedBytes) => {
            sentBytes = offset + loadedBytes;
            onProgress(sentBytes);
          },
          flush
        );
      }
    }

    return new TrackedBlob([blob], { type: blob.type });
  };

  return async (config) => {
    let {
      url,
      method,
      data,
      signal,
      cancelToken,
      timeout,
      onDownloadProgress,
      onUploadProgress,
      responseType,
      headers,
      withCredentials = 'same-origin',
      fetchOptions,
      maxContentLength,
      maxBodyLength,
      maxRedirects,
    } = resolveConfig(config);

    const hasMaxContentLength = utils.isNumber(maxContentLength) && maxContentLength > -1;
    const hasMaxBodyLength = utils.isNumber(maxBodyLength) && maxBodyLength > -1;
    const own = (key) => (utils.hasOwnProp(config, key) ? config[key] : undefined);

    let _fetch = envFetch || fetch;

    responseType = responseType ? (responseType + '').toLowerCase() : 'text';

    let composedSignal = composeSignals(
      [signal, cancelToken && cancelToken.toAbortSignal()],
      timeout
    );

    let request = null;

    const unsubscribe =
      composedSignal &&
      composedSignal.unsubscribe &&
      (() => {
        composedSignal.unsubscribe();
      });

    let requestContentLength;

    // AxiosErrors we raise while request or response bodies are being streamed. Captured
    // by identity so the catch block can surface it directly, regardless of
    // how the runtime wraps the resulting fetch rejection (undici exposes it
    // as `err.cause`; some browsers drop the original error entirely).
    let pendingBodyError = null;
    let pendingResponseError = null;

    const maxBodyLengthError = () =>
      new AxiosError(
        'Request body larger than maxBodyLength limit',
        AxiosError.ERR_BAD_REQUEST,
        config,
        request
      );

    try {
      // Fail on options that cannot be applied here, instead of sending the request
      // without them. Browsers are skipped, as their adapters never applied these.
      let rejectRedirects = false;
      let protocol;

      try {
        protocol = new URL(url, platform.origin).protocol;
      } catch (e) {
        // An unparsable URL is reported by fetch itself.
      }

      // data: and blob: are read from the URL string, as React Native's URL does not
      // report them.
      if (
        !/^(data|blob):/i.test(normalizeURLForProtocolCheck(url)) &&
        (isNodeProcess() ||
          (!platform.hasStandardBrowserEnv && !platform.hasStandardBrowserWebWorkerEnv))
      ) {
        // Only the agent that matches the URL would be used by the HTTP adapter.
        const [agentOption, otherAgentOption] =
          protocol === 'https:' ? ['httpsAgent', 'httpAgent'] : ['httpAgent', 'httpsAgent'];
        const unsupported = UNSUPPORTED_OPTIONS.concat(agentOption).filter((key) => own(key));

        if (unsupported.length) {
          throw new AxiosError(
            `Options not supported by the fetch adapter: ${unsupported.join(', ')}`,
            AxiosError.ERR_NOT_SUPPORT,
            config
          );
        }

        const sensitiveHeaders = own('sensitiveHeaders');

        // These only matter once a redirect arrives, so only that fails. The other
        // agent counts because a redirect can change the protocol.
        rejectRedirects =
          maxRedirects !== 0 &&
          Boolean(
            own('beforeRedirect') ||
            own(otherAgentOption) ||
            (sensitiveHeaders != null &&
              !(utils.isArray(sensitiveHeaders) && sensitiveHeaders.length === 0))
          );
      }

      // HTTP basic authentication
      let auth = undefined;
      const configAuth = own('auth');

      if (configAuth) {
        const username = utils.getSafeProp(configAuth, 'username') || '';
        const password = utils.getSafeProp(configAuth, 'password') || '';
        auth = {
          username,
          password,
        };
      }

      if (maybeWithAuthCredentials(url)) {
        const parsedURL = new URL(url, platform.origin);

        if (!auth && (parsedURL.username || parsedURL.password)) {
          const urlUsername = decodeURIComponentSafe(parsedURL.username);
          const urlPassword = decodeURIComponentSafe(parsedURL.password);
          auth = {
            username: urlUsername,
            password: urlPassword,
          };
        }

        if (parsedURL.username || parsedURL.password) {
          parsedURL.username = '';
          parsedURL.password = '';
          url = parsedURL.href;
        }
      }

      if (auth) {
        headers.delete('authorization');
        headers.set(
          'Authorization',
          'Basic ' + btoa(encodeUTF8((auth.username || '') + ':' + (auth.password || '')))
        );
      }

      // Enforce maxContentLength for data: URLs up-front so we never materialize
      // an oversized payload. The HTTP adapter applies the same check (see http.js
      // "if (protocol === 'data:')" branch). Read the scheme from the URL string, not
      // from URL: React Native's URL resolves a data: URL against the base as if it were
      // relative, and before 0.80 its protocol getter throws. The estimate is 0 for any
      // other scheme.
      if (
        hasMaxContentLength &&
        estimateDataURLDecodedBytes(normalizeURLForProtocolCheck(url)) > maxContentLength
      ) {
        throw new AxiosError(
          'maxContentLength size of ' + maxContentLength + ' exceeded',
          AxiosError.ERR_BAD_RESPONSE,
          config,
          request
        );
      }

      // In Node.js, axios builds multipart bodies with the form-data package, and callers can pass
      // its objects too. They are legacy Node.js streams that are not async iterable and lack the
      // FormData methods fetch looks for, so fetch would send them as the string
      // "[object FormData]". Send the bytes the form emits instead; resolveConfig() has already set
      // the matching Content-Type from getHeaders(). GET and HEAD are left to fetch, which rejects
      // a body for them, as with a spec-compliant FormData.
      if (
        method !== 'get' &&
        method !== 'head' &&
        utils.isFormData(data) &&
        !utils.isSpecCompliantForm(data) &&
        getFormMethod(data, 'getHeaders')
      ) {
        if (
          typeof TextEncoder !== 'function' ||
          !getFormMethod(data, 'on') ||
          !getFormMethod(data, 'resume')
        ) {
          throw new AxiosError(
            'This form-data object cannot be read by the fetch adapter, use the http adapter or a spec-compliant FormData instead',
            AxiosError.ERR_NOT_SUPPORT,
            config
          );
        }

        const hasKnownLength = getFormMethod(data, 'hasKnownLength');
        const getLengthSync = getFormMethod(data, 'getLengthSync');

        // Reject a form whose declared length is already over the limit before reading it.
        // getLengthSync() is only called when every length is known, because it reports an
        // error on the form otherwise. The bytes read are counted against the limit either way.
        if (
          hasMaxBodyLength &&
          hasKnownLength &&
          getLengthSync &&
          hasKnownLength.call(data) &&
          getLengthSync.call(data) > maxBodyLength
        ) {
          throw maxBodyLengthError();
        }

        data = await readFormData(data, {
          encode: encodeText,
          limit: hasMaxBodyLength ? maxBodyLength : -1,
          onLimit: maxBodyLengthError,
          onBadChunk: () =>
            new AxiosError(
              'form-data object emitted a chunk that is not a string or binary data',
              AxiosError.ERR_NOT_SUPPORT,
              config
            ),
          signal: composedSignal,
        });
      }

      const formContentType =
        utils.isSpecCompliantForm(data) && AxiosHeaders.from(own('headers')).getContentType();
      const formBoundary = getMultipartBoundary(formContentType);

      if (
        utils.isSpecCompliantForm(data) &&
        method !== 'get' &&
        method !== 'head' &&
        (hasMaxBodyLength ||
          (onUploadProgress && supportsRequestStream) ||
          formBoundary !== undefined)
      ) {
        data = createMultipartBody(
          data,
          Blob,
          hasMaxBodyLength ? maxBodyLength : Infinity,
          maxBodyLengthError,
          formBoundary
        );
        // Blob.type lowercases its value, including a case-sensitive boundary.
        // Retain the caller's header when an explicit boundary was serialized.
        headers.setContentType(formBoundary === undefined ? data.type : formContentType);
        requestContentLength = data.size;
      }

      // Enforce maxBodyLength against known-size bodies before dispatch using
      // the body's *actual* size — never a caller-declared Content-Length,
      // which could under-report to slip an oversized body past the check.
      // Unknown-size streams return undefined here and are counted per-chunk
      // below as fetch consumes them.
      if (hasMaxBodyLength && method !== 'get' && method !== 'head') {
        const outboundLength = await getBodyLength(data);
        if (typeof outboundLength === 'number' && isFinite(outboundLength)) {
          requestContentLength = outboundLength;
          if (outboundLength > maxBodyLength) {
            throw maxBodyLengthError();
          }
        }
      }

      // A streamed body under maxBodyLength must be counted as fetch consumes
      // it; its size is never trusted from a caller-declared Content-Length.
      const mustEnforceStreamBody =
        hasMaxBodyLength && (utils.isReadableStream(data) || utils.isStream(data));

      const trackRequestStream = (stream, onProgress, flush) =>
        trackStream(
          stream,
          DEFAULT_CHUNK_SIZE,
          (loadedBytes) => {
            if (hasMaxBodyLength && loadedBytes > maxBodyLength) {
              throw (pendingBodyError = maxBodyLengthError());
            }
            onProgress && onProgress(loadedBytes);
          },
          flush
        );

      if (
        supportsRequestStream &&
        method !== 'get' &&
        method !== 'head' &&
        (onUploadProgress || mustEnforceStreamBody)
      ) {
        requestContentLength =
          requestContentLength == null
            ? await resolveBodyLength(headers, data)
            : requestContentLength;

        // A declared length of 0 is only trusted to skip the wrap when we are
        // not enforcing a stream limit (which must not rely on that header).
        if (requestContentLength !== 0 || mustEnforceStreamBody) {
          const [onProgress, flush] =
            (onUploadProgress &&
              progressEventDecorator(
                requestContentLength,
                progressEventReducer(asyncDecorator(onUploadProgress))
              )) ||
            [];

          const replayableBlob =
            isNodeProcess() &&
            onProgress &&
            !mustEnforceStreamBody &&
            isFunction(Blob) &&
            Blob.prototype &&
            isFunction(Blob.prototype.stream)
              ? toReplayableBlob(data)
              : null;

          if (replayableBlob) {
            data = createTrackedBlob(replayableBlob, onProgress, flush);

            if (requestContentLength != null) {
              headers.set('Content-Length', String(requestContentLength));
            }
          } else {
            let _request = new Request(url, {
              method: 'POST',
              body: data,
              duplex: 'half',
            });

            let contentTypeHeader;

            if (
              utils.isFormData(data) &&
              (contentTypeHeader = _request.headers.get('content-type'))
            ) {
              headers.setContentType(contentTypeHeader);
            }

            if (_request.body) {
              data = trackRequestStream(_request.body, onProgress, flush);
            }
          }
        }
      } else if (
        mustEnforceStreamBody &&
        !isRequestSupported &&
        isReadableStreamSupported &&
        method !== 'get' &&
        method !== 'head'
      ) {
        data = trackRequestStream(data);
      } else if (
        mustEnforceStreamBody &&
        isRequestSupported &&
        !supportsRequestStream &&
        method !== 'get' &&
        method !== 'head'
      ) {
        throw new AxiosError(
          'Stream request bodies are not supported by the current fetch implementation',
          AxiosError.ERR_NOT_SUPPORT,
          config,
          request
        );
      }

      if (!utils.isString(withCredentials)) {
        // Like XHR, only a truthy value sends credentials cross-origin; a falsy value
        // still sends them to the same origin.
        withCredentials = withCredentials ? 'include' : 'same-origin';
      }

      // Cloudflare Workers throws when credentials are defined
      // see https://github.com/cloudflare/workerd/issues/902
      const isCredentialsSupported = isRequestSupported && 'credentials' in Request.prototype;

      // fetch writes a FormData body with its own boundary, so drop a Content-Type that
      // does not name a non-empty multipart/form-data boundary (such as dispatchRequest's
      // urlencoded default) and let fetch set it. A spec-compliant FormData with an
      // explicit boundary was already serialized above.
      if (utils.isFormData(data) && getMultipartBoundary(headers.getContentType()) === undefined) {
        headers.delete('content-type');
      }

      // Set User-Agent header if not already set (fetch defaults to 'node' in Node.js).
      // Skipped in browsers and web workers: Firefox and Safari send a script-set
      // User-Agent, which is not CORS-safelisted, so a cross-origin request would need a preflight.
      if (!platform.hasStandardBrowserEnv && !platform.hasStandardBrowserWebWorkerEnv) {
        headers.set('User-Agent', 'axios/' + VERSION, false);
      }

      const safeFetchOptions =
        fetchOptions == null ? fetchOptions : Object.assign(Object.create(null), fetchOptions);

      if (safeFetchOptions) {
        // These options are owned by Axios and are already reflected in the
        // resolved Request passed to fetch.
        delete safeFetchOptions.body;
        delete safeFetchOptions.headers;
        delete safeFetchOptions.method;
        delete safeFetchOptions.signal;
        delete safeFetchOptions.duplex;
        delete safeFetchOptions.credentials;
      }

      const resolvedOptions = Object.assign(Object.create(null), safeFetchOptions, {
        signal: composedSignal,
        method: method.toUpperCase(),
        headers: toByteStringHeaderObject(headers.normalize()),
        body: data,
        duplex: 'half',
        credentials: isCredentialsSupported ? withCredentials : undefined,
      });

      if (isRequestSupported) {
        utils.forEach(requestDefaults, (value, key) => {
          if (resolvedOptions[key] === undefined) {
            resolvedOptions[key] = value;
          }
        });

        if (resolvedOptions.signal === undefined) {
          resolvedOptions.signal = null;
        }

        if (resolvedOptions.body === undefined) {
          resolvedOptions.body = null;
        }
      }

      // A caller's own 'manual' or 'error' redirect mode already stops redirects.
      rejectRedirects =
        rejectRedirects &&
        resolvedOptions.redirect !== 'manual' &&
        resolvedOptions.redirect !== 'error';

      if (maxRedirects === 0 || rejectRedirects) {
        resolvedOptions.redirect = 'manual';

        if (safeFetchOptions) {
          safeFetchOptions.redirect = 'manual';
        }
      }

      request = isRequestSupported && new Request(url, resolvedOptions);

      let response;

      if (isRequestSupported) {
        // fetch(request, init) builds the request again from init, so give init
        // an own value for every resolved option, plus the headers fetch derived
        // from the body. The added ones are non-enumerable, so a custom env.fetch
        // that spreads init over its own defaults keeps those defaults.
        const init = Object.assign(Object.create(null), safeFetchOptions);
        const values = Object.assign(Object.create(null), resolvedOptions, {
          headers: request.headers,
          // The body stays the one already on `request`.
          body: nullInitDropsBody ? undefined : null,
        });

        Object.keys(values).forEach((key) => {
          // Bun closes the connection after a request with an explicit
          // `keepalive: false`, so leave that default out.
          if (key !== 'keepalive' && !utils.hasOwnProp(init, key)) {
            Object.defineProperty(init, key, {
              __proto__: null,
              configurable: true,
              writable: true,
              value: values[key],
            });
          }
        });

        // maxRedirects: 0 and the redirect checks also apply to a custom fetch.
        if (maxRedirects === 0 || rejectRedirects) {
          Object.defineProperty(init, 'redirect', {
            __proto__: null,
            enumerable: true,
            value: 'manual',
          });
        }

        response = await _fetch(request, init);
      } else {
        response = await _fetch(url, resolvedOptions);
      }

      const responseHeaders = AxiosHeaders.from(response.headers);

      if (
        rejectRedirects &&
        (response.type === 'opaqueredirect' ||
          (REDIRECT_STATUSES.indexOf(response.status) !== -1 && responseHeaders.has('location')))
      ) {
        cancelBody(response.body);

        throw new AxiosError(
          'The fetch adapter cannot follow redirects when beforeRedirect, sensitiveHeaders or an agent for another protocol is set',
          AxiosError.ERR_NOT_SUPPORT,
          config,
          request
        );
      }

      // Cheap pre-check: if the server honestly declares a content-length that
      // already exceeds the cap, reject before we start streaming.
      if (hasMaxContentLength) {
        const declaredLength = utils.toFiniteNumber(responseHeaders.getContentLength());
        if (declaredLength != null && declaredLength > maxContentLength) {
          throw new AxiosError(
            'maxContentLength size of ' + maxContentLength + ' exceeded',
            AxiosError.ERR_BAD_RESPONSE,
            config,
            request
          );
        }
      }

      const isStreamResponse =
        supportsResponseStream && (responseType === 'stream' || responseType === 'response');
      let streamTracked = false;

      if (
        supportsResponseStream &&
        response.body &&
        (onDownloadProgress || hasMaxContentLength || (isStreamResponse && unsubscribe))
      ) {
        const options = {};

        ['status', 'statusText', 'headers'].forEach((prop) => {
          options[prop] = response[prop];
        });

        const responseContentLength = utils.toFiniteNumber(responseHeaders.getContentLength());

        const [onProgress, flush] =
          (onDownloadProgress &&
            progressEventDecorator(
              responseContentLength,
              progressEventReducer(asyncDecorator(onDownloadProgress), true)
            )) ||
          [];

        let bytesRead = 0;
        const onChunkProgress = (loadedBytes) => {
          if (hasMaxContentLength) {
            bytesRead = loadedBytes;
            if (bytesRead > maxContentLength) {
              throw (pendingResponseError = new AxiosError(
                'maxContentLength size of ' + maxContentLength + ' exceeded',
                AxiosError.ERR_BAD_RESPONSE,
                config,
                request
              ));
            }
          }
          onProgress && onProgress(loadedBytes);
        };

        response = new Response(
          trackStream(response.body, DEFAULT_CHUNK_SIZE, onChunkProgress, () => {
            flush && flush();
            unsubscribe && unsubscribe();
          }),
          options
        );
        streamTracked = true;
      }

      responseType = responseType || 'text';

      let responseData = await resolvers[utils.findKey(resolvers, responseType) || 'text'](
        response,
        config
      );

      // Fallback enforcement for environments without ReadableStream support
      // (legacy runtimes). Detect materialized size from typed output; skip
      // streams/Response passthrough since the user will read those themselves.
      if (hasMaxContentLength && !supportsResponseStream && !isStreamResponse) {
        let materializedSize;
        if (responseData != null) {
          if (typeof responseData.byteLength === 'number') {
            materializedSize = responseData.byteLength;
          } else if (typeof responseData.size === 'number') {
            materializedSize = responseData.size;
          } else if (typeof responseData === 'string') {
            materializedSize =
              typeof TextEncoder === 'function'
                ? new TextEncoder().encode(responseData).byteLength
                : responseData.length;
          }
        }
        if (typeof materializedSize === 'number' && materializedSize > maxContentLength) {
          throw new AxiosError(
            'maxContentLength size of ' + maxContentLength + ' exceeded',
            AxiosError.ERR_BAD_RESPONSE,
            config,
            request
          );
        }
      }

      (!isStreamResponse || !streamTracked) && unsubscribe && unsubscribe();

      return await new Promise((resolve, reject) => {
        settle(resolve, reject, {
          data: responseData,
          headers: AxiosHeaders.from(response.headers),
          status: response.status,
          statusText: response.statusText,
          config,
          request,
        });
      });
    } catch (err) {
      unsubscribe && unsubscribe();

      // Safari can surface fetch aborts as a DOMException-like object whose
      // branded getters throw. Prefer our composed signal reason before reading
      // the caught error, preserving timeout vs cancellation semantics.
      if (composedSignal && composedSignal.aborted && composedSignal.reason instanceof AxiosError) {
        const canceledError = composedSignal.reason;
        canceledError.config = config;
        request && (canceledError.request = request);
        if (err !== canceledError) {
          // Non-enumerable to match native Error `cause` semantics so loggers
          // don't recurse into circular fetch internals (see #7205).
          Object.defineProperty(canceledError, 'cause', {
            __proto__: null,
            value: err,
            writable: true,
            enumerable: false,
            configurable: true,
          });
        }
        throw canceledError;
      }

      // Surface a maxBodyLength violation we raised while the request body was
      // being streamed. Keeping the original error (rather than reading
      // `err.cause.isAxiosError`) keeps the error deterministic across runtimes
      // and avoids both prototype-pollution reads and mis-attributing a foreign
      // AxiosError that merely happened to land in `err.cause`.
      if (pendingBodyError) {
        request && !pendingBodyError.request && (pendingBodyError.request = request);
        throw pendingBodyError;
      }

      if (pendingResponseError) {
        throw pendingResponseError;
      }

      // Re-throw AxiosErrors we raised synchronously (data: URL / content-length
      // pre-checks, response size enforcement) without re-wrapping them.
      if (err instanceof AxiosError) {
        request && !err.request && (err.request = request);
        throw err;
      }

      if (err && err.name === 'TypeError' && /Load failed|fetch/i.test(err.message)) {
        const networkError = new AxiosError(
          'Network Error',
          AxiosError.ERR_NETWORK,
          config,
          request,
          err && err.response
        );
        // Non-enumerable to match native Error `cause` semantics so loggers
        // don't recurse into circular fetch internals (see #7205).
        Object.defineProperty(networkError, 'cause', {
          __proto__: null,
          value: err.cause || err,
          writable: true,
          enumerable: false,
          configurable: true,
        });
        throw networkError;
      }

      throw AxiosError.from(err, err && err.code, config, request, err && err.response);
    }
  };
};

const seedCache = new Map();

// Every adapter the factory has created. The adapter is cached per
// environment, so one created for another environment, such as by
// `axios.getAdapter('fetch')` without a config, is still recognized.
const createdAdapters = new WeakSet();

const createAdapter = (env) => {
  const adapter = factory(env);

  adapter && createdAdapters.add(adapter);

  return adapter;
};

/**
 * Check whether a function was created by the fetch adapter factory.
 *
 * @param {*} adapter The value to check
 *
 * @returns {boolean} `true` for a built-in fetch adapter
 */
export const isFetchAdapter = (adapter) => createdAdapters.has(adapter);

export const getFetch = (config) => {
  const env = Object.create(null);
  const configuredEnv = config && utils.hasOwnProp(config, 'env') && config.env;
  ['fetch', 'Request', 'Response', 'Blob'].forEach((key) => {
    if (configuredEnv && utils.hasOwnProp(configuredEnv, key)) {
      env[key] = configuredEnv[key];
    }
  });
  const { fetch, Request, Response, Blob } = env;
  const seeds = [Request, Response, fetch, Blob];

  let len = seeds.length,
    i = len,
    seed,
    target,
    map = seedCache;

  while (i--) {
    seed = seeds[i];
    target = map.get(seed);

    target === undefined && map.set(seed, (target = i ? new Map() : createAdapter(env)));

    map = target;
  }

  return target;
};

const adapter = getFetch();

export default adapter;
