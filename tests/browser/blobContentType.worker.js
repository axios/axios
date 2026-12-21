import axios from '../../index.js';

// Sends a Blob through the fetch adapter inside a web worker and reports the
// Content-Type header of the Request that axios hands to fetch.
self.onmessage = async ({ data }) => {
  try {
    let captured;

    await axios.post('https://api.example.com/upload', new Blob(['raw'], { type: data.type }), {
      adapter: 'fetch',
      env: {
        fetch(input) {
          captured = input;
          return Promise.resolve(new Response('ok'));
        },
      },
    });

    self.postMessage({ contentType: captured.headers.get('content-type') });
  } catch (err) {
    self.postMessage({ error: String((err && err.message) || err) });
  }
};
