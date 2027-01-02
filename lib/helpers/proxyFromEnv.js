'use strict';

// Resolves the proxy for a URL from the standard proxy environment variables.
// Adapted from proxy-from-env 2.1.0 (https://github.com/Rob--W/proxy-from-env).
// A variable that is not set on process.env itself is ignored when
// Object.prototype has a property of the same name. The port of a parsed URL
// is also read as a decimal number.
//
// proxy-from-env is distributed under the MIT License:
//
// Copyright (C) 2016-2018 Rob Wu <rob@robwu.nl>
//
// Permission is hereby granted, free of charge, to any person obtaining a copy of
// this software and associated documentation files (the "Software"), to deal in
// the Software without restriction, including without limitation the rights to
// use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies
// of the Software, and to permit persons to whom the Software is furnished to do
// so, subject to the following conditions:
//
// The above copyright notice and this permission notice shall be included in all
// copies or substantial portions of the Software.
//
// THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
// IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS
// FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
// COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER
// IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN
// CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

const hasOwnProperty = Object.prototype.hasOwnProperty;

const DEFAULT_PORTS = {
  ftp: 21,
  gopher: 70,
  http: 80,
  https: 443,
  ws: 80,
  wss: 443,
};

function parseUrl(urlString) {
  try {
    return new URL(urlString);
  } catch (err) {
    return null;
  }
}

/**
 * Read one environment variable without trusting Object.prototype.
 *
 * A name that is not set on process.env itself is ignored when Object.prototype
 * has a property of the same name. Any other name is read as usual, so an env
 * object that a test runner replaces or wraps keeps working.
 *
 * @param {string} name The exact name of the environment variable.
 * @returns {string|undefined} The value, or undefined when it must not be used.
 */
function readEnv(name) {
  const env = process.env;

  if (name in Object.prototype && !hasOwnProperty.call(env, name)) {
    return undefined;
  }

  return env[name];
}

/**
 * Get the value of an environment variable, preferring the lower-case name.
 *
 * @param {string} key The name of the environment variable.
 * @returns {string} The value, or an empty string when it is not set.
 */
export function getEnv(key) {
  return readEnv(key.toLowerCase()) || readEnv(key.toUpperCase()) || '';
}

/**
 * Determine whether a request to the given host and port should be proxied,
 * according to no_proxy.
 *
 * @param {string} hostname The host of the URL, with IPv6 brackets kept.
 * @param {number} port The effective port of the URL.
 * @returns {boolean} Whether the request should be proxied.
 */
function shouldProxy(hostname, port) {
  const noProxy = getEnv('no_proxy').toLowerCase();

  if (!noProxy) {
    return true;
  }

  if (noProxy === '*') {
    return false;
  }

  return noProxy.split(/[,\s]/).every((entry) => {
    if (!entry) {
      return true;
    }

    let entryHostname;
    let entryPort = 0;

    if (entry.charAt(0) === '[') {
      const bracketed = entry.match(/^(\[[^\]]+\])(?::(\d+))?$/);
      if (!bracketed) {
        return true;
      }
      entryHostname = bracketed[1];
      entryPort = bracketed[2] ? parseInt(bracketed[2], 10) : 0;
    } else if (entry.indexOf(':') !== entry.lastIndexOf(':')) {
      // Bare IPv6 literal (e.g. ::1 or 2001:db8::80): do not split the final
      // hextet as a port, and wrap in brackets to match `hostname`.
      entryHostname = '[' + entry + ']';
    } else {
      const parsedEntry = entry.match(/^([^:]+):(\d+)$/);
      entryHostname = parsedEntry ? parsedEntry[1] : entry;
      entryPort = parsedEntry ? parseInt(parsedEntry[2], 10) : 0;
    }

    if (entryPort && entryPort !== port) {
      return true;
    }

    if (!/^[.*]/.test(entryHostname)) {
      return hostname !== entryHostname;
    }

    if (entryHostname.charAt(0) === '*') {
      entryHostname = entryHostname.slice(1);
    }

    return !hostname.endsWith(entryHostname);
  });
}

/**
 * Get the proxy URL that should handle a request to the given URL.
 *
 * @param {string|URL|Object} url The request URL, a URL instance, or a
 *   compatible object such as the result of url.parse.
 * @returns {string} The proxy URL, or an empty string when no proxy applies.
 */
export function getProxyForUrl(url) {
  const parsedUrl = (typeof url === 'string' ? parseUrl(url) : url) || {};
  let proto = parsedUrl.protocol;
  let hostname = parsedUrl.host;
  let port = parsedUrl.port;

  if (typeof hostname !== 'string' || !hostname || typeof proto !== 'string') {
    return '';
  }

  proto = proto.split(':', 1)[0];
  // Strip the port this way rather than using parsedUrl.hostname so the
  // brackets around IPv6 addresses are kept.
  hostname = hostname.replace(/:\d*$/, '');
  port = parseInt(port, 10) || DEFAULT_PORTS[proto] || 0;

  if (!shouldProxy(hostname, port)) {
    return '';
  }

  let proxy = getEnv(proto + '_proxy') || getEnv('all_proxy');

  if (proxy && proxy.indexOf('://') === -1) {
    // No scheme in the proxy value: default to the request URL's scheme.
    proxy = proto + '://' + proxy;
  }

  return proxy;
}
