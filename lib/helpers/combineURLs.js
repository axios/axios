'use strict';

/**
 * Creates a new URL by combining the specified URLs
 *
 * @param {string} baseURL The base URL
 * @param {string} relativeURL The relative URL
 *
 * @returns {string} The combined URL
 */
export default function combineURLs(baseURL, relativeURL) {
  if (!relativeURL) {
    return baseURL;
  }

  // A query- or fragment-only URL refers to the base path itself, as in URL resolution.
  if (relativeURL[0] === '?' || relativeURL[0] === '#') {
    return baseURL + relativeURL;
  }

  let end = baseURL.length;

  while (end > 0 && baseURL.charCodeAt(end - 1) === 47) {
    end--;
  }

  if (end === 0) {
    // A base made only of slashes points at the root of the current origin.
    // Drop leading slashes, backslashes, tabs and newlines from the relative
    // URL as well: URL parsers ignore tabs and newlines and treat '\\' as '/',
    // so leaving them would turn the result into a protocol-relative URL.
    return '/' + relativeURL.replace(/^[/\\\t\n\r]+/, '');
  }

  return baseURL.slice(0, end) + '/' + relativeURL.replace(/^\/+/, '');
}
