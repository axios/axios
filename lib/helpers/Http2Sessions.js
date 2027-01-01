'use strict';

// Node-only: relies on the built-in `http2` module. Browser/react-native
// builds replace `lib/adapters/http.js` (the sole importer) with `lib/helpers/null.js`
// via the `browser` package.json field, so this module is never reached in
// those environments. Do not import it from any browser-reachable code path.

import http2 from 'http2';
import util from 'util';
import utils from '../utils.js';

const { NGHTTP2_CANCEL } = http2.constants;

// Connection options Node reads when it opens a session. Each gets an own value,
// so only what axios or the caller set applies.
const CONNECT_OPTIONS = ['createConnection', 'lookup', 'path', 'servername', 'socket'];

const noop = () => {};

class Http2Sessions {
  constructor() {
    this.sessions = Object.create(null);
  }

  getSession(authority, options) {
    options = Object.assign(
      Object.create(null),
      {
        sessionTimeout: 1000,
      },
      options
    );

    for (const key of CONNECT_OPTIONS) {
      if (!utils.hasOwnProp(options, key)) {
        options[key] = undefined;
      }
    }

    const { settings } = options;

    if (settings == null || typeof settings === 'object') {
      options.settings = Object.assign(Object.create(null), settings);

      // An explicit `undefined` counts as unset; Node would leave push enabled.
      if (options.settings.enablePush === undefined) {
        options.settings.enablePush = false;
      }
    }

    let authoritySessions = this.sessions[authority];

    if (authoritySessions) {
      let len = authoritySessions.length;

      for (let i = 0; i < len; i++) {
        const [sessionHandle, sessionOptions] = authoritySessions[i];
        if (
          !sessionHandle.destroyed &&
          !sessionHandle.closed &&
          util.isDeepStrictEqual(sessionOptions, options)
        ) {
          return sessionHandle;
        }
      }
    }

    const session = http2.connect(authority, options);

    let removed;
    let timer;

    const removeSession = () => {
      if (removed) {
        return;
      }

      removed = true;

      if (timer) {
        clearTimeout(timer);
        timer = null;
      }

      let entries = authoritySessions,
        len = entries.length,
        i = len;

      while (i--) {
        if (entries[i][0] === session) {
          if (len === 1) {
            delete this.sessions[authority];
          } else {
            entries.splice(i, 1);
          }
          if (!session.closed) {
            session.close();
          }
          return;
        }
      }
    };

    const originalRequestFn = session.request;

    const { sessionTimeout } = options;

    if (sessionTimeout != null) {
      let streamsCount = 0;

      const scheduleIdleTimeout = () => {
        if (!streamsCount && !removed && !timer) {
          timer = setTimeout(removeSession, sessionTimeout);
        }
      };

      session.request = function () {
        let stream;
        try {
          stream = originalRequestFn.apply(this, arguments);
        } catch (err) {
          // No stream will emit 'close' for this request.
          scheduleIdleTimeout();
          throw err;
        }

        streamsCount++;

        if (timer) {
          clearTimeout(timer);
          timer = null;
        }

        stream.once('close', () => {
          streamsCount--;
          scheduleIdleTimeout();
        });

        return stream;
      };
    }

    // Push is off unless the caller turns it on. Pushed streams that still arrive
    // get an error listener, and are cancelled unless someone else listens.
    session.on('stream', (stream) => {
      stream.on('error', noop);
      if (session.listenerCount('stream') === 1) {
        stream.close(NGHTTP2_CANCEL);
      }
    });

    session.once('close', removeSession);
    session.once('error', removeSession);
    session.once('goaway', removeSession);

    let entry = [session, options];

    authoritySessions
      ? authoritySessions.push(entry)
      : (authoritySessions = this.sessions[authority] = [entry]);

    return session;
  }
}

export default Http2Sessions;
