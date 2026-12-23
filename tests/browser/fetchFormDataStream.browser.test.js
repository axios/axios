import { describe, expect, it } from 'vitest';
import axios from '../../index.js';

// A FormData-like object with the form-data package's stream interface: getHeaders(),
// on() and resume(). It is not a spec-compliant FormData.
class StreamingForm {
  constructor(parts) {
    this.parts = parts;
    this.listeners = {};
  }

  append() {}

  toString() {
    return '[object FormData]';
  }

  getHeaders() {
    return { 'content-type': 'multipart/form-data; boundary=test-boundary' };
  }

  on(event, listener) {
    (this.listeners[event] = this.listeners[event] || []).push(listener);
    return this;
  }

  removeListener(event, listener) {
    this.listeners[event] = (this.listeners[event] || []).filter((fn) => fn !== listener);
    return this;
  }

  emit(event, ...args) {
    (this.listeners[event] || []).slice().forEach((listener) => listener(...args));
  }

  resume() {
    this.parts.forEach((part) => this.emit('data', part));
    this.emit('end');
  }
}

const body = [
  '--test-boundary\r\n',
  'Content-Disposition: form-data; name="foo"\r\n\r\n',
  'bar\r\n',
  '--test-boundary--\r\n',
];

describe('fetch adapter with a form-data stream object', () => {
  it('sends the bytes with the Content-Type from getHeaders()', async () => {
    let sent;

    await axios.post('/upload', new StreamingForm(body), {
      adapter: 'fetch',
      env: {
        async fetch(request) {
          sent = {
            contentType: request.headers.get('content-type'),
            text: await request.text(),
          };
          return new Response('ok');
        },
      },
    });

    expect(sent.contentType).toBe('multipart/form-data; boundary=test-boundary');
    expect(sent.text).toBe(body.join(''));
  });

  it('keeps an explicit Content-Type: false', async () => {
    let contentType;

    await axios.post('/upload', new StreamingForm(body), {
      adapter: 'fetch',
      headers: { 'Content-Type': false },
      env: {
        async fetch(request) {
          contentType = request.headers.get('content-type');
          return new Response('ok');
        },
      },
    });

    expect(contentType).toBe(null);
  });
});
