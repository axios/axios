import { describe, it } from 'vitest';
import assert from 'assert';
import { startHTTPServer, stopHTTPServer, setTimeoutAsync } from '../../setup/server.js';
import axios from '../../../index.js';

const fetchAxios = axios.create({ adapter: 'fetch' });

const startRedirectServer = () => {
  const requests = [];
  const serverPromise = startHTTPServer((req, res) => {
    let size = 0;

    req.on('data', (chunk) => {
      size += chunk.length;
    });

    req.on('end', () => {
      requests.push({
        url: req.url,
        method: req.method,
        contentLength: req.headers['content-length'],
        transferEncoding: req.headers['transfer-encoding'],
        size,
      });

      if (req.url === '/moved') {
        res.writeHead(307, { Location: '/upload' });
        return res.end();
      }

      res.end('uploaded');
    });
  });

  return { requests, serverPromise };
};

describe('fetch adapter upload progress across redirects', () => {
  it('keeps Content-Length and monotonic onUploadProgress for a multi-chunk body', async () => {
    const { requests, serverPromise } = startRedirectServer();
    const server = await serverPromise;
    const body = 'a'.repeat(256 * 1024);
    const assertMonotonic = (list) => {
      for (let i = 1; i < list.length; i++) {
        assert.ok(
          list[i].loaded >= list[i - 1].loaded,
          `upload progress moved backward: ${list[i - 1].loaded} -> ${list[i].loaded}`
        );
      }
    };

    try {
      const origin = `http://127.0.0.1:${server.address().port}`;
      const events = [];
      const onUploadProgress = ({ loaded, total }) => events.push({ loaded, total });

      const direct = await fetchAxios.post(`${origin}/upload`, body, { onUploadProgress });

      assert.strictEqual(direct.data, 'uploaded');
      assert.deepStrictEqual(requests, [
        {
          url: '/upload',
          method: 'POST',
          contentLength: String(body.length),
          transferEncoding: undefined,
          size: body.length,
        },
      ]);
      assertMonotonic(events);
      assert.ok(
        events.some(({ loaded }) => loaded > 0 && loaded < body.length),
        'expected intermediate upload progress events for a multi-chunk body'
      );
      assert.deepStrictEqual(events[events.length - 1], {
        loaded: body.length,
        total: body.length,
      });

      requests.length = 0;
      events.length = 0;

      const redirected = await fetchAxios.post(`${origin}/moved`, body, { onUploadProgress });

      await setTimeoutAsync(50);

      assert.strictEqual(redirected.data, 'uploaded');
      assert.deepStrictEqual(requests, [
        {
          url: '/moved',
          method: 'POST',
          contentLength: String(body.length),
          transferEncoding: undefined,
          size: body.length,
        },
        {
          url: '/upload',
          method: 'POST',
          contentLength: String(body.length),
          transferEncoding: undefined,
          size: body.length,
        },
      ]);
      assert.ok(events.length > 0);
      assertMonotonic(events);
      assert.ok(
        events.some(({ loaded }) => loaded > 0 && loaded < body.length),
        'expected intermediate upload progress events for the redirected multi-chunk body'
      );
      assert.strictEqual(events[events.length - 1].loaded, body.length);
    } finally {
      await stopHTTPServer(server);
    }
  });

  it('keeps Content-Length and follows a 307 redirect for File bodies with onUploadProgress', async () => {
    const { requests, serverPromise } = startRedirectServer();
    const server = await serverPromise;

    try {
      const origin = `http://127.0.0.1:${server.address().port}`;
      const body = new File([Buffer.alloc(128 * 1024, 'a')], 'upload.bin', {
        type: 'application/octet-stream',
      });
      const events = [];

      const redirected = await fetchAxios.post(`${origin}/moved`, body, {
        onUploadProgress: ({ loaded, total }) => events.push({ loaded, total }),
      });

      await setTimeoutAsync(50);

      assert.strictEqual(redirected.data, 'uploaded');
      assert.deepStrictEqual(requests, [
        {
          url: '/moved',
          method: 'POST',
          contentLength: String(body.size),
          transferEncoding: undefined,
          size: body.size,
        },
        {
          url: '/upload',
          method: 'POST',
          contentLength: String(body.size),
          transferEncoding: undefined,
          size: body.size,
        },
      ]);
      assert.ok(events.length > 0);
      assert.ok(events.every(({ total }) => total === body.size));
      for (let i = 1; i < events.length; i++) {
        assert.ok(
          events[i].loaded >= events[i - 1].loaded,
          `upload progress moved backward: ${events[i - 1].loaded} -> ${events[i].loaded}`
        );
      }
      assert.strictEqual(events[events.length - 1].loaded, body.size);
    } finally {
      await stopHTTPServer(server);
    }
  });
});
