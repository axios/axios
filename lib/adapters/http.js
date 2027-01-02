'use strict';

var utils = require('./../utils');
var settle = require('./../core/settle');
var buildFullPath = require('../core/buildFullPath');
var buildURL = require('./../helpers/buildURL');
var getProxyForUrl = require('../helpers/proxyFromEnv').getProxyForUrl;
var http = require('http');
var https = require('https');
var httpFollow = require('follow-redirects/http');
var httpsFollow = require('follow-redirects/https');
var url = require('url');
var path = require('path');
var zlib = require('zlib');
var VERSION = require('./../env/data').version;
var transitionalDefaults = require('../defaults/transitional');
var AxiosError = require('../core/AxiosError');
var canceledErrorFromSignal = require('../cancel/fromSignal');
var platform = require('../platform');
var fromDataURI = require('../helpers/fromDataURI');
var stream = require('stream');
var estimateDataURLDecodedBytes = require('../helpers/estimateDataURLDecodedBytes.js');
var shouldBypassProxy = require('../helpers/shouldBypassProxy');
var getDirectAgent = require('../helpers/getDirectAgent');

var isHttps = /https:?/;

var supportedProtocols = platform.protocols.map(function(protocol) {
  return protocol + ':';
});

// Options that follow-redirects reads but axios does not always set.
// follow-redirects copies the request options into a plain object, so any of
// these left unset would be read from Object.prototype. hostname and port are
// only unset for socketPath requests. Audited against follow-redirects 1.16.3.
var REDIRECT_OPTION_KEYS = [
  'host',
  'hostname',
  'port',
  'pathname',
  'search',
  'hash',
  'query',
  'slashes',
  'followRedirects',
  'trackRedirects',
  'sensitiveHeaders'
];

// follow-redirects reads these when a response arrives rather than when the
// request starts, so they are pinned even when nothing is inherited yet.
var RESPONSE_OPTION_KEYS = ['followRedirects', 'trackRedirects'];

/**
 * Give the options follow-redirects reads an own value whenever one would
 * otherwise be inherited. dispatchBeforeRedirect also resets host, auth and
 * query on each redirect hop. Other keys that are not inherited are left
 * unset, so the options object keeps its usual shape.
 *
 * @param {Object} options
 */
function setRedirectDefaults(options) {
  REDIRECT_OPTION_KEYS.forEach(function setDefault(key) {
    if (utils.hasOwnProperty(options, key)) {
      return;
    }
    if (key in options || RESPONSE_OPTION_KEYS.indexOf(key) !== -1) {
      options[key] = undefined;
    }
  });
}

function dispatchBeforeRedirect(options, responseDetails, requestDetails) {
  // follow-redirects copies auth and query from a WHATWG URL, which has
  // neither, so both would otherwise be read from Object.prototype.
  options.auth = undefined;
  options.query = undefined;
  var sameOrigin = false;
  try {
    sameOrigin = new url.URL(requestDetails.url).origin === new url.URL(options.href).origin;
  } catch (err) {
    // Leave the comparison false when either URL is unavailable.
  }
  if (!sameOrigin) {
    Object.keys(options.headers).forEach(function(header) {
      if (/^(authorization|cookie)$/i.test(header)) {
        delete options.headers[header];
      }
    });
  }
  if (options.beforeRedirects.proxy) {
    options.beforeRedirects.proxy(options);
  }
  if (options.beforeRedirects.direct) {
    options.beforeRedirects.direct(options);
  }
  if (options.beforeRedirects.config) {
    options.beforeRedirects.config(options);
  }
  // follow-redirects deletes a truthy host after this hook returns, which
  // would let the next hop read host from Object.prototype. Fold it into
  // hostname the same way follow-redirects does, but keep an own value.
  if (options.host && !options.hostname) {
    options.hostname = options.host;
  }
  options.host = undefined;
  setRedirectDefaults(options);
}

function setDirectAgent(options, httpAgent, httpsAgent) {
  var secure = isHttps.test(options.protocol);
  var agent = getDirectAgent(secure ? httpsAgent : httpAgent, secure ? https : http);
  options.agent = agent;
  options.agents[secure ? 'https' : 'http'] = agent;
}

function removeProxyAuthorization(headers) {
  Object.keys(headers).forEach(function removeHeader(header) {
    if (header.toLowerCase() === 'proxy-authorization') {
      delete headers[header];
    }
  });
}

// Windows named pipes and Linux abstract sockets (leading NUL byte) are not
// filesystem paths, so they are compared and connected to as given.
function isNonFileSocketPath(socketPath) {
  return /^\\\\[.?]\\pipe\\/i.test(socketPath) || socketPath.charAt(0) === '\0';
}

function normalizeSocketPath(socketPath) {
  if (isNonFileSocketPath(socketPath)) {
    return socketPath;
  }

  return path.resolve(socketPath);
}

// The longest socket path every supported platform accepts: sun_path is 104
// bytes on macOS and the BSDs and 108 on Linux, including the trailing NUL.
var MAX_SOCKET_PATH_BYTES = 103;

// The path to connect to when an allowlist is in use. `..` is collapsed
// lexically, as the allowlist check does, so a symlinked directory cannot send
// the connection somewhere the check did not allow.
//
// The absolute path is used whenever it fits, so the target does not depend on
// the working directory when the connection opens (an Agent can open it later,
// after a process.chdir()). Only when the absolute path is too long is the
// shorter path relative to the working directory used. Either way the result
// is never longer than the absolute path, because some Node versions silently
// truncate a socket path that is too long and would connect to a prefix of it.
function getConnectSocketPath(socketPath) {
  if (isNonFileSocketPath(socketPath)) {
    return socketPath;
  }

  var resolved = path.resolve(socketPath);

  if (
    path.isAbsolute(socketPath) ||
    Buffer.byteLength(resolved) <= MAX_SOCKET_PATH_BYTES
  ) {
    return resolved;
  }

  var relative = path.relative(process.cwd(), resolved) || '.';

  return Buffer.byteLength(relative) < Buffer.byteLength(resolved) ?
    relative :
    resolved;
}

function getAllowedSocketPaths(allowedSocketPaths) {
  if (
    allowedSocketPaths === null ||
    typeof allowedSocketPaths === 'undefined'
  ) {
    return null;
  }

  if (utils.isString(allowedSocketPaths)) {
    return [allowedSocketPaths];
  }

  if (utils.isArray(allowedSocketPaths)) {
    for (var i = 0; i < allowedSocketPaths.length; i++) {
      if (!utils.isString(allowedSocketPaths[i])) {
        return false;
      }
    }

    return allowedSocketPaths;
  }

  return false;
}

// Validates socketPath against allowedSocketPaths and returns the path to
// connect to, an AxiosError, or null when there is no socketPath. Each config
// value is read once by the caller, so the path that is connected is the one
// that was checked. It returns plain values rather than an object so no result
// field can be inherited from a polluted Object.prototype.
function resolveSocketPath(socketPath, allowedSocketPaths, config) {
  if (!socketPath) {
    return null;
  }

  if (!utils.isString(socketPath)) {
    return new AxiosError(
      'config.socketPath must be a string',
      AxiosError.ERR_BAD_OPTION_VALUE,
      config
    );
  }

  allowedSocketPaths = getAllowedSocketPaths(allowedSocketPaths);

  if (allowedSocketPaths === false) {
    return new AxiosError(
      'config.allowedSocketPaths must be a string, an array of strings, or null',
      AxiosError.ERR_BAD_OPTION_VALUE,
      config
    );
  }

  if (!allowedSocketPaths) {
    return socketPath;
  }

  // The checked value is derived from the path that will be connected, so the
  // two cannot disagree.
  var connectSocketPath = getConnectSocketPath(socketPath);
  var normalizedSocketPath = normalizeSocketPath(connectSocketPath);
  var allowed = allowedSocketPaths.some(
    function isAllowed(allowedSocketPath) {
      return normalizeSocketPath(allowedSocketPath) === normalizedSocketPath;
    }
  );

  if (!allowed) {
    return new AxiosError(
      'config.socketPath is not allowed by config.allowedSocketPaths',
      AxiosError.ERR_BAD_OPTION_VALUE,
      config
    );
  }

  return connectSocketPath;
}

/**
 * Normalize a configured HTTP(S) proxy protocol to the `scheme:` form Node expects.
 *
 * `AxiosProxyConfig.protocol` is documented (and typed) as a bare scheme such
 * as `'http'`, but the value is handed straight to `http.request` as
 * `options.protocol`, where it is compared verbatim against the agent's own
 * `protocol`. A missing colon therefore made every documented proxy config
 * fail with `ERR_ASSERTION: protocol mismatch`. Schemes are case-insensitive,
 * so fold to lower case as well.
 *
 * @param {*} protocol The configured proxy protocol
 * @returns {string|undefined} The normalized protocol, or undefined for non-strings or an empty string
 * @throws {AxiosError} If a non-empty string is not an HTTP(S) protocol
 */
function normalizeProxyProtocol(protocol) {
  if (typeof protocol !== 'string' || protocol === '') {
    return undefined;
  }

  var normalized = protocol.trim().toLowerCase();

  if (normalized === 'http' || normalized === 'https') {
    return normalized + ':';
  }

  if (normalized === 'http:' || normalized === 'https:') {
    return normalized;
  }

  // Never infer a transport from an explicitly invalid string: an HTTP target
  // could otherwise send HTTPS proxy credentials over a plaintext connection.
  throw new AxiosError(
    'proxy.protocol must be http or https',
    AxiosError.ERR_BAD_OPTION_VALUE
  );
}

/**
 *
 * @param {http.ClientRequestArgs} options
 * @param {AxiosProxyConfig} configProxy
 * @param {string} location
 */
function setProxy(options, configProxy, location) {
  var proxy = configProxy;
  if (!proxy && proxy !== false) {
    var proxyUrl = getProxyForUrl(location);
    if (proxyUrl) {
      if (!shouldBypassProxy(location)) {
        proxy = url.parse(proxyUrl);
        // replace 'host' since the proxy object is not a URL object
        proxy.host = proxy.hostname;
      }
    }
  }
  if (!proxy) {
    removeProxyAuthorization(options.headers);
  }
  if (proxy) {
    // Validate before adding proxy credentials or configuring a connection.
    var proxyProtocol = normalizeProxyProtocol(
      utils.hasOwnProperty(proxy, 'protocol') ? proxy.protocol : undefined
    );

    // Basic proxy authorization
    var proxyAuth = utils.hasOwnProperty(proxy, 'auth')
      ? proxy.auth
      : undefined;
    if (proxyAuth) {
      // Support proxy auth object form
      if (utils.isObject(proxyAuth)) {
        var proxyUsername = utils.hasOwnProperty(proxyAuth, 'username')
          ? proxyAuth.username
          : '';
        var proxyPassword = utils.hasOwnProperty(proxyAuth, 'password')
          ? proxyAuth.password
          : '';
        proxyAuth =
          proxyUsername || proxyPassword
            ? proxyUsername + ':' + proxyPassword
            : undefined;
      }
      if (proxyAuth) {
        var base64 = Buffer.from(proxyAuth, 'utf8').toString('base64');
        removeProxyAuthorization(options.headers);
        options.headers['Proxy-Authorization'] = 'Basic ' + base64;
      }
    }

    options.headers.host =
      options.hostname + (options.port ? ':' + options.port : '');
    options.hostname = proxy.host;
    options.host = proxy.host;
    options.port = proxy.port;
    options.path = location;

    // Preserve the target protocol when no normalized proxy protocol is supplied.
    // Defaulting to HTTP here could downgrade an existing HTTPS proxy connection.
    if (proxyProtocol) {
      options.protocol = proxyProtocol;
    }
  }

  options.beforeRedirects.proxy = function beforeRedirect(redirectOptions) {
    // Configure proxy for redirected request, passing the original config proxy to apply
    // the exact same logic as if the redirected request was performed by axios directly.
    setProxy(redirectOptions, configProxy, redirectOptions.href);
  };
}

/*eslint consistent-return:0*/
module.exports = function httpAdapter(config) {
  return new Promise(function dispatchHttpRequest(
    resolvePromise,
    rejectPromise
  ) {
    var onCanceled;
    function done() {
      if (config.cancelToken) {
        config.cancelToken.unsubscribe(onCanceled);
      }

      if (config.signal) {
        config.signal.removeEventListener('abort', onCanceled);
      }
    }
    var resolve = function resolve(value) {
      done();
      resolvePromise(value);
    };
    var rejected = false;
    var reject = function reject(value) {
      done();
      rejected = true;
      rejectPromise(value);
    };
    var data = config.data;
    var responseType = config.responseType;
    var responseEncoding = config.responseEncoding;
    var method = config.method.toUpperCase();

    // Parse url
    var fullPath = buildFullPath(
      config.baseURL,
      config.url,
      config.allowAbsoluteUrls
    );
    var parsed = url.parse(fullPath);
    var protocol = parsed.protocol || supportedProtocols[0];

    if (protocol === 'data:') {
      // Apply the same semantics as HTTP: only enforce if a finite, non-negative cap is set.
      if (config.maxContentLength > -1) {
        // Use the exact string passed to fromDataURI (config.url); fall back to fullPath if needed.
        var dataUrl = String(config.url || fullPath || '');
        var estimated = estimateDataURLDecodedBytes(dataUrl);

        if (estimated > config.maxContentLength) {
          return reject(
            new AxiosError(
              'maxContentLength size of ' +
                config.maxContentLength +
              ' exceeded',
              AxiosError.ERR_BAD_RESPONSE,
              config
            )
          );
        }
      }

      var convertedData;

      if (method !== 'GET') {
        return settle(resolve, reject, {
          status: 405,
          statusText: 'method not allowed',
          headers: {},
          config: config
        });
      }

      try {
        var envOption = utils.hasOwnProperty(config, 'env')
          ? config.env
          : undefined;
        convertedData = fromDataURI(config.url, responseType === 'blob', {
          Blob: envOption && envOption.Blob
        });
      } catch (err) {
        throw AxiosError.from(err, AxiosError.ERR_BAD_REQUEST, config);
      }

      // Check bytes before converting the result to text or a stream.
      if (config.maxContentLength > -1 &&
        (responseType === 'blob' ? convertedData.size : convertedData.length) > config.maxContentLength) {
        return reject(
          new AxiosError(
            'maxContentLength size of ' + config.maxContentLength + ' exceeded',
            AxiosError.ERR_BAD_RESPONSE,
            config
          )
        );
      }

      if (responseType === 'text') {
        convertedData = convertedData.toString(responseEncoding);

        if (!responseEncoding || responseEncoding === 'utf8') {
          data = utils.stripBOM(convertedData);
        }
      } else if (responseType === 'stream') {
        convertedData = stream.Readable.from(convertedData);
      }

      return settle(resolve, reject, {
        data: convertedData,
        status: 200,
        statusText: 'OK',
        headers: {},
        config: config
      });
    }

    if (supportedProtocols.indexOf(protocol) === -1) {
      return reject(
        new AxiosError(
          'Unsupported protocol ' + protocol,
          AxiosError.ERR_BAD_REQUEST,
          config
        )
      );
    }

    var headers = config.headers;
    var headerNames = {};

    Object.keys(headers).forEach(function storeLowerName(name) {
      headerNames[name.toLowerCase()] = name;
    });

    var contentLengthName = headerNames['content-length'];
    var configContentLength = contentLengthName && headers[contentLengthName];

    // Set User-Agent (required by some servers)
    // See https://github.com/axios/axios/issues/69
    if ('user-agent' in headerNames) {
      // User-Agent is specified; handle case where no UA header is desired
      if (!headers[headerNames['user-agent']]) {
        delete headers[headerNames['user-agent']];
      }
      // Otherwise, use specified value
    } else {
      // Only set header if it hasn't been set in config
      headers['User-Agent'] = 'axios/' + VERSION;
    }

    // support for https://www.npmjs.com/package/form-data api
    if (
      utils.isFormData(data) &&
      utils.isFunction(data.getHeaders) &&
      data.getHeaders !== Object.prototype.getHeaders
    ) {
      var formHeaders = data.getHeaders();
      if (config.formDataHeaderPolicy === 'content-only') {
        Object.keys(formHeaders).forEach(function copyContentHeader(name) {
          var lowerName = name.toLowerCase();
          if (lowerName === 'content-type' || lowerName === 'content-length') {
            headers[name] = formHeaders[name];
          }
        });
      } else {
        Object.assign(headers, formHeaders);
      }
    } else if (data && !utils.isStream(data)) {
      if (Buffer.isBuffer(data)) {
        // Nothing to do...
      } else if (utils.isArrayBuffer(data)) {
        data = Buffer.from(new Uint8Array(data));
      } else if (utils.isString(data)) {
        data = Buffer.from(data, 'utf-8');
      } else {
        return reject(
          new AxiosError(
            'Data after transformation must be a string, an ArrayBuffer, a Buffer, or a Stream',
            AxiosError.ERR_BAD_REQUEST,
            config
          )
        );
      }

      if (config.maxBodyLength > -1 && data.length > config.maxBodyLength) {
        return reject(
          new AxiosError(
            'Request body larger than maxBodyLength limit',
            AxiosError.ERR_BAD_REQUEST,
            config
          )
        );
      }

      // Add Content-Length header if data exists
      if (!headerNames['content-length']) {
        headers['Content-Length'] = data.length;
      }
    }

    // HTTP basic authentication
    var auth = undefined;
    var configAuth = utils.hasOwnProperty(config, 'auth') ? config.auth : undefined;
    if (configAuth) {
      var username = utils.hasOwnProperty(configAuth, 'username') ? configAuth.username || '' : '';
      var password = utils.hasOwnProperty(configAuth, 'password') ? configAuth.password || '' : '';
      auth = username + ':' + password;
    }

    if (!auth && parsed.auth) {
      var urlAuth = parsed.auth.split(':');
      var urlUsername = urlAuth[0] || '';
      var urlPassword = urlAuth[1] || '';
      auth = urlUsername + ':' + urlPassword;
    }

    if (auth && headerNames.authorization) {
      delete headers[headerNames.authorization];
    }

    // Callers reuse config.headers to retry with another body, so the config must not keep
    // the length computed for this body.
    function restoreContentLength() {
      Object.keys(headers).forEach(function restoreHeader(name) {
        if (name === contentLengthName) {
          headers[name] = configContentLength;
        } else if (name.toLowerCase() === 'content-length') {
          delete headers[name];
        }
      });
    }

    var paramsSerializer = utils.hasOwnProperty(config, 'paramsSerializer') ? config.paramsSerializer : undefined;

    try {
      buildURL(parsed.path, config.params, paramsSerializer).replace(
        /^\?/,
        ''
      );
    } catch (err) {
      restoreContentLength();
      var customErr = new Error(err.message);
      customErr.config = config;
      customErr.url = config.url;
      customErr.exists = true;
      reject(customErr);
    }

    var configProxy = utils.hasOwnProperty(config, 'proxy') ? config.proxy : undefined;
    var httpAgent = config.httpAgent;
    var httpsAgent = config.httpsAgent;
    var options = {
      path: buildURL(
        parsed.path,
        config.params,
        paramsSerializer
      ).replace(/^\?/, ''),
      method: method,
      // A copy, taken after paramsSerializer has run because it may set headers.
      // Null-prototype, so follow-redirects cannot read an inherited header such
      // as `host`.
      headers: Object.assign(Object.create(null), headers),
      agents: { http: httpAgent, https: httpsAgent },
      auth: auth,
      protocol: protocol,
      beforeRedirect: dispatchBeforeRedirect,
      // Null-prototype. dispatchBeforeRedirect calls whatever it finds here, and
      // the `config` hook is only populated when the caller supplies
      // beforeRedirect, so a plain object left an inherited function reachable
      // and able to rewrite the redirect target.
      beforeRedirects: Object.create(null)
    };
    restoreContentLength();

    var socketTarget = resolveSocketPath(
      config.socketPath,
      config.allowedSocketPaths,
      config
    );
    if (socketTarget instanceof AxiosError) {
      return reject(socketTarget);
    }

    if (socketTarget) {
      options.socketPath = socketTarget;
    } else {
      // Node 14 and older copy the request options into a plain object and
      // read socketPath from it, so an inherited value would turn this into a
      // socket request. Only pinned when one is inherited, to keep the usual
      // shape of the options object.
      if ('socketPath' in options) {
        options.socketPath = undefined;
      }
      options.hostname = parsed.hostname;
      options.port = parsed.port;
      setProxy(
        options,
        configProxy,
        protocol + '//' + parsed.host + options.path
      );
    }

    var transport;
    var isHttpsRequest = isHttps.test(options.protocol);
    if (configProxy === false) {
      setDirectAgent(options, httpAgent, httpsAgent);
      options.beforeRedirects.direct = function(redirectOptions) {
        setDirectAgent(redirectOptions, httpAgent, httpsAgent);
      };
    } else {
      options.agent = isHttpsRequest ? httpsAgent : httpAgent;
    }
    if (utils.hasOwnProperty(config, 'transport') && config.transport) {
      transport = config.transport;
    } else if (config.maxRedirects === 0) {
      transport = isHttpsRequest ? https : http;
    } else {
      if (config.maxRedirects) {
        options.maxRedirects = config.maxRedirects;
      }
      if (config.beforeRedirect) {
        options.beforeRedirects.config = config.beforeRedirect;
      }
      setRedirectDefaults(options);
      transport = isHttpsRequest ? httpsFollow : httpFollow;
    }

    if (config.maxBodyLength > -1) {
      options.maxBodyLength = config.maxBodyLength;
    } else {
      // follow-redirects does not skip comparison, so it should always succeed for axios -1 unlimited
      options.maxBodyLength = Infinity;
    }

    if (config.insecureHTTPParser) {
      options.insecureHTTPParser = config.insecureHTTPParser;
    }

    // Create the request
    var req = transport.request(options, function handleResponse(res) {
      if (req.aborted) return;

      // uncompress the response body transparently if required
      var responseStream = res;

      // return the last request in case of redirects
      var lastRequest = res.req || req;

      // if decompress disabled we should not decompress
      if (config.decompress !== false) {
        // if no content, but headers still say that it is encoded,
        // remove the header not confuse downstream operations
        if (data && data.length === 0 && res.headers['content-encoding']) {
          delete res.headers['content-encoding'];
        }

        switch (res.headers['content-encoding']) {
        /*eslint default-case:0*/
        case 'gzip':
        case 'compress':
        case 'deflate':
          // add the unzipper to the body stream processing pipeline
          responseStream = responseStream.pipe(zlib.createUnzip());

          // remove the content-encoding in order to not confuse downstream operations
          delete res.headers['content-encoding'];
          break;
        }
      }

      var response = {
        status: res.statusCode,
        statusText: res.statusMessage,
        headers: res.headers,
        config: config,
        request: lastRequest
      };

      if (responseType === 'stream') {
        // Enforce maxContentLength on streamed responses too.
        // Previously the stream path bypassed the size guard because the check only
        // ran on the buffering branch.
        if (config.maxContentLength > -1) {
          var maxContentLength = config.maxContentLength;
          var streamedBytes = 0;
          var limiter = new stream.Transform({
            transform: function transformChunk(chunk, encoding, callback) {
              streamedBytes += chunk.length;
              if (streamedBytes > maxContentLength) {
                callback(
                  new AxiosError(
                    'maxContentLength size of ' +
                      maxContentLength +
                    ' exceeded',
                    AxiosError.ERR_BAD_RESPONSE,
                    config,
                    lastRequest
                  )
                );
                return;
              }
              callback(null, chunk);
            }
          });
          limiter.on('error', function handleLimiterError() {
            rejected = true;
            responseStream.destroy();
          });
          responseStream.on('error', function forwardError(err) {
            limiter.destroy(err);
          });
          response.data = limiter;
          settle(resolve, reject, response);
          // Defer piping via setImmediate so the caller's `.then` (a microtask)
          // has run and attached any `error`/`data` listeners before chunks flow
          // through the transform. `process.nextTick` would drain before those
          // microtasks and lose the error event.
          setImmediate(function startPipe() {
            responseStream.pipe(limiter);
          });
        } else {
          response.data = responseStream;
          settle(resolve, reject, response);
        }
      } else {
        var responseBuffer = [];
        var totalResponseBytes = 0;
        responseStream.on('data', function handleStreamData(chunk) {
          responseBuffer.push(chunk);
          totalResponseBytes += chunk.length;

          // make sure the content length is not over the maxContentLength if specified
          if (
            config.maxContentLength > -1 &&
            totalResponseBytes > config.maxContentLength
          ) {
            // stream.destroy() emit aborted event before calling reject() on Node.js v16
            rejected = true;
            responseStream.destroy();
            reject(
              new AxiosError(
                'maxContentLength size of ' +
                  config.maxContentLength +
                  ' exceeded',
                AxiosError.ERR_BAD_RESPONSE,
                config,
                lastRequest
              )
            );
          }
        });

        responseStream.on('aborted', function handlerStreamAborted() {
          if (rejected) {
            return;
          }
          responseStream.destroy();
          reject(
            new AxiosError(
              'response stream aborted',
              AxiosError.ECONNABORTED,
              config,
              lastRequest
            )
          );
        });

        responseStream.on('error', function handleStreamError(err) {
          if (req.aborted) return;
          reject(AxiosError.from(err, null, config, lastRequest));
        });

        responseStream.on('end', function handleStreamEnd() {
          try {
            var responseData =
              responseBuffer.length === 1
                ? responseBuffer[0]
                : Buffer.concat(responseBuffer);
            if (responseType !== 'arraybuffer') {
              responseData = responseData.toString(responseEncoding);
              if (!responseEncoding || responseEncoding === 'utf8') {
                responseData = utils.stripBOM(responseData);
              }
            }
            response.data = responseData;
          } catch (err) {
            reject(
              AxiosError.from(err, null, config, response.request, response)
            );
          }
          settle(resolve, reject, response);
        });
      }
    });

    // Handle errors
    req.on('error', function handleRequestError(err) {
      // @todo remove
      // if (req.aborted && err.code !== AxiosError.ERR_FR_TOO_MANY_REDIRECTS) return;
      reject(AxiosError.from(err, null, config, req));
    });

    // set tcp keep alive to prevent drop connection by peer
    req.on('socket', function handleRequestSocket(socket) {
      // default interval of sending ack packet is 1 minute
      socket.setKeepAlive(true, 1000 * 60);
    });

    // Handle request timeout
    if (config.timeout) {
      // Force an int timeout so the `req` interface gets a clean number.
      // The try/catch is required: merged config values have a null prototype,
      // and parseInt on a null-prototype object throws "Cannot convert object
      // to primitive value" because there is no inherited toString. Treating
      // that as NaN routes to the same ERR_BAD_OPTION_VALUE rejection as any
      // other unparsable value.
      var timeout;
      try {
        timeout = parseInt(config.timeout, 10);
      } catch (err) {
        timeout = NaN;
      }

      if (isNaN(timeout)) {
        reject(
          new AxiosError(
            'error trying to parse `config.timeout` to int',
            AxiosError.ERR_BAD_OPTION_VALUE,
            config,
            req
          )
        );

        return;
      }

      // Sometime, the response will be very slow, and does not respond, the connect event will be block by event loop system.
      // And timer callback will be fired, and abort() will be invoked before connection, then get "socket hang up" and code ECONNRESET.
      // At this time, if we have a large number of request, nodejs will hang up some socket on background. and the number will up and up.
      // And then these socket which be hang up will devouring CPU little by little.
      // ClientRequest.setTimeout will be fired on the specify milliseconds, and can make sure that abort() will be fired after connect.
      req.setTimeout(timeout, function handleRequestTimeout() {
        req.abort();
        var timeoutErrorMessage = config.timeout
          ? 'timeout of ' + config.timeout + 'ms exceeded'
          : 'timeout exceeded';
        var transitional = config.transitional || transitionalDefaults;
        if (config.timeoutErrorMessage) {
          timeoutErrorMessage = config.timeoutErrorMessage;
        }
        reject(
          new AxiosError(
            timeoutErrorMessage,
            transitional.clarifyTimeoutError
              ? AxiosError.ETIMEDOUT
              : AxiosError.ECONNABORTED,
            config,
            req
          )
        );
      });
    }

    if (config.cancelToken || config.signal) {
      // Handle cancellation
      // eslint-disable-next-line func-names
      onCanceled = function(cancel) {
        if (req.aborted) return;

        req.abort();
        reject(
          !cancel || cancel.type
            ? canceledErrorFromSignal(config.signal, config, req)
            : cancel
        );
      };

      config.cancelToken && config.cancelToken.subscribe(onCanceled);
      if (config.signal) {
        config.signal.aborted
          ? onCanceled()
          : config.signal.addEventListener('abort', onCanceled);
      }
    }

    // Send the request
    if (utils.isStream(data)) {
      data.on('error', function handleStreamError(err) {
        reject(AxiosError.from(err, config, null, req));
      });

      // Transform decodes string chunks to Buffers before counting, so every
      // transport receives at most maxBodyLength encoded bytes.
      if (config.maxBodyLength > -1) {
        var maxBodyLength = config.maxBodyLength;
        var uploadedBytes = 0;
        var bodyLimiter = new stream.Transform({
          transform: function transformChunk(chunk, encoding, callback) {
            uploadedBytes += chunk.length;
            if (uploadedBytes > maxBodyLength) {
              callback(
                new AxiosError(
                  'Request body larger than maxBodyLength limit',
                  AxiosError.ERR_BAD_REQUEST,
                  config,
                  req
                )
              );
              return;
            }
            callback(null, chunk);
          }
        });
        bodyLimiter.on('error', function handleLimiterError(err) {
          if (rejected) return;
          rejected = true;
          try {
            data.unpipe(bodyLimiter);
          } catch (e) {
            /* noop */
          }
          try {
            bodyLimiter.unpipe(req);
          } catch (e) {
            /* noop */
          }
          req.destroy();
          reject(err);
        });
        data.pipe(bodyLimiter).pipe(req);
      } else {
        data.pipe(req);
      }
    } else {
      req.end(data);
    }
  });
};
