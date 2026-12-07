import axios from '../../index.js';

// Runs a fetch adapter request inside a web worker and reports the User-Agent
// header of the Request that axios hands to fetch.
self.onmessage = async ({ data }) => {
  try {
    let captured;

    await axios.get('https://api.example.com/data', {
      headers: data.headers,
      adapter: 'fetch',
      env: {
        fetch(input) {
          captured = input;
          return Promise.resolve(new Response('ok'));
        },
      },
    });

    self.postMessage({ userAgent: captured.headers.get('user-agent') });
  } catch (err) {
    self.postMessage({ error: String((err && err.message) || err) });
  }
};
