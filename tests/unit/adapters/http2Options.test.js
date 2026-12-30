import { describe, it } from 'vitest';
import assert from 'assert';
import http2 from 'http2';
import net from 'net';
import fs from 'fs';
import os from 'os';
import path from 'path';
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

describe('HTTP/2 over socketPath', () => {
  const makeSocketPath = () => {
    const name = `axios-h2-${process.pid}-${Math.random().toString(36).slice(2)}`;
    return process.platform === 'win32'
      ? `\\\\.\\pipe\\${name}`
      : path.join(os.tmpdir(), `${name}.sock`);
  };

  // Runs a test against a server that answers with the request it received.
  const withServer = async (tlsOptions, run) => {
    const socketPath = makeSocketPath();
    const server = tlsOptions ? http2.createSecureServer(tlsOptions) : http2.createServer();
    const sessions = [];
    server.on('session', (session) => {
      sessions.push(session);
      session.on('error', () => {});
    });
    server.on('stream', (stream, headers) => {
      stream.on('error', () => {});
      stream.respond({ ':status': 200, 'content-type': 'application/json' });
      stream.end(
        JSON.stringify({
          scheme: headers[':scheme'],
          authority: headers[':authority'],
          path: headers[':path'],
          servername: stream.session.socket.servername,
          socketPath,
        })
      );
    });
    server.listen(socketPath);
    await once(server, 'listening');
    try {
      return await run(socketPath, sessions);
    } finally {
      sessions.forEach((session) => session.destroy());
      await stop(server);
    }
  };

  const request = (url, config) => axios.get(url, { httpVersion: 2, ...config });

  it('connects to the socket and keeps the host of the URL as the authority', async () => {
    await withServer(null, async (socketPath) => {
      const { data } = await request('http://api.example:8080/items?id=1', { socketPath });
      assert.strictEqual(data.scheme, 'http');
      assert.strictEqual(data.authority, 'api.example:8080');
      assert.strictEqual(data.path, '/items?id=1');
    });
  });

  it('accepts a path-only url', async () => {
    await withServer(null, async (socketPath) => {
      const { data } = await request('/items', { socketPath });
      assert.strictEqual(data.authority, 'localhost:80');
      assert.strictEqual(data.path, '/items');
    });
  });

  it('accepts an IPv6 host', async () => {
    await withServer(null, async (socketPath) => {
      const { data } = await request('http://[::1]:8080/items', { socketPath });
      assert.strictEqual(data.path, '/items');
    });
  });

  it('uses TLS over the socket for https URLs', async () => {
    const key = fs.readFileSync(new URL('./key.pem', import.meta.url));
    const cert = fs.readFileSync(new URL('./cert.pem', import.meta.url));
    await withServer({ key, cert }, async (socketPath) => {
      const { data } = await request('https://api.example/items', {
        socketPath,
        http2Options: { rejectUnauthorized: false },
      });
      assert.strictEqual(data.scheme, 'https');
      assert.strictEqual(data.servername, 'api.example');
    });
  });

  it('reuses a session only for the same socket', async () => {
    await withServer(null, async (first, firstSessions) => {
      await withServer(null, async (second, secondSessions) => {
        const url = 'http://api.example/';
        assert.strictEqual((await request(url, { socketPath: first })).data.socketPath, first);
        assert.strictEqual((await request(url, { socketPath: second })).data.socketPath, second);
        assert.strictEqual((await request(url, { socketPath: first })).data.socketPath, first);
        assert.strictEqual(firstSessions.length, 1);
        assert.strictEqual(secondSessions.length, 1);
      });
    });
  });

  it('uses the socket instead of a configured proxy', async () => {
    await withServer(null, async (socketPath) => {
      const { data } = await request('http://api.example/', {
        socketPath,
        proxy: { host: '127.0.0.1', port: 1 },
      });
      assert.strictEqual(data.socketPath, socketPath);
    });
  });

  it('connects only to sockets permitted by allowedSocketPaths', async () => {
    await withServer(null, async (socketPath, sessions) => {
      const url = 'http://api.example/';
      await assert.rejects(
        request(url, { socketPath, allowedSocketPaths: makeSocketPath() }),
        (error) => error.code === 'ERR_BAD_OPTION_VALUE'
      );
      assert.strictEqual(sessions.length, 0);

      const { data } = await request(url, { socketPath, allowedSocketPaths: [socketPath] });
      assert.strictEqual(data.socketPath, socketPath);
    });
  });
});
