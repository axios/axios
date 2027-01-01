import { aroundAll, describe, it } from 'vitest';
import assert from 'assert';
import { existsSync } from 'fs';
import { startHTTPServer, stopHTTPServer } from '../setup/server.js';
import { handleRequest } from '../../examples/server.js';

describe('examples server', () => {
  let origin;

  aroundAll(async (runSuite) => {
    const server = await startHTTPServer(handleRequest);
    try {
      origin = 'http://127.0.0.1:' + server.address().port;
      await runSuite();
    } finally {
      await stopHTTPServer(server);
    }
  });

  it.each(['/get', '/get/', '/get/index.html'])('serves the example page at %s', async (path) => {
    const response = await fetch(origin + path);
    assert.strictEqual(response.status, 200);
    assert.match(await response.text(), /axios\.get/);
  });

  it.each(['axios.min.js', 'axios.min.js.map'])('serves %s after a build', async (file) => {
    const response = await fetch(origin + '/' + file);
    const built = existsSync(new URL('../../dist/' + file, import.meta.url));
    assert.strictEqual(response.status, built ? 200 : 404);
    await response.arrayBuffer();
  });

  it('keeps the query string available to the cancellation example', async () => {
    const response = await fetch(origin + '/abort-controller/server?delay=5');
    assert.strictEqual(response.status, 200);
    assert.match((await response.json()).message, /after 5ms/);
  });

  it.each(['/missing', '/get/missing', '/all/server'])('returns 404 for %s', async (path) => {
    const response = await fetch(origin + path);
    assert.strictEqual(response.status, 404);
    await response.text();
  });
});
