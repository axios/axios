'use strict';

import utils from '../utils.js';

/**
 * Whether `source` has a `toJSON` property of its own or on its prototype chain,
 * not counting `Object.prototype` and `Array.prototype`: a hook on those shared
 * built-in prototypes comes from prototype pollution, not from the value's own
 * class. The walk stops at a prototype it has already visited, so a Proxy whose
 * getPrototypeOf trap returns a cycle cannot loop forever.
 *
 * @param {Object} source The object to check
 *
 * @returns {boolean} True if a `toJSON` property was found
 */
export default function hasOwnOrPrototypeToJSON(source) {
  if (utils.hasOwnProp(source, 'toJSON')) {
    return true;
  }

  const seen = new Set([source]);
  let prototype = Object.getPrototypeOf(source);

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
