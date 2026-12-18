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

  // A query string or fragment in the base URL does not belong to the path
  // being extended: appending after it would put the relative path inside
  // the query or fragment. Keep the base query string (merged with any
  // query string of the relative URL) and drop the base fragment, which
  // identifies a part of the base resource, not of the combined one.
  // Query- or fragment-only relative URLs keep the existing behaviour.
  let baseQuery = '';
  if (relativeURL.charAt(0) !== '?' && relativeURL.charAt(0) !== '#') {
    const hashIndex = baseURL.indexOf('#');
    const withoutFragment = hashIndex === -1 ? baseURL : baseURL.slice(0, hashIndex);
    const queryIndex = withoutFragment.indexOf('?');

    if (queryIndex !== -1) {
      baseQuery = withoutFragment.slice(queryIndex + 1);
      baseURL = withoutFragment.slice(0, queryIndex);
    } else {
      baseURL = withoutFragment;
    }
  }

  let end = baseURL.length;

  while (end > 0 && baseURL.charCodeAt(end - 1) === 47) {
    end--;
  }

  let combined;
  if (end === 0) {
    // A base made only of slashes points at the root of the current origin.
    // Drop leading slashes, backslashes, tabs and newlines from the relative
    // URL as well: URL parsers ignore tabs and newlines and treat '\\' as '/',
    // so leaving them would turn the result into a protocol-relative URL.
    combined = '/' + relativeURL.replace(/^[/\\\t\n\r]+/, '');
  } else {
    combined = baseURL.slice(0, end) + '/' + relativeURL.replace(/^\/+/, '');
  }

  if (!baseQuery) {
    return combined;
  }

  // Insert the base query string before any fragment of the combined URL,
  // merging it with a query string the relative URL already carries
  const hashIndex = combined.indexOf('#');
  const beforeFragment = hashIndex === -1 ? combined : combined.slice(0, hashIndex);
  const fragment = hashIndex === -1 ? '' : combined.slice(hashIndex);

  if (beforeFragment.indexOf('?') === -1) {
    return beforeFragment + '?' + baseQuery + fragment;
  }

  const separator =
    beforeFragment.endsWith('?') || beforeFragment.endsWith('&') ? '' : '&';
  return beforeFragment + separator + baseQuery + fragment;
}
