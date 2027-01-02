import { afterEach, beforeEach, describe, it } from 'vitest';
import assert from 'assert';
import fs from 'fs';
import https from 'https';
import net from 'net';
import path from 'path';
import url from 'url';
import { fileURLToPath } from 'url';
import axios from '../../../index.js';
import { getProxyForUrl } from '../../../lib/helpers/proxyFromEnv.js';
import shouldBypassProxy from '../../../lib/helpers/shouldBypassProxy.js';
import { startHTTPServer, stopHTTPServer } from '../../setup/server.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const ENV_KEYS = [
  'http_proxy',
  'HTTP_PROXY',
  'https_proxy',
  'HTTPS_PROXY',
  'all_proxy',
  'ALL_PROXY',
  'no_proxy',
  'NO_PROXY',
];

describe('helpers::proxyFromEnv', () => {
  let savedEnv;

  const clearInherited = () => {
    ENV_KEYS.forEach((key) => {
      delete Object.prototype[key];
    });
  };

  beforeEach(() => {
    savedEnv = {};
    ENV_KEYS.forEach((key) => {
      if (Object.prototype.hasOwnProperty.call(process.env, key)) {
        savedEnv[key] = process.env[key];
      }
      delete process.env[key];
    });
    clearInherited();
  });

  afterEach(() => {
    clearInherited();
    ENV_KEYS.forEach((key) => {
      delete process.env[key];
      if (Object.prototype.hasOwnProperty.call(savedEnv, key)) {
        process.env[key] = savedEnv[key];
      }
    });
  });

  describe('getProxyForUrl', () => {
    it('should return an empty string when no proxy variable is set', () => {
      assert.strictEqual(getProxyForUrl('http://example.com/'), '');
    });

    it('should use the proxy variable for the request scheme', () => {
      process.env.HTTP_PROXY = 'http://proxy.local:8080';
      process.env.HTTPS_PROXY = 'http://secure-proxy.local:8443';

      assert.strictEqual(getProxyForUrl('http://example.com/'), 'http://proxy.local:8080');
      assert.strictEqual(getProxyForUrl('https://example.com/'), 'http://secure-proxy.local:8443');
    });

    it('should prefer the lower-case variable over the upper-case one', () => {
      process.env.http_proxy = 'http://lower.local:1';
      process.env.HTTP_PROXY = 'http://upper.local:2';

      assert.strictEqual(getProxyForUrl('http://example.com/'), 'http://lower.local:1');
    });

    it('should fall back to all_proxy when no scheme variable is set', () => {
      process.env.all_proxy = 'http://all.local:1';
      assert.strictEqual(getProxyForUrl('http://example.com/'), 'http://all.local:1');

      process.env.http_proxy = 'http://scheme.local:2';
      assert.strictEqual(getProxyForUrl('http://example.com/'), 'http://scheme.local:2');
    });

    it('should not read npm_config proxy variables', () => {
      const saved = process.env.npm_config_proxy;

      try {
        process.env.npm_config_proxy = 'http://npm.local:1';

        assert.strictEqual(getProxyForUrl('http://example.com/'), '');
      } finally {
        if (saved === undefined) {
          delete process.env.npm_config_proxy;
        } else {
          process.env.npm_config_proxy = saved;
        }
      }
    });

    it('should default a proxy without a scheme to the request scheme', () => {
      process.env.HTTPS_PROXY = 'proxy.local:8443';

      assert.strictEqual(getProxyForUrl('https://example.com/'), 'https://proxy.local:8443');
    });

    it('should return an empty string for URLs without a host or scheme', () => {
      process.env.HTTP_PROXY = 'http://proxy.local:8080';

      assert.strictEqual(getProxyForUrl('/relative/path'), '');
      assert.strictEqual(getProxyForUrl(''), '');
    });

    it('should not proxy hosts matched by no_proxy', () => {
      process.env.HTTP_PROXY = 'http://proxy.local:8080';
      process.env.NO_PROXY = 'internal.local,.corp.local,*.svc,example.com:8080';

      assert.strictEqual(getProxyForUrl('http://internal.local/'), '');
      assert.strictEqual(getProxyForUrl('http://a.corp.local/'), '');
      assert.strictEqual(getProxyForUrl('http://api.svc/'), '');
      assert.strictEqual(getProxyForUrl('http://example.com:8080/'), '');
      assert.strictEqual(getProxyForUrl('http://example.com/'), 'http://proxy.local:8080');
      assert.strictEqual(getProxyForUrl('http://other.local/'), 'http://proxy.local:8080');
    });

    it('should match a no_proxy port against the default port of the scheme', () => {
      process.env.HTTPS_PROXY = 'http://proxy.local:8080';
      process.env.HTTP_PROXY = 'http://proxy.local:8080';
      process.env.NO_PROXY = 'example.com:443';

      assert.strictEqual(getProxyForUrl('https://example.com/'), '');
      assert.strictEqual(getProxyForUrl('https://example.com:443/'), '');
      assert.strictEqual(getProxyForUrl('https://example.com:8443/'), 'http://proxy.local:8080');
      assert.strictEqual(getProxyForUrl('http://example.com/'), 'http://proxy.local:8080');
    });

    it('should not proxy anything when no_proxy is a wildcard', () => {
      process.env.HTTP_PROXY = 'http://proxy.local:8080';
      process.env.no_proxy = '*';

      assert.strictEqual(getProxyForUrl('http://example.com/'), '');
    });

    it('should accept URL instances and objects parsed by url.parse', () => {
      process.env.HTTP_PROXY = 'http://proxy.local:8080';
      process.env.NO_PROXY = 'internal.local';

      assert.strictEqual(getProxyForUrl(new URL('http://example.com/')), 'http://proxy.local:8080');
      assert.strictEqual(
        getProxyForUrl(url.parse('http://example.com/')),
        'http://proxy.local:8080'
      );
      assert.strictEqual(getProxyForUrl(url.parse('http://internal.local/')), '');
    });

    it('should match no_proxy entries case-insensitively', () => {
      process.env.HTTP_PROXY = 'http://proxy.local:8080';
      process.env.NO_PROXY = 'EXAMPLE.COM,.Corp.Local';

      assert.strictEqual(getProxyForUrl('http://example.com/'), '');
      assert.strictEqual(getProxyForUrl('http://a.corp.local/'), '');
      assert.strictEqual(getProxyForUrl('http://other.local/'), 'http://proxy.local:8080');
    });

    it('should keep the brackets around IPv6 hosts when matching no_proxy', () => {
      process.env.HTTP_PROXY = 'http://proxy.local:8080';
      process.env.NO_PROXY = '[::1]';

      assert.strictEqual(getProxyForUrl('http://[::1]:8080/'), '');
      assert.strictEqual(getProxyForUrl('http://[::2]:8080/'), 'http://proxy.local:8080');
    });

    it('should match unbracketed IPv6 literals in no_proxy without misparsing a port', () => {
      process.env.HTTP_PROXY = 'http://proxy.local:8080';
      process.env.NO_PROXY = '::1,2001:db8::80,2001:DB8::a';

      assert.strictEqual(getProxyForUrl('http://[::1]/'), '');
      assert.strictEqual(getProxyForUrl('http://[::1]:8080/'), '');
      assert.strictEqual(getProxyForUrl('http://[2001:db8::80]/'), '');
      assert.strictEqual(getProxyForUrl('http://[2001:db8::80]:8080/'), '');
      assert.strictEqual(getProxyForUrl('http://[2001:db8::a]/'), '');
      assert.strictEqual(getProxyForUrl('http://[::2]/'), 'http://proxy.local:8080');
      assert.strictEqual(getProxyForUrl('http://example.com:1/'), 'http://proxy.local:8080');
    });

    it('should respect explicit ports and fail closed on malformed bracketed IPv6 no_proxy entries', () => {
      process.env.HTTP_PROXY = 'http://proxy.local:8080';
      process.env.NO_PROXY = '[::1]:8080,[::2]:badport,[::3';

      assert.strictEqual(getProxyForUrl('http://[::1]:8080/'), '');
      assert.strictEqual(getProxyForUrl('http://[::1]:9090/'), 'http://proxy.local:8080');
      assert.strictEqual(getProxyForUrl('http://[::2]:8080/'), 'http://proxy.local:8080');
      assert.strictEqual(getProxyForUrl('http://[::3]:8080/'), 'http://proxy.local:8080');
    });

    it('should ignore proxy variables inherited from Object.prototype', () => {
      Object.prototype.http_proxy = 'http://inherited.local:1';
      Object.prototype.HTTPS_PROXY = 'http://inherited.local:2';
      Object.prototype.all_proxy = 'http://inherited.local:3';

      assert.strictEqual(getProxyForUrl('http://example.com/'), '');
      assert.strictEqual(getProxyForUrl('https://example.com/'), '');
    });

    it('should not let an inherited lower-case variable override the real one', () => {
      process.env.HTTP_PROXY = 'http://proxy.local:8080';
      Object.prototype.http_proxy = 'http://inherited.local:1';

      assert.strictEqual(getProxyForUrl('http://example.com/'), 'http://proxy.local:8080');
    });

    it('should ignore an inherited no_proxy value', () => {
      process.env.HTTP_PROXY = 'http://proxy.local:8080';
      Object.prototype.no_proxy = '*';

      assert.strictEqual(getProxyForUrl('http://example.com/'), 'http://proxy.local:8080');
    });

    it('should read a replaced process.env that inherits its values', () => {
      const originalEnv = process.env;

      try {
        process.env = Object.create({ HTTP_PROXY: 'http://proxy.local:8080' });

        assert.strictEqual(getProxyForUrl('http://example.com/'), 'http://proxy.local:8080');

        Object.prototype.http_proxy = 'http://inherited.local:1';
        Object.prototype.NO_PROXY = '*';

        assert.strictEqual(getProxyForUrl('http://example.com/'), 'http://proxy.local:8080');
      } finally {
        process.env = originalEnv;
      }
    });
  });

  describe('shouldBypassProxy', () => {
    it('should ignore an inherited no_proxy value', () => {
      Object.prototype.no_proxy = '*';
      Object.prototype.NO_PROXY = 'example.com';

      assert.strictEqual(shouldBypassProxy('http://example.com/'), false);
    });

    it('should still honour a real no_proxy value', () => {
      process.env.NO_PROXY = 'example.com';

      assert.strictEqual(shouldBypassProxy('http://example.com/'), true);
    });
  });

  describe('http adapter', () => {
    const tlsOptions = {
      key: fs.readFileSync(path.join(__dirname, '..', 'adapters', 'key.pem')),
      cert: fs.readFileSync(path.join(__dirname, '..', 'adapters', 'cert.pem')),
    };
    let target;
    let secureTarget;
    let proxy;
    let proxyRequests;
    let proxyTunnels;
    let tunnelSockets;
    let redirectTo;

    // The HTTPS target is the only server the shared helper cannot create.
    const listenSecure = (server) =>
      new Promise((resolve) => {
        server.listen(0, '127.0.0.1', () => resolve(server.address().port));
      });

    const closeSecure = (server) =>
      new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      });

    beforeEach(async () => {
      proxyRequests = [];
      proxyTunnels = [];
      tunnelSockets = [];
      redirectTo = null;
      secureTarget = https.createServer(tlsOptions, (req, res) => {
        res.setHeader('Connection', 'close');
        res.end('secure target');
      });
      const startTarget = startHTTPServer((req, res) => {
        res.setHeader('Connection', 'close');
        res.end('target');
      });
      const startProxy = startHTTPServer((req, res) => {
        proxyRequests.push(req.url);
        res.setHeader('Connection', 'close');

        if (redirectTo && /\/redirect$/.test(req.url)) {
          res.writeHead(302, { Location: redirectTo });
          res.end();
          return;
        }

        res.end('proxy');
      });

      [target, proxy] = await Promise.all([startTarget, startProxy, listenSecure(secureTarget)]);

      proxy.on('connect', (req, clientSocket, head) => {
        proxyTunnels.push(req.url);

        // Every test target listens on 127.0.0.1, whatever host name the URL uses.
        const port = req.url.split(':').pop();
        const upstream = net.connect(Number(port), '127.0.0.1', () => {
          clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
          upstream.write(head);
          upstream.pipe(clientSocket);
          clientSocket.pipe(upstream);
        });

        tunnelSockets.push(clientSocket, upstream);
        upstream.on('error', () => clientSocket.destroy());
        clientSocket.on('error', () => upstream.destroy());
      });
    });

    afterEach(async () => {
      tunnelSockets.forEach((socket) => socket.destroy());

      await Promise.all([stopHTTPServer(target), closeSecure(secureTarget), stopHTTPServer(proxy)]);
    });

    const proxyUrl = () => 'http://127.0.0.1:' + proxy.address().port;

    it('should not route requests through a proxy inherited from Object.prototype', async () => {
      const targetUrl = 'http://127.0.0.1:' + target.address().port + '/';

      Object.prototype.http_proxy = proxyUrl();
      Object.prototype.HTTP_PROXY = proxyUrl();
      Object.prototype.all_proxy = proxyUrl();

      const response = await axios.get(targetUrl);

      assert.strictEqual(response.data, 'target');
      assert.deepStrictEqual(proxyRequests, []);
    });

    it('should still route requests through a proxy set in the environment', async () => {
      const targetUrl = 'http://127.0.0.1:' + target.address().port + '/';

      process.env.HTTP_PROXY = proxyUrl();

      const response = await axios.get(targetUrl);

      assert.strictEqual(response.data, 'proxy');
      assert.deepStrictEqual(proxyRequests, [targetUrl]);
    });

    it('should not skip a configured proxy because of an inherited no_proxy value', async () => {
      const targetUrl = 'http://127.0.0.1:' + target.address().port + '/';

      process.env.HTTP_PROXY = proxyUrl();
      Object.prototype.no_proxy = '*';
      Object.prototype.NO_PROXY = '*';

      const response = await axios.get(targetUrl);

      assert.strictEqual(response.data, 'proxy');
      assert.deepStrictEqual(proxyRequests, [targetUrl]);
    });

    it('should tunnel https requests through the https_proxy set in the environment', async () => {
      // The tunnelling agent sends SNI, which Node rejects for IP addresses.
      const secureUrl = 'https://localhost:' + secureTarget.address().port + '/';
      const originalReject = process.env.NODE_TLS_REJECT_UNAUTHORIZED;

      process.env.HTTPS_PROXY = proxyUrl();
      // The proxy tunnel agent does not take TLS options from httpsAgent, and the
      // target uses a self-signed certificate.
      process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';

      try {
        const response = await axios.get(secureUrl);

        assert.strictEqual(response.data, 'secure target');
        assert.deepStrictEqual(proxyTunnels, ['localhost:' + secureTarget.address().port]);
      } finally {
        if (originalReject === undefined) {
          delete process.env.NODE_TLS_REJECT_UNAUTHORIZED;
        } else {
          process.env.NODE_TLS_REJECT_UNAUTHORIZED = originalReject;
        }
      }
    });

    it('should not route https requests through an https_proxy inherited from Object.prototype', async () => {
      const secureUrl = 'https://127.0.0.1:' + secureTarget.address().port + '/';
      const agent = new https.Agent({ rejectUnauthorized: false, keepAlive: false });

      Object.prototype.https_proxy = proxyUrl();
      Object.prototype.HTTPS_PROXY = proxyUrl();

      try {
        const response = await axios.get(secureUrl, { httpsAgent: agent });

        assert.strictEqual(response.data, 'secure target');
        assert.deepStrictEqual(proxyTunnels, []);
        assert.deepStrictEqual(proxyRequests, []);
      } finally {
        agent.destroy();
      }
    });

    it('should keep using the environment proxy after a redirect when no_proxy is inherited', async () => {
      const targetUrl = 'http://127.0.0.1:' + target.address().port + '/';
      const redirectUrl = proxyUrl() + '/redirect';

      redirectTo = targetUrl;
      process.env.HTTP_PROXY = proxyUrl();
      // Matches only the redirect target, so the first request is proxied
      // either way and only the redirected request depends on the lookup.
      Object.prototype.no_proxy = '127.0.0.1:' + target.address().port;

      const response = await axios.get(redirectUrl);

      assert.strictEqual(response.data, 'proxy');
      assert.deepStrictEqual(proxyRequests, [redirectUrl, targetUrl]);
    });
  });
});
