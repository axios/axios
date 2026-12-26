'use strict';

import AxiosError from '../core/AxiosError.js';
import parseProtocol from './parseProtocol.js';
import platform from '../platform/index.js';

// RFC 2397: data:[<mediatype>][;base64],<data>
// mediatype = type/subtype followed by optional ;name=value parameters
// The `i` flag makes the `;base64` token case-insensitive, matching the WHATWG
// URL/Fetch data URL processor (and therefore the fetch adapter and browsers).
// The remaining character classes do not depend on letter case.
const DATA_URL_PATTERN = /^([^,;/]+\/[^,;/]+)?((?:;[^,;=]+=[^,;]+)*)(;base64)?,([\s\S]*)$/i;

// RFC 2397 encodes the body as URL-encoded octets: `%XX` is one byte, and an escape that is not
// two hex digits stays literal, as in the Fetch data URL processor. Decoding to a string first
// would reject octets that are not valid UTF-8 and escapes such as `100%`.
const decodePercentEncodedBody = (body) => {
  // The decoded length, counted before allocating: an escape spends three bytes in the encoded
  // body and one here. Sizing the buffer from the encoded body would let a percent-encoded body
  // reserve three times the size the HTTP adapter's memory pre-check counted, and the result
  // keeps that allocation alive.
  let length = 0;

  for (let i = 0; i < body.length; i++) {
    const escape = body.slice(i + 1, i + 3);

    if (body[i] === '%' && /^[\da-f]{2}$/i.test(escape)) {
      length += 1;
      i += 2;
    } else {
      const char = String.fromCodePoint(body.codePointAt(i));
      i += char.length - 1;
      length += Buffer.byteLength(char, 'utf8');
    }
  }

  const buffer = Buffer.allocUnsafe(length);
  let offset = 0;

  for (let i = 0; i < body.length; i++) {
    const escape = body.slice(i + 1, i + 3);

    if (body[i] === '%' && /^[\da-f]{2}$/i.test(escape)) {
      buffer[offset++] = parseInt(escape, 16);
      i += 2;
    } else {
      const char = String.fromCodePoint(body.codePointAt(i));
      i += char.length - 1;
      offset += buffer.write(char, offset, 'utf8');
    }
  }

  return buffer.subarray(0, offset);
};

/**
 * Parse data uri to a Buffer or Blob
 *
 * @param {String} uri
 * @param {?Boolean} asBlob
 * @param {?Object} options
 * @param {?Function} options.Blob
 *
 * @returns {Buffer|Blob}
 */
export default function fromDataURI(uri, asBlob, options) {
  const _Blob = (options && options.Blob) || platform.classes.Blob;
  const protocol = parseProtocol(uri);

  if (asBlob === undefined && _Blob) {
    asBlob = true;
  }

  if (protocol === 'data') {
    uri = protocol.length ? uri.slice(protocol.length + 1) : uri;

    const match = DATA_URL_PATTERN.exec(uri);

    if (!match) {
      throw new AxiosError('Invalid URL', AxiosError.ERR_INVALID_URL);
    }

    const type = match[1];
    const params = match[2];
    const encoding = match[3] ? 'base64' : 'utf8';
    const body = match[4];

    // RFC 2397 section 3: default mediatype is text/plain;charset=US-ASCII
    // Bare `data:,` leaves mime undefined; Blob normalises that to "" per spec.
    let mime = '';
    if (type) {
      mime = params ? type + params : type;
    } else if (params) {
      mime = 'text/plain' + params;
    }

    const buffer =
      encoding === 'base64'
        ? Buffer.from(
            body.replace(/%([\da-f]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16))),
            'base64'
          )
        : decodePercentEncodedBody(body);

    if (asBlob) {
      if (!_Blob) {
        throw new AxiosError('Blob is not supported', AxiosError.ERR_NOT_SUPPORT);
      }

      return new _Blob([buffer], { type: mime });
    }

    return buffer;
  }

  throw new AxiosError('Unsupported protocol ' + protocol, AxiosError.ERR_NOT_SUPPORT);
}
