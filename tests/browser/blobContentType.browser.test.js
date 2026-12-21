import { describe, expect, it } from 'vitest';
import axios from '../../index.js';

const URL_UNDER_TEST = 'https://api.example.com/upload';

const captureFetchRequest = async (body, config = {}) => {
  let captured;

  await axios.post(URL_UNDER_TEST, body, {
    ...config,
    adapter: 'fetch',
    env: {
      fetch(input) {
        captured = input;
        return Promise.resolve(new Response('ok'));
      },
    },
  });

  return captured;
};

const captureWorkerContentType = async (type) => {
  const worker = new Worker(new URL('./blobContentType.worker.js', import.meta.url), {
    type: 'module',
  });

  try {
    const result = await new Promise((resolve, reject) => {
      worker.onmessage = ({ data }) => resolve(data);
      worker.onerror = (event) => reject(new Error(event.message || 'worker error'));
      worker.postMessage({ type });
    });

    if (result.error) {
      throw new Error(result.error);
    }

    return result.contentType;
  } finally {
    worker.terminate();
  }
};

// A Content-Type that is not CORS-safelisted, such as application/octet-stream,
// makes a cross-origin POST need a preflight. The browser sends no Content-Type
// for a Blob without a type, so axios must not add one.
describe('fetch adapter Blob Content-Type in browsers', () => {
  it('does not set a Content-Type for a Blob without a type', async () => {
    const request = await captureFetchRequest(new Blob(['raw']));

    expect(request.headers.get('content-type')).toBe(null);
    expect(await request.text()).toBe('raw');
  });

  it("sends a Blob's own type as Content-Type", async () => {
    const request = await captureFetchRequest(new Blob(['raw'], { type: 'image/png' }));

    expect(request.headers.get('content-type')).toBe('image/png');
  });

  it('keeps an explicit Content-Type for a Blob without a type', async () => {
    const request = await captureFetchRequest(new Blob(['raw']), {
      headers: { 'Content-Type': 'application/octet-stream' },
    });

    expect(request.headers.get('content-type')).toBe('application/octet-stream');
  });

  describe('in a web worker', () => {
    it('does not set a Content-Type for a Blob without a type', async () => {
      expect(await captureWorkerContentType('')).toBe(null);
    });

    it("sends a Blob's own type as Content-Type", async () => {
      expect(await captureWorkerContentType('image/png')).toBe('image/png');
    });
  });
});
