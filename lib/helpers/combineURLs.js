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
  // Query- or fragment-only relative URLs keep the existing behaviour
  // unless the base carries a query string or fragment of its own:
  // joining with a slash there would put the slash inside the base
  // query/fragment (`/v1?x=1/?y=2`), so they attach to the base path
  // and merge with the base query instead.
  const queryOrFragmentOnly = relativeURL.charAt(0) === '?' || relativeURL.charAt(0) === '#';
  let baseQuery = '';
  let basePath = baseURL;
  const hashIndex = baseURL.indexOf('#');
  const withoutFragment = hashIndex === -1 ? baseURL : baseURL.slice(0, hashIndex);
  const queryIndex = withoutFragment.indexOf('?');

  if (queryIndex !== -1) {
    baseQuery = withoutFragment.slice(queryIndex + 1);
    basePath = withoutFragment.slice(0, queryIndex);
  } else {
    basePath = withoutFragment;
  }

  if (queryOrFragmentOnly && (hashIndex !== -1 || queryIndex !== -1)) {
    // Fall through to the merge below with the relative query/fragment
    // attached directly to the base path.
    baseURL = basePath + relativeURL;
    relativeURL = '';
  } else if (!queryOrFragmentOnly) {
    baseURL = basePath;
  }

  let end = baseURL.length;

  while (end > 0 && baseURL.charCodeAt(end - 1) === 47) {
    end--;
  }

  let combined;
  if (!relativeURL) {
    combined = baseURL;
  } else if (end === 0) {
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
  const combinedHashIndex = combined.indexOf('#');
  const beforeFragment = combinedHashIndex === -1 ? combined : combined.slice(0, combinedHashIndex);
  const fragment = combinedHashIndex === -1 ? '' : combined.slice(combinedHashIndex);

  const combinedQueryIndex = beforeFragment.indexOf('?');

  if (combinedQueryIndex === -1) {
    return beforeFragment + '?' + baseQuery + fragment;
  }

  // On conflicting keys the base value wins: the base URL is configured by
  // the developer and may carry security-sensitive parameters, while the
  // relative URL may be untrusted. Leaving duplicates with the relative
  // value first would let first-value parsers honour the untrusted value.
  const keyOf = (pair) => {
    const eq = pair.indexOf('=');
    // URL parsers remove raw tabs and newlines, so `to\tken` reaches the
    // server as `token`; strip them before comparing or the conflict
    // check can be bypassed with whitespace.
    const raw = (eq === -1 ? pair : pair.slice(0, eq)).replace(/[\t\n\r]/g, '');
    try {
      return decodeURIComponent(raw.replace(/\+/g, ' '));
    } catch (e) {
      return raw;
    }
  };
  const baseKeys = new Set(baseQuery.split('&').filter(Boolean).map(keyOf));
  const relativeQuery = beforeFragment
    .slice(combinedQueryIndex + 1)
    .split('&')
    // Empty components have no key and never conflict; preserve them
    // (e.g. `foo=1&&bar=2`) instead of collapsing the separators.
    .filter((pair) => !pair || !baseKeys.has(keyOf(pair)))
    .join('&');
  const path = beforeFragment.slice(0, combinedQueryIndex);
  const merged = relativeQuery ? relativeQuery + '&' + baseQuery : baseQuery;

  return path + '?' + merged + fragment;
}
