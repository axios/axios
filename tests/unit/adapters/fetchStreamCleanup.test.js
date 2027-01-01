import { describe, it, expect, vi } from 'vitest';
import { getEventListeners } from 'node:events';
import axios from '../../../index.js';
import { startHTTPServer, stopHTTPServer } from '../../setup/server.js';

describe('fetch adapter stream cleanup', () => {
  for (const RequestClass of [Request, null]) {
    it(`cancels an oversized upload with ${RequestClass ? 'native' : 'no'} Request`, async () => {
      const cancel = vi.fn();
      const source = new ReadableStream({
        start(controller) {
          controller.enqueue(new Uint8Array(16));
        },
        cancel,
      });

      await expect(
        axios.post('http://localhost/upload', source, {
          adapter: 'fetch',
          maxBodyLength: 8,
          env: {
            Request: RequestClass,
            async fetch(input, init) {
              const body = RequestClass ? input.body : init.body;
              await new Response(body).arrayBuffer();
              return new Response('ok');
            },
          },
        })
      ).rejects.toMatchObject({ code: 'ERR_BAD_REQUEST' });
      await vi.waitFor(() => expect(cancel).toHaveBeenCalledTimes(1));
    });
  }

  for (const responseType of ['text', 'stream']) {
    it(`cancels an oversized ${responseType} download`, async () => {
      const cancel = vi.fn();
      const source = new ReadableStream({
        start(controller) {
          controller.enqueue(new Uint8Array(16));
        },
        cancel,
      });
      const request = axios.get('http://localhost/download', {
        adapter: 'fetch',
        maxContentLength: 8,
        responseType,
        env: { fetch: async () => new Response(source) },
      });
      const consume = async () => {
        const response = await request;
        if (responseType === 'stream') {
          await new Response(response.data).arrayBuffer();
        }
      };
      await expect(consume()).rejects.toMatchObject({ code: 'ERR_BAD_RESPONSE' });
      await vi.waitFor(() => expect(cancel).toHaveBeenCalledTimes(1));
    });
  }

  const trackedResponseOptions = [
    ['timeout', () => ({ timeout: 60000 })],
    ['signal', () => ({ signal: new AbortController().signal })],
    ['cancelToken', () => ({ cancelToken: axios.CancelToken.source().token })],
    ['onDownloadProgress', () => ({ onDownloadProgress() {} })],
    ['maxContentLength', () => ({ maxContentLength: 1024 })],
  ];

  for (const [option, getOptions] of trackedResponseOptions) {
    it(`closes the connection when an idle stream response is canceled (${option})`, async () => {
      const onClose = vi.fn();
      const server = await startHTTPServer(
        (req, res) => {
          res.on('close', onClose);
          res.write('data: 1\n\n');
        },
        { port: 0 }
      );

      try {
        const { data } = await axios.get(`http://localhost:${server.address().port}/events`, {
          adapter: 'fetch',
          responseType: 'stream',
          ...getOptions(),
        });
        const reader = data.getReader();

        await reader.read();
        // Let axios start reading the next chunk, which the server never sends.
        await new Promise((resolve) => setImmediate(resolve));
        const canceled = reader.cancel();

        await vi.waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
        await canceled;
      } finally {
        await stopHTTPServer(server);
      }
    });
  }

  const bodilessResponses = [
    ['a 204 response', 'get', 204],
    ['a HEAD request', 'head', 200],
  ];

  for (const [label, method, status] of bodilessResponses) {
    it(`removes the abort listener of a stream response without a body (${label})`, async () => {
      const controller = new AbortController();
      const response = await axios.request({
        url: 'http://localhost/no-content',
        method,
        adapter: 'fetch',
        responseType: 'stream',
        signal: controller.signal,
        env: { fetch: async () => new Response(null, { status }) },
      });

      expect(response.data).toBeNull();
      await vi.waitFor(() => expect(getEventListeners(controller.signal, 'abort')).toHaveLength(0));
    });
  }

  it("removes the abort listener of a 'response' type response without a body", async () => {
    const controller = new AbortController();
    const response = await axios.get('http://localhost/no-content', {
      adapter: 'fetch',
      responseType: 'response',
      signal: controller.signal,
      env: { fetch: async () => new Response(null, { status: 204 }) },
    });

    expect(response.status).toBe(204);
    await vi.waitFor(() => expect(getEventListeners(controller.signal, 'abort')).toHaveLength(0));
  });

  it('keeps the timeout armed while a text body is read', async () => {
    let closeTimer;

    await expect(
      axios.get('http://localhost/slow', {
        adapter: 'fetch',
        timeout: 50,
        env: {
          async fetch({ signal }) {
            return new Response(
              new ReadableStream({
                start(streamController) {
                  streamController.enqueue(new Uint8Array(1));
                  // Ends the body if the timeout was released too early, so the test fails fast.
                  closeTimer = setTimeout(() => streamController.close(), 500);
                  signal.addEventListener('abort', () => {
                    clearTimeout(closeTimer);
                    streamController.error(signal.reason);
                  });
                },
              })
            );
          },
        },
      })
    ).rejects.toMatchObject({ code: 'ETIMEDOUT' });
  });

  it('unsubscribes from the cancel token of a stream response without a body', async () => {
    const { token } = axios.CancelToken.source();
    const subscribe = vi.spyOn(token, 'subscribe');
    const unsubscribe = vi.spyOn(token, 'unsubscribe');

    const response = await axios.get('http://localhost/no-content', {
      adapter: 'fetch',
      responseType: 'stream',
      cancelToken: token,
      env: { fetch: async () => new Response(null, { status: 204 }) },
    });

    expect(response.data).toBeNull();
    expect(subscribe).toHaveBeenCalledTimes(1);
    const [listener] = subscribe.mock.calls[0];
    await vi.waitFor(() => expect(unsubscribe).toHaveBeenCalledWith(listener));
  });

  it('keeps the abort listener of a stream response with a body until the request is aborted', async () => {
    const controller = new AbortController();
    await axios.get('http://localhost/download', {
      adapter: 'fetch',
      responseType: 'stream',
      signal: controller.signal,
      env: {
        fetch: async () =>
          new Response(
            new ReadableStream({
              start(streamController) {
                streamController.enqueue(new Uint8Array(4));
              },
            })
          ),
      },
    });

    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(getEventListeners(controller.signal, 'abort')).toHaveLength(1);

    controller.abort();
    await vi.waitFor(() => expect(getEventListeners(controller.signal, 'abort')).toHaveLength(0));
  });

  it('clears the timeout of a stream response without a body', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      let fetchSignal;
      const response = await axios.get('http://localhost/no-content', {
        adapter: 'fetch',
        responseType: 'stream',
        timeout: 1000,
        env: {
          async fetch(input) {
            fetchSignal = input.signal;
            return new Response(null, { status: 204 });
          },
        },
      });

      expect(response.data).toBeNull();
      await vi.advanceTimersByTimeAsync(1000);
      expect(fetchSignal.aborted).toBe(false);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});
