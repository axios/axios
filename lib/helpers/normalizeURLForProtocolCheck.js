'use strict';

const urlParserControlCharacters = /[\t\n\r]/g;

/**
 * Match WHATWG URL preprocessing before checking a URL's protocol.
 *
 * @param {string} url
 *
 * @returns {string}
 */
export default function normalizeURLForProtocolCheck(url) {
  if (typeof url !== 'string') {
    return url;
  }

  let start = 0;
  let end = url.length;

  while (start < end && url.charCodeAt(start) <= 0x20) {
    start++;
  }

  while (end > start && url.charCodeAt(end - 1) <= 0x20) {
    end--;
  }

  return url.slice(start, end).replace(urlParserControlCharacters, '');
}
