import { describe, it, afterEach } from 'vitest';
import assert from 'assert';
import http from 'http';
import net from 'net';
import axios from '../../../index.js';
import AxiosError from '../../../lib/core/AxiosError.js';

const listen = (server) =>
  new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server.address().port));
  });
const close = (server) => new Promise((resolve) => server.close(() => resolve()));

// A proxy that answers every CONNECT with `reply` and closes the connection.
async function startConnectReplyProxy(reply) {
  const connects = [];
  const sockets = new Set();
  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => {});
    let buffered = '';
    socket.on('data', (chunk) => {
      buffered += chunk.toString('latin1');
      if (!socket.answered && buffered.includes('\r\n\r\n')) {
        socket.answered = true;
        connects.push(buffered.split('\r\n')[0]);
        socket.end(reply);
      }
    });
  });
  const port = await listen(server);
  return {
    port,
    connects,
    stop() {
      sockets.forEach((s) => s.destroy());
      return close(server);
    },
  };
}

const body = '{"ok":true}';
const withBody = (statusLine, extra = '') =>
  `${statusLine}\r\nContent-Type: application/json\r\nContent-Length: ${body.length}\r\n${extra}Connection: close\r\n\r\n${body}`;

describe('http adapter: proxy CONNECT replies', () => {
  const savedEnv = {};
  afterEach(() => {
    for (const k of Object.keys(savedEnv)) {
      if (savedEnv[k] === undefined) delete process.env[k];
      else process.env[k] = savedEnv[k];
      delete savedEnv[k];
    }
  });

  for (const maxRedirects of [5, 0]) {
    for (const [label, reply, expectedStatus] of [
      ['a 2xx reply', withBody('HTTP/1.1 201 Created'), 201],
      ['a status line after a blank line', '\r\n' + withBody('HTTP/1.1 200 OK'), undefined],
      [
        'a 407 reply',
        'HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic\r\nContent-Length: 0\r\n\r\n',
        407,
      ],
    ]) {
      it(`rejects when the proxy answers CONNECT with ${label} (maxRedirects: ${maxRedirects})`, async () => {
        const proxy = await startConnectReplyProxy(reply);
        try {
          const err = await axios
            .get('https://origin.invalid/resource', {
              proxy: { protocol: 'http', host: '127.0.0.1', port: proxy.port },
              maxRedirects,
              timeout: 4000,
            })
            .then(
              (res) => assert.fail(`unexpected response ${res.status}`),
              (e) => e
            );
          assert.ok(err instanceof AxiosError);
          assert.strictEqual(err.response, undefined);
          assert.strictEqual(err.status, expectedStatus);
          assert.strictEqual(
            err.code,
            expectedStatus === 407 ? AxiosError.ERR_BAD_REQUEST : AxiosError.ERR_BAD_RESPONSE
          );
          assert.deepStrictEqual(proxy.connects, ['CONNECT origin.invalid:443 HTTP/1.1']);
        } finally {
          await proxy.stop();
        }
      });
    }
  }

  it('does not follow a redirect from a reply to CONNECT (HTTPS_PROXY)', async () => {
    const hits = [];
    const target = http.createServer((req, res) => {
      hits.push(req.url);
      res.end('ok');
    });
    let proxy;
    for (const k of ['HTTPS_PROXY', 'https_proxy', 'NO_PROXY', 'no_proxy'])
      savedEnv[k] = process.env[k];
    delete process.env.https_proxy;
    delete process.env.NO_PROXY;
    delete process.env.no_proxy;
    try {
      const targetPort = await listen(target);
      proxy = await startConnectReplyProxy(
        `HTTP/1.1 307 Temporary Redirect\r\nLocation: http://127.0.0.1:${targetPort}/next\r\nContent-Length: 0\r\nConnection: close\r\n\r\n`
      );
      process.env.HTTPS_PROXY = `http://127.0.0.1:${proxy.port}`;
      const err = await axios
        .post('https://origin.invalid/submit', { a: 1 }, { timeout: 4000 })
        .then(
          (res) => assert.fail(`unexpected response ${res.status}`),
          (e) => e
        );
      assert.ok(err instanceof AxiosError);
      assert.strictEqual(err.status, 307);
      assert.strictEqual(err.response, undefined);
      assert.deepStrictEqual(hits, []);
    } finally {
      proxy && (await proxy.stop());
      target.listening && (await close(target));
    }
  });
});
