import { describe, it } from 'vitest';
import assert from 'assert';
import http2 from 'http2';
import net from 'net';
import fs from 'fs';
import { once } from 'events';
import axios from '../../../index.js';

const listen = async (name, onSession) => {
  const server = http2.createServer();
  server.on('session', (session) => {
    session.on('error', () => {});
    onSession && onSession(session);
  });
  server.on('stream', (stream) => {
    stream.on('error', () => {});
    stream.respond({ ':status': 200 });
    stream.end(name);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return server;
};

const stop = (server) => new Promise((resolve) => server.close(resolve));

describe('HTTP/2 session options', () => {
  it('ignores inherited connection options', async () => {
    let target;
    let other;
    let session;
    try {
      target = await listen('target');
      other = await listen('other');
      Object.prototype.createConnection = () => net.connect(other.address().port, '127.0.0.1');
      Object.prototype.path = '/nonexistent.sock';
      Object.prototype.servername = 'other.example';
      const res = await axios.get(`http://127.0.0.1:${target.address().port}/`, {
        httpVersion: 2,
        proxy: false,
      });
      session = res.request.session;
      assert.strictEqual(res.data, 'target');
    } finally {
      delete Object.prototype.createConnection;
      delete Object.prototype.path;
      delete Object.prototype.servername;
      session && session.destroy();
      target && (await stop(target));
      other && (await stop(other));
    }
  });

  it('ignores an inherited lookup', async () => {
    let target;
    let calls = 0;
    let session;
    try {
      target = await listen('target');
      // Node also emits a 'lookup' event; only count resolver calls.
      Object.prototype.lookup = function (hostname, options, callback) {
        if (typeof hostname === 'string') {
          calls++;
          (typeof options === 'function' ? options : callback)(new Error('inherited lookup'));
        }
      };
      const res = await axios.get(`http://localhost:${target.address().port}/`, {
        httpVersion: 2,
        proxy: false,
        family: 4,
      });
      session = res.request.session;
      assert.strictEqual(res.data, 'target');
      assert.strictEqual(calls, 0);
    } finally {
      delete Object.prototype.lookup;
      session && session.destroy();
      target && (await stop(target));
    }
  });

  it('sends the request host as the TLS server name', async () => {
    const server = http2.createSecureServer({
      key: fs.readFileSync(new URL('./key.pem', import.meta.url)),
      cert: fs.readFileSync(new URL('./cert.pem', import.meta.url)),
    });
    server.on('stream', (stream) => {
      stream.on('error', () => {});
      stream.respond({ ':status': 200 });
      stream.end(String(stream.session.socket.servername));
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    let session;
    try {
      const res = await axios.get(`https://localhost:${server.address().port}/`, {
        httpVersion: 2,
        proxy: false,
        family: 4,
        http2Options: { rejectUnauthorized: false },
      });
      session = res.request.session;
      assert.strictEqual(res.data, 'localhost');
    } finally {
      session && session.destroy();
      await stop(server);
    }
  });

  it('turns server push off unless enabled', async () => {
    let remote;
    let target;
    let session;
    try {
      target = await listen('target', (s) => s.once('remoteSettings', (r) => (remote = r)));
      const settings = { initialWindowSize: 70000 };
      const res = await axios.get(`http://127.0.0.1:${target.address().port}/`, {
        httpVersion: 2,
        proxy: false,
        http2Options: { settings },
      });
      session = res.request.session;
      assert.strictEqual(remote.enablePush, false);
      assert.strictEqual(remote.initialWindowSize, 70000);
      assert.deepStrictEqual(settings, { initialWindowSize: 70000 });
    } finally {
      session && session.destroy();
      target && (await stop(target));
    }
  });

  it('keeps server push off when enablePush is undefined', async () => {
    let remote;
    let target;
    let session;
    try {
      target = await listen('target', (s) => s.once('remoteSettings', (r) => (remote = r)));
      const res = await axios.get(`http://127.0.0.1:${target.address().port}/`, {
        httpVersion: 2,
        proxy: false,
        http2Options: { settings: { enablePush: undefined } },
      });
      session = res.request.session;
      assert.strictEqual(remote.enablePush, false);
    } finally {
      session && session.destroy();
      target && (await stop(target));
    }
  });

  it('closes pushed streams and survives a GOAWAY with an error code', async () => {
    let serverSession;
    let pushedClosed;
    const server = http2.createServer();
    server.on('session', (s) => {
      serverSession = s;
      s.on('error', () => {});
    });
    server.on('stream', (stream) => {
      stream.on('error', () => {});
      stream.pushStream({ ':path': '/pushed' }, (err, pushed) => {
        if (pushed) {
          pushed.on('error', () => {});
          pushedClosed = once(pushed, 'close').then(() => pushed.rstCode);
          pushed.respond({ ':status': 200 });
          pushed.write('partial');
        }
        stream.respond({ ':status': 200 });
        stream.end('ok');
      });
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    let session;
    try {
      const res = await axios.get(`http://127.0.0.1:${server.address().port}/`, {
        httpVersion: 2,
        proxy: false,
        http2Options: { settings: { enablePush: true } },
      });
      session = res.request.session;
      assert.strictEqual(res.data, 'ok');
      assert.strictEqual(await pushedClosed, http2.constants.NGHTTP2_CANCEL);
      const goaway = once(session, 'goaway');
      serverSession.goaway(http2.constants.NGHTTP2_INTERNAL_ERROR);
      await goaway;
      // The session is destroyed shortly after; 'close' is not emitted for it.
      while (!session.destroyed) {
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
      assert.strictEqual(session.destroyed, true);
    } finally {
      session && session.destroy();
      serverSession && serverSession.destroy();
      await stop(server);
    }
  });
});
