const http = require('http');
const axios = require('axios');
const { describe, it, afterEach } = require('mocha');
const { expect } = require('chai');

const startServer = (handler) => {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    const sockets = new Set();

    // Keep pooled sockets open long enough to be reused by the client agent.
    server.keepAliveTimeout = 10000;
    server.on('connection', (socket) => {
      sockets.add(socket);
      socket.on('close', () => sockets.delete(socket));
    });
    server.destroySockets = () => sockets.forEach((socket) => socket.destroy());

    server.listen(0, '127.0.0.1', () => {
      resolve(server);
    });
  });
};

const stopServer = (server) => {
  if (!server || !server.listening) {
    return Promise.resolve();
  }

  server.destroySockets();

  return new Promise((resolve, reject) => {
    server.close((error) => {
      if (error) {
        reject(error);
        return;
      }
      resolve();
    });
  });
};

const stallAfterFirstChunk = (req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/plain' });
  res.write('chunk 1');

  const timer = setTimeout(() => {
    if (!res.destroyed) {
      res.end('chunk 2');
    }
  }, 1000);
  res.once('close', () => clearTimeout(timer));
};

describe('response body timeout compat (dist export only)', () => {
  let server;
  let agent;

  afterEach(async () => {
    if (agent) {
      agent.destroy();
      agent = undefined;
    }
    await stopServer(server);
    server = undefined;
  });

  it('rejects with ECONNABORTED when the response body stalls', async () => {
    server = await startServer(stallAfterFirstChunk);
    const { port } = server.address();

    const err = await axios
      .get(`http://127.0.0.1:${port}/stall`, {
        proxy: false,
        timeout: 200,
        timeoutErrorMessage: 'custom timeout',
      })
      .catch((e) => e);

    expect(axios.isAxiosError(err)).to.equal(true);
    expect(err.code).to.equal('ECONNABORTED');
    expect(err.message).to.equal('custom timeout');
  });

  it('errors a streamed response with ECONNABORTED when the body stalls', async () => {
    server = await startServer(stallAfterFirstChunk);
    const { port } = server.address();

    const response = await axios.get(`http://127.0.0.1:${port}/stall`, {
      proxy: false,
      responseType: 'stream',
      timeout: 200,
      timeoutErrorMessage: 'custom timeout',
    });

    const err = await new Promise((resolve) => {
      response.data.on('error', resolve);
      response.data.on('end', () => resolve(new Error('stream ended without a timeout')));
      response.data.resume();
    });

    expect(axios.isAxiosError(err)).to.equal(true);
    expect(err.code).to.equal('ECONNABORTED');
    expect(err.message).to.equal('custom timeout');
  });

  it('does not leave response timeout listeners on a reused keep-alive socket', async () => {
    // On Node.js 12, a keep-alive response does not emit 'close' before its
    // socket is reused, so a listener removed only on 'close' would pile up
    // on the pooled socket.
    server = await startServer((req, res) => {
      res.end('ok');
    });
    const { port } = server.address();
    agent = new http.Agent({ keepAlive: true, maxSockets: 1 });

    const sockets = [];
    const createConnection = agent.createConnection;
    agent.createConnection = function () {
      const socket = createConnection.apply(agent, arguments);
      sockets.push(socket);
      return socket;
    };

    const warnings = [];
    const onWarning = (warning) => warnings.push(warning);
    const settle = () => new Promise((resolve) => setTimeout(resolve, 10));
    const request = () =>
      axios.get(`http://127.0.0.1:${port}/keep-alive`, {
        proxy: false,
        httpAgent: agent,
        timeout: 1000,
      });

    process.on('warning', onWarning);

    try {
      expect((await request()).data).to.equal('ok');
      await settle();

      expect(sockets).to.have.length(1);
      const baseline = sockets[0].listenerCount('timeout');

      for (let i = 0; i < 12; i++) {
        expect((await request()).data).to.equal('ok');
      }
      await settle();

      expect(sockets, 'the keep-alive socket should be reused').to.have.length(1);
      expect(sockets[0].listenerCount('timeout')).to.equal(baseline);
      expect(
        warnings.filter((warning) => warning.name === 'MaxListenersExceededWarning')
      ).to.deep.equal([]);
    } finally {
      process.removeListener('warning', onWarning);
    }
  });
});
