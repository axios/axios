var axios = require("../../../index");
var http = require("http");
var https = require("https");
var net = require("net");
var stream = require("stream");
// Pre-load `dns` so it isn't lazy-required from inside an http request
// after a test pollutes `Object.prototype.get` — on older Node versions
// the lazy `Object.defineProperty` call in dns.js inherits the polluted
// getter and throws "Getter must be a function".
require("dns");
var url = require("url");
var zlib = require("zlib");
var assert = require("assert");
var fs = require("fs");
var path = require("path");
var pkg = require("./../../../package.json");
var server, proxy;
var AxiosError = require("../../../lib/core/AxiosError");
var FormData = require("form-data");
var formidable = require("formidable");
var express = require("express");
var multer = require("multer");
var bodyParser = require("body-parser");
var isBlobSupported = typeof Blob !== "undefined";

var noop = () => {};

describe("supports http with nodejs", function () {
  // Restored after every test so one that changes directory and then fails
  // or times out cannot leave the rest of the suite in a deleted directory.
  var initialCwd = process.cwd();

  function clearPrototypePollution() {
    delete Object.prototype.auth;
    delete Object.prototype.username;
    delete Object.prototype.password;
    delete Object.prototype.common;
    delete Object.prototype.get;
    delete Object.prototype.post;
    delete Object.prototype.proxy;
    delete Object.prototype.paramsSerializer;
    delete Object.prototype.serialize;
    delete Object.prototype.encode;
  }

  // Defensive: clear before each test in case another suite left pollution.
  beforeEach(clearPrototypePollution);

  afterEach(function () {
    if (server) {
      server.close();
      server = null;
    }
    if (proxy) {
      proxy.close();
      proxy = null;
    }
    delete process.env.http_proxy;
    delete process.env.HTTP_PROXY;
    delete process.env.https_proxy;
    delete process.env.no_proxy;
    delete process.env.NO_PROXY;
    clearPrototypePollution();
    process.chdir(initialCwd);
  });

  it("should sanitize request headers containing invalid characters", function (done) {
    server = http
      .createServer(function (req, res) {
        res.setHeader("Content-Type", "text/plain");
        res.end(req.headers["x-test"]);
      })
      .listen(4444, function () {
        axios
          .get("http://localhost:4444/", {
            headers: {
              "x-test": " ok\r\nInjected: yes\t",
            },
          })
          .then(function (response) {
            assert.equal(response.data, "okInjected: yes");
            done();
          })
          .catch(done);
      });
  });

  it("should preserve request error for unavailable host with invalid characters", function (done) {
    axios
      .get("http://localhost:1/", {
        headers: {
          "x-test": "ok\r\nInjected: yes",
        },
      })
      .then(function () {
        done(new Error("request should not succeed"));
      })
      .catch(function (error) {
        assert.notEqual(
          error.message,
          'Invalid character in header content ["x-test"]',
        );
        done();
      });
  });

  it("should throw an error if the timeout property is not parsable as a number", function (done) {
    server = http
      .createServer(function (req, res) {
        setTimeout(function () {
          res.end();
        }, 1000);
      })
      .listen(4444, function () {
        var success = false,
          failure = false;
        var error;

        axios
          .get("http://localhost:4444/", {
            timeout: { strangeTimeout: 250 },
          })
          .then(function (res) {
            success = true;
          })
          .catch(function (err) {
            error = err;
            failure = true;
          });

        setTimeout(function () {
          assert.equal(success, false, "request should not succeed");
          assert.equal(failure, true, "request should fail");
          assert.equal(error.code, AxiosError.ERR_BAD_OPTION_VALUE);
          assert.equal(
            error.message,
            "error trying to parse `config.timeout` to int",
          );
          done();
        }, 300);
      });
  });

  it("should parse the timeout property", function (done) {
    server = http
      .createServer(function (req, res) {
        setTimeout(function () {
          res.end();
        }, 1000);
      })
      .listen(4444, function () {
        var success = false,
          failure = false;
        var error;

        axios
          .get("http://localhost:4444/", {
            timeout: "250",
          })
          .then(function (res) {
            success = true;
          })
          .catch(function (err) {
            error = err;
            failure = true;
          });

        setTimeout(function () {
          assert.equal(success, false, "request should not succeed");
          assert.equal(failure, true, "request should fail");
          assert.equal(error.code, "ECONNABORTED");
          assert.equal(error.message, "timeout of 250ms exceeded");
          done();
        }, 300);
      });
  });

  it("should respect the timeout property", function (done) {
    server = http
      .createServer(function (req, res) {
        setTimeout(function () {
          res.end();
        }, 1000);
      })
      .listen(4444, function () {
        var success = false,
          failure = false;
        var error;

        axios
          .get("http://localhost:4444/", {
            timeout: 250,
          })
          .then(function (res) {
            success = true;
          })
          .catch(function (err) {
            error = err;
            failure = true;
          });

        setTimeout(function () {
          assert.equal(success, false, "request should not succeed");
          assert.equal(failure, true, "request should fail");
          assert.equal(error.code, "ECONNABORTED");
          assert.equal(error.message, "timeout of 250ms exceeded");
          done();
        }, 300);
      });
  });

  it("should respect the timeoutErrorMessage property", function (done) {
    server = http
      .createServer(function (req, res) {
        setTimeout(function () {
          res.end();
        }, 1000);
      })
      .listen(4444, function () {
        var success = false,
          failure = false;
        var error;

        axios
          .get("http://localhost:4444/", {
            timeout: 250,
            timeoutErrorMessage: "oops, timeout",
          })
          .then(function (res) {
            success = true;
          })
          .catch(function (err) {
            error = err;
            failure = true;
          });

        setTimeout(function () {
          assert.strictEqual(success, false, "request should not succeed");
          assert.strictEqual(failure, true, "request should fail");
          assert.strictEqual(error.code, "ECONNABORTED");
          assert.strictEqual(error.message, "oops, timeout");
          done();
        }, 300);
      });
  });

  it("should allow passing JSON", function (done) {
    var data = {
      firstName: "Fred",
      lastName: "Flintstone",
      emailAddr: "fred@example.com",
    };

    server = http
      .createServer(function (req, res) {
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify(data));
      })
      .listen(4444, function () {
        axios
          .get("http://localhost:4444/")
          .then(function (res) {
            assert.deepEqual(res.data, data);
            done();
          })
          .catch(done);
      });
  });

  it("should allow passing JSON with BOM", function (done) {
    var data = {
      firstName: "Fred",
      lastName: "Flintstone",
      emailAddr: "fred@example.com",
    };

    server = http
      .createServer(function (req, res) {
        res.setHeader("Content-Type", "application/json");
        var bomBuffer = Buffer.from([0xef, 0xbb, 0xbf]);
        var jsonBuffer = Buffer.from(JSON.stringify(data));
        res.end(Buffer.concat([bomBuffer, jsonBuffer]));
      })
      .listen(4444, function () {
        axios
          .get("http://localhost:4444/")
          .then(function (res) {
            assert.deepEqual(res.data, data);
            done();
          })
          .catch(done);
      });
  });

  it("should redirect", function (done) {
    var str = "test response";

    server = http
      .createServer(function (req, res) {
        var parsed = url.parse(req.url);

        if (parsed.pathname === "/one") {
          res.setHeader("Location", "/two");
          res.statusCode = 302;
          res.end();
        } else {
          res.end(str);
        }
      })
      .listen(4444, function () {
        axios
          .get("http://localhost:4444/one")
          .then(function (res) {
            assert.equal(res.data, str);
            assert.equal(res.request.path, "/two");
            done();
          })
          .catch(done);
      });
  });

  it("should not redirect", function (done) {
    server = http
      .createServer(function (req, res) {
        res.setHeader("Location", "/foo");
        res.statusCode = 302;
        res.end();
      })
      .listen(4444, function () {
        axios
          .get("http://localhost:4444/", {
            maxRedirects: 0,
            validateStatus: function () {
              return true;
            },
          })
          .then(function (res) {
            assert.equal(res.status, 302);
            assert.equal(res.headers["location"], "/foo");
            done();
          })
          .catch(done);
      });
  });

  it("should support max redirects", function (done) {
    var i = 1;
    server = http
      .createServer(function (req, res) {
        res.setHeader("Location", "/" + i);
        res.statusCode = 302;
        res.end();
        i++;
      })
      .listen(4444, function () {
        axios
          .get("http://localhost:4444/", {
            maxRedirects: 3,
          })
          .catch(function (error) {
            assert.equal(error.code, AxiosError.ERR_FR_TOO_MANY_REDIRECTS);
            assert.equal(error.message, "Maximum number of redirects exceeded");
            done();
          })
          .catch(done);
      });
  });

  it("should support beforeRedirect", function (done) {
    server = http
      .createServer(function (req, res) {
        res.setHeader("Location", "/foo");
        res.statusCode = 302;
        res.end();
      })
      .listen(4444, function () {
        axios
          .get("http://localhost:4444/", {
            maxRedirects: 3,
            beforeRedirect: function (options) {
              if (options.path === "/foo") {
                throw new Error("Provided path is not allowed");
              }
            },
          })
          .catch(function (error) {
            assert.equal(
              error.message,
              "Redirected request failed: Provided path is not allowed",
            );
            done();
          })
          .catch(done);
      });
  });

  it("should support beforeRedirect and proxy with redirect", function (done) {
    var requestCount = 0;
    var totalRedirectCount = 5;
    server = http
      .createServer(function (req, res) {
        requestCount += 1;
        if (requestCount <= totalRedirectCount) {
          res.setHeader("Location", "http://localhost:4444");
          res.writeHead(302);
        }
        res.end();
      })
      .listen(4444, function () {
        var proxyUseCount = 0;
        proxy = http
          .createServer(function (request, response) {
            proxyUseCount += 1;
            var parsed = url.parse(request.url);
            var opts = Object.create(null);
            opts.host = parsed.hostname;
            opts.port = parsed.port;
            opts.path = parsed.path;
            opts.auth = undefined;

            http.get(opts, function (res) {
              response.writeHead(res.statusCode, res.headers);
              res.on("data", function (data) {
                response.write(data);
              });
              res.on("end", function () {
                response.end();
              });
            });
          })
          .listen(4000, function () {
            var configBeforeRedirectCount = 0;
            axios
              .get("http://localhost:4444/", {
                proxy: {
                  host: "localhost",
                  port: 4000,
                },
                maxRedirects: totalRedirectCount,
                beforeRedirect: function (options) {
                  configBeforeRedirectCount += 1;
                },
              })
              .then(function (res) {
                assert.equal(
                  totalRedirectCount,
                  configBeforeRedirectCount,
                  "should invoke config.beforeRedirect option on every redirect",
                );
                assert.equal(
                  totalRedirectCount + 1,
                  proxyUseCount,
                  "should go through proxy on every redirect",
                );
                done();
              })
              .catch(done);
          });
      });
  });

  it("should remove proxy authorization when redirect switches from authenticated HTTP proxy to direct HTTPS", function (done) {
    var proxyAuth =
      "Basic " + Buffer.from("user:pass", "utf8").toString("base64");
    var proxyRequestAuth;

    proxy = http
      .createServer(function (request, response) {
        proxyRequestAuth = request.headers["proxy-authorization"];
        response.setHeader("Location", "https://localhost:1/");
        response.statusCode = 302;
        response.end();
      })
      .listen(4000, function () {
        process.env.HTTP_PROXY = "http://user:pass@localhost:4000/";

        axios
          .get("http://example.com/", {
            headers: {
              "proxy-authorization": "Basic stale",
            },
            maxRedirects: 1,
            beforeRedirect: function (options) {
              assert.equal(proxyRequestAuth, proxyAuth);
              assert.equal(options.headers["Proxy-Authorization"], undefined);
              assert.equal(options.headers["proxy-authorization"], undefined);
              throw new Error("stop before direct redirect");
            },
          })
          .then(function () {
            done(new Error("request should not succeed"));
          })
          .catch(function (error) {
            assert.equal(
              error.message,
              "Redirected request failed: stop before direct redirect",
            );
            done();
          });
      });
  });

  it("should remove proxy authorization when redirected target is excluded by no_proxy", function (done) {
    proxy = http
      .createServer(function (request, response) {
        response.setHeader("Location", "http://localhost:1/");
        response.statusCode = 302;
        response.end();
      })
      .listen(4000, function () {
        process.env.HTTP_PROXY = "http://user:pass@localhost:4000/";
        process.env.NO_PROXY = "localhost";

        axios
          .get("http://example.com/", {
            maxRedirects: 1,
            beforeRedirect: function (options) {
              assert.equal(options.headers["Proxy-Authorization"], undefined);
              assert.equal(options.headers["proxy-authorization"], undefined);
              throw new Error("stop before no_proxy redirect");
            },
          })
          .then(function () {
            done(new Error("request should not succeed"));
          })
          .catch(function (error) {
            assert.equal(
              error.message,
              "Redirected request failed: stop before no_proxy redirect",
            );
            done();
          });
      });
  });

  it("should remove proxy authorization case-insensitively when no proxy applies", function (done) {
    server = http
      .createServer(function (req, res) {
        assert.equal(req.headers["proxy-authorization"], undefined);
        res.end("ok");
      })
      .listen(4444, function () {
        process.env.HTTP_PROXY = "http://localhost:4000/";
        process.env.NO_PROXY = "localhost";

        axios
          .get("http://localhost:4444/", {
            headers: {
              "pRoXy-AuThOrIzAtIoN": "Basic stale",
            },
          })
          .then(function (res) {
            assert.equal(res.data, "ok");
            done();
          })
          .catch(done);
      });
  });

  it("should keep proxy authorization when redirected request still uses authenticated proxy", function (done) {
    var requestCount = 0;
    var proxyAuth =
      "Basic " + Buffer.from("user:pass", "utf8").toString("base64");

    server = http
      .createServer(function (req, res) {
        requestCount += 1;
        if (requestCount === 1) {
          res.setHeader("Location", "http://localhost:4444/final");
          res.statusCode = 302;
        }
        res.end("ok");
      })
      .listen(4444, function () {
        var proxyUseCount = 0;

        proxy = http
          .createServer(function (request, response) {
            proxyUseCount += 1;
            assert.equal(request.headers["proxy-authorization"], proxyAuth);

            var parsed = url.parse(request.url);
            var opts = {
              host: parsed.hostname,
              port: parsed.port,
              path: parsed.path,
            };

            http.get(opts, function (res) {
              response.writeHead(res.statusCode, res.headers);
              res.on("data", function (data) {
                response.write(data);
              });
              res.on("end", function () {
                response.end();
              });
            });
          })
          .listen(4000, function () {
            axios
              .get("http://localhost:4444/", {
                proxy: {
                  host: "localhost",
                  port: 4000,
                  auth: "user:pass",
                },
                maxRedirects: 1,
              })
              .then(function (res) {
                assert.equal(res.data, "ok");
                assert.equal(proxyUseCount, 2);
                done();
              })
              .catch(done);
          });
      });
  });

  it("should preserve the HTTP verb on redirect", function (done) {
    server = http
      .createServer(function (req, res) {
        if (req.method.toLowerCase() !== "head") {
          res.statusCode = 400;
          res.end();
          return;
        }

        var parsed = url.parse(req.url);
        if (parsed.pathname === "/one") {
          res.setHeader("Location", "/two");
          res.statusCode = 302;
          res.end();
        } else {
          res.end();
        }
      })
      .listen(4444, function () {
        axios
          .head("http://localhost:4444/one")
          .then(function (res) {
            assert.equal(res.status, 200);
            done();
          })
          .catch(done);
      });
  });

  it("should support transparent gunzip", function (done) {
    var data = {
      firstName: "Fred",
      lastName: "Flintstone",
      emailAddr: "fred@example.com",
    };

    zlib.gzip(JSON.stringify(data), function (err, zipped) {
      server = http
        .createServer(function (req, res) {
          res.setHeader("Content-Type", "application/json");
          res.setHeader("Content-Encoding", "gzip");
          res.end(zipped);
        })
        .listen(4444, function () {
          axios
            .get("http://localhost:4444/")
            .then(function (res) {
              assert.deepEqual(res.data, data);
              done();
            })
            .catch(done);
        });
    });
  });

  it("should support gunzip error handling", function (done) {
    server = http
      .createServer(function (req, res) {
        res.setHeader("Content-Type", "application/json");
        res.setHeader("Content-Encoding", "gzip");
        res.end("invalid response");
      })
      .listen(4444, function () {
        axios
          .get("http://localhost:4444/")
          .catch(function (error) {
            done();
          })
          .catch(done);
      });
  });

  it("should support disabling automatic decompression of response data", function (done) {
    var data = "Test data";

    zlib.gzip(data, function (err, zipped) {
      server = http
        .createServer(function (req, res) {
          res.setHeader("Content-Type", "text/html;charset=utf-8");
          res.setHeader("Content-Encoding", "gzip");
          res.end(zipped);
        })
        .listen(4444, function () {
          axios
            .get("http://localhost:4444/", {
              decompress: false,
              responseType: "arraybuffer",
            })
            .then(function (res) {
              assert.equal(
                res.data.toString("base64"),
                zipped.toString("base64"),
              );
              done();
            })
            .catch(done);
        });
    });
  });

  it("should support UTF8", function (done) {
    var str = Array(100000).join("ж");

    server = http
      .createServer(function (req, res) {
        res.setHeader("Content-Type", "text/html; charset=UTF-8");
        res.end(str);
      })
      .listen(4444, function () {
        axios
          .get("http://localhost:4444/")
          .then(function (res) {
            assert.equal(res.data, str);
            done();
          })
          .catch(done);
      });
  });

  it("should support basic auth", function (done) {
    server = http
      .createServer(function (req, res) {
        res.end(req.headers.authorization);
      })
      .listen(4444, function () {
        var user = "foo";
        var headers = { Authorization: "Bearer 1234" };
        axios
          .get("http://" + user + "@localhost:4444/", { headers: headers })
          .then(function (res) {
            var base64 = Buffer.from(user + ":", "utf8").toString("base64");
            assert.equal(res.data, "Basic " + base64);
            done();
          })
          .catch(done);
      });
  });

  it("should support basic auth with a header", function (done) {
    server = http
      .createServer(function (req, res) {
        res.end(req.headers.authorization);
      })
      .listen(4444, function () {
        var auth = { username: "foo", password: "bar" };
        var headers = { AuThOrIzAtIoN: "Bearer 1234" }; // wonky casing to ensure caseless comparison
        axios
          .get("http://localhost:4444/", { auth: auth, headers: headers })
          .then(function (res) {
            var base64 = Buffer.from("foo:bar", "utf8").toString("base64");
            assert.equal(res.data, "Basic " + base64);
            done();
          })
          .catch(done);
      });
  });

  it("should normalize nullish own basic auth credentials to empty strings", function (done) {
    server = http
      .createServer(function (req, res) {
        res.end(req.headers.authorization);
      })
      .listen(4444, function () {
        axios
          .get("http://localhost:4444/", {
            auth: {
              username: undefined,
              password: null,
            },
          })
          .then(function (res) {
            assert.equal(res.data, "Basic " + Buffer.from(":", "utf8").toString("base64"));
            done();
          })
          .catch(done);
      });
  });

  it("should not use inherited basic auth credentials after config cloning", function (done) {
    Object.prototype.username = "polluted-user";
    Object.prototype.password = "polluted-pass";

    server = http
      .createServer(function (req, res) {
        res.end(req.headers.authorization || "");
      })
      .listen(4444, function () {
        var instance = axios.create();
        var polluted = "Basic " + Buffer.from("polluted-user:polluted-pass", "utf8").toString("base64");

        instance.interceptors.request.use(function (config) {
          var clone = Object.assign({}, config);
          clone.auth = {};
          return clone;
        });

        instance
          .get("http://localhost:4444/")
          .then(function (res) {
            assert.notStrictEqual(res.data, polluted);
            done();
          })
          .catch(done);
      });
  });

  it("should provides a default User-Agent header", function (done) {
    server = http
      .createServer(function (req, res) {
        res.end(req.headers["user-agent"]);
      })
      .listen(4444, function () {
        axios
          .get("http://localhost:4444/")
          .then(function (res) {
            assert.ok(
              /^axios\/[\d.]+$/.test(res.data),
              `User-Agent header does not match: ${res.data}`,
            );
            done();
          })
          .catch(done);
      });
  });

  it("should allow the User-Agent header to be overridden", function (done) {
    server = http
      .createServer(function (req, res) {
        res.end(req.headers["user-agent"]);
      })
      .listen(4444, function () {
        var headers = { "UsEr-AgEnT": "foo bar" }; // wonky casing to ensure caseless comparison
        axios
          .get("http://localhost:4444/", { headers })
          .then(function (res) {
            assert.equal(res.data, "foo bar");
            done();
          })
          .catch(done);
      });
  });

  describe("reusing a request config with another body", function () {
    var client;

    function respondWithRequest(req, res, statusCode) {
      var chunks = [];
      req.on("data", function (chunk) {
        chunks.push(chunk);
      });
      req.on("end", function () {
        res.statusCode = statusCode || 200;
        res.setHeader("Content-Type", "application/json");
        res.end(
          JSON.stringify({
            method: req.method,
            host: req.headers.host,
            signature: req.headers["x-signature"],
            contentLength: req.headers["content-length"],
            transferEncoding: req.headers["transfer-encoding"],
            body: Buffer.concat(chunks).toString(),
          })
        );
      });
    }

    function start(handler) {
      return new Promise(function (resolve) {
        server = http.createServer(handler || function (req, res) {
          respondWithRequest(req, res);
        });
        server.listen(0, "127.0.0.1", function () {
          // The timeout turns a request that waits for missing body bytes into a failure.
          client = axios.create({
            baseURL: "http://127.0.0.1:" + server.address().port,
            proxy: false,
            timeout: 2000,
          });
          resolve();
        });
      });
    }

    function reuse(config, changes) {
      return client.request(Object.assign({}, config, changes));
    }

    function hasContentLength(headers) {
      return Object.keys(headers).some(function (name) {
        return name.toLowerCase() === "content-length";
      });
    }

    [undefined, 0].forEach(function (maxRedirects) {
      it("sends the length of the new body (maxRedirects: " + maxRedirects + ")", async function () {
        await start();
        var first = await client.post("/", { note: "first" }, { maxRedirects: maxRedirects });
        var longer = await reuse(first.config, { data: { note: "a longer note" } });
        var shorter = await reuse(longer.config, { data: { n: 1 } });

        assert.strictEqual(longer.data.body, '{"note":"a longer note"}');
        assert.strictEqual(longer.data.contentLength, "24");
        assert.strictEqual(shorter.data.body, '{"n":1}');
        assert.strictEqual(shorter.data.contentLength, "7");
      });
    });

    it("sends the length of a new body after an error response", async function () {
      var attempts = 0;
      await start(function (req, res) {
        attempts += 1;
        respondWithRequest(req, res, attempts === 1 ? 503 : 200);
      });
      var error = await client.post("/", "first").then(assert.fail, function (reason) {
        return reason;
      });
      var response = await reuse(error.config, { data: "a longer second body" });

      assert.strictEqual(response.data.body, "a longer second body");
      assert.strictEqual(response.data.contentLength, "20");
    });

    it("sends the length of a body that transformRequest changes on a retry", async function () {
      var bodies = ["first", "a longer second body"];
      await start();
      var first = await client.post("/", null, {
        transformRequest: [
          function () {
            return bodies.shift();
          },
        ],
      });
      var response = await client.request(first.config);

      assert.strictEqual(response.data.body, "a longer second body");
      assert.strictEqual(response.data.contentLength, "20");
    });

    it("does not declare a length when the body is removed or streamed", async function () {
      await start();
      var first = await client.post("/", "first");
      var removed = await reuse(first.config, { method: "get", data: undefined });
      var streamed = await reuse(first.config, {
        data: stream.Readable.from(["a streamed ", "body"]),
      });

      assert.strictEqual(removed.data.method, "GET");
      assert.strictEqual(removed.data.contentLength, undefined);
      assert.strictEqual(streamed.data.body, "a streamed body");
      assert.strictEqual(streamed.data.contentLength, undefined);
      assert.strictEqual(streamed.data.transferEncoding, "chunked");
    });

    it("keeps the body and its length across a 307 redirect", async function () {
      await start(function (req, res) {
        if (req.url === "/redirect") {
          req.resume();
          res.writeHead(307, { Location: "/" });
          res.end();
          return;
        }
        respondWithRequest(req, res);
      });
      var first = await client.post("/redirect", "first");
      var second = await reuse(first.config, { data: "a longer body" });

      assert.strictEqual(first.data.body, "first");
      assert.strictEqual(first.data.contentLength, "5");
      assert.strictEqual(second.data.body, "a longer body");
      assert.strictEqual(second.data.contentLength, "13");
    });

    it("keeps a Content-Length set by the caller", async function () {
      await start();
      var response = await client.post("/", stream.Readable.from(["body"]), {
        headers: { "content-length": 4 },
      });

      assert.strictEqual(response.data.contentLength, "4");
      assert.strictEqual(response.data.transferEncoding, undefined);
      assert.strictEqual(response.config.headers["content-length"], "4");
    });

    it("restores a caller Content-Length that the form headers replace", async function () {
      await start();
      var form = new FormData();
      form.append("field", "value");
      var length = form.getLengthSync();
      var response = await client.post("/", form, {
        headers: { "content-length": 3 },
        transformRequest: [
          function (data) {
            var getHeaders = data.getHeaders;
            data.getHeaders = function () {
              return Object.assign(getHeaders.call(data), { "content-length": length });
            };
            return data;
          },
        ],
      });

      assert.strictEqual(response.data.contentLength, String(length));
      assert.strictEqual(response.data.body.length, length);
      assert.strictEqual(response.config.headers["content-length"], "3");
    });

    it("does not keep a length that the form headers add", async function () {
      await start();
      var form = new FormData();
      form.append("field", "value");
      var length = form.getLengthSync();
      var getHeaders = form.getHeaders;
      form.getHeaders = function () {
        return Object.assign(getHeaders.call(form), { "content-length": length });
      };
      var response = await client.post("/", form);

      assert.strictEqual(response.data.contentLength, String(length));
      assert.strictEqual(hasContentLength(response.config.headers), false);
    });

    it("sends the headers that paramsSerializer sets", async function () {
      await start();
      client.interceptors.request.use(function (config) {
        config.paramsSerializer = function () {
          config.headers["X-Signature"] = "signed";
          return "a=1";
        };
        return config;
      });
      var response = await client.post("/", "first", { params: { a: 1 } });

      assert.strictEqual(response.data.signature, "signed");
      assert.strictEqual(response.data.contentLength, "5");
      assert.strictEqual(hasContentLength(response.config.headers), false);
    });

    it("calls paramsSerializer once and sends nothing when it throws", async function () {
      var calls = 0;
      var requests = 0;
      await start(function (req, res) {
        requests += 1;
        respondWithRequest(req, res);
      });
      function serialize() {
        calls += 1;
        if (calls === 2) {
          throw new Error("cannot serialize");
        }
        return "a=1";
      }
      var options = { params: { a: 1 }, paramsSerializer: serialize };
      var response = await client.post("/", "first", options);

      assert.strictEqual(calls, 1);
      assert.strictEqual(hasContentLength(response.config.headers), false);

      var error = await client.post("/", "first", options).then(assert.fail, function (reason) {
        return reason;
      });

      assert.strictEqual(error.message, "cannot serialize");
      assert.strictEqual(calls, 2);
      assert.strictEqual(hasContentLength(error.config.headers), false);

      // A later request would arrive after any request that the failed one had sent.
      await client.get("/");
      assert.strictEqual(requests, 2);
    });

    it("sends the new host when a proxied config is reused without the proxy", async function () {
      await start();
      var port = server.address().port;
      var first = await client.post("http://origin.invalid/", "first", {
        proxy: { host: "127.0.0.1", port: port, auth: { username: "user", password: "pass" } },
      });
      var second = await reuse(first.config, { url: "/", proxy: false, data: "a longer body" });

      assert.strictEqual(first.data.host, "origin.invalid");
      assert.strictEqual(first.config.headers.host, undefined);
      assert.strictEqual(first.config.headers["Proxy-Authorization"], undefined);
      assert.strictEqual(second.data.host, "127.0.0.1:" + port);
      assert.strictEqual(second.data.contentLength, "13");
    });

    it("does not keep the computed length but keeps the User-Agent on the config", async function () {
      await start();
      var response = await client.post("/", "first");
      var error = await client
        .post("/", "first", {
          params: { a: 1 },
          paramsSerializer: function () {
            throw new Error("cannot serialize");
          },
        })
        .then(assert.fail, function (reason) {
          return reason;
        });

      assert.strictEqual(response.data.contentLength, "5");
      assert.strictEqual(hasContentLength(response.config.headers), false);
      assert.ok(/^axios\//.test(response.config.headers["User-Agent"]));
      assert.strictEqual(error.message, "cannot serialize");
      assert.strictEqual(hasContentLength(error.config.headers), false);
    });
  });

  it("should allow the Content-Length header to be overridden", function (done) {
    server = http
      .createServer(function (req, res) {
        assert.strictEqual(req.headers["content-length"], "42");
        res.end();
      })
      .listen(4444, function () {
        var headers = { "CoNtEnT-lEnGtH": "42" }; // wonky casing to ensure caseless comparison
        axios
          .post("http://localhost:4444/", "foo", { headers })
          .then(function () {
            done();
          })
          .catch(done);
      });
  });

  it("should support max content length", function (done) {
    var str = Array(100000).join("ж");

    server = http
      .createServer(function (req, res) {
        res.setHeader("Content-Type", "text/html; charset=UTF-8");
        res.end(str);
      })
      .listen(0, function () {
        var port = server.address().port;
        var success = false,
          failure = false,
          error;

        axios
          .get("http://localhost:" + port + "/", {
            maxContentLength: 2000,
          })
          .then(function (res) {
            success = true;
          })
          .catch(function (err) {
            error = err;
            failure = true;
          });

        setTimeout(function () {
          assert.equal(success, false, "request should not succeed");
          assert.equal(failure, true, "request should fail");
          assert.equal(error.message, "maxContentLength size of 2000 exceeded");
          done();
        }, 100);
      });
  });

  it("should support max content length for redirected", function (done) {
    var str = Array(100000).join("ж");

    server = http
      .createServer(function (req, res) {
        var parsed = url.parse(req.url);

        if (parsed.pathname === "/two") {
          res.setHeader("Content-Type", "text/html; charset=UTF-8");
          res.end(str);
        } else {
          res.setHeader("Location", "/two");
          res.statusCode = 302;
          res.end();
        }
      })
      .listen(4444, function () {
        var success = false,
          failure = false,
          error;

        axios
          .get("http://localhost:4444/one", {
            maxContentLength: 2000,
          })
          .then(function (res) {
            success = true;
          })
          .catch(function (err) {
            error = err;
            failure = true;
          });

        setTimeout(function () {
          assert.equal(success, false, "request should not succeed");
          assert.equal(failure, true, "request should fail");
          done();
        }, 100);
      });
  });

  it("should support max body length", function (done) {
    var data = Array(100000).join("ж");

    server = http
      .createServer(function (req, res) {
        res.setHeader("Content-Type", "text/html; charset=UTF-8");
        res.end();
      })
      .listen(4444, function () {
        var success = false,
          failure = false,
          error;

        axios
          .post(
            "http://localhost:4444/",
            {
              data: data,
            },
            {
              maxBodyLength: 2000,
            },
          )
          .then(function (res) {
            success = true;
          })
          .catch(function (err) {
            error = err;
            failure = true;
          });

        setTimeout(function () {
          assert.equal(success, false, "request should not succeed");
          assert.equal(failure, true, "request should fail");
          assert.equal(
            error.message,
            "Request body larger than maxBodyLength limit",
          );
          done();
        }, 100);
      });
  });

  it("should properly support default max body length (follow-redirects as well)", function (done) {
    // taken from https://github.com/follow-redirects/follow-redirects/blob/22e81fc37132941fb83939d1dc4c2282b5c69521/index.js#L461
    var followRedirectsMaxBodyDefaults = 10 * 1024 * 1024;
    var data = Array(2 * followRedirectsMaxBodyDefaults).join("ж");

    server = http
      .createServer(function (req, res) {
        // consume the req stream
        req.on("data", noop);
        // and wait for the end before responding, otherwise an ECONNRESET error will be thrown
        req.on("end", () => {
          res.end("OK");
        });
      })
      .listen(4444, function (err) {
        if (err) {
          return done(err);
        }
        // send using the default -1 (unlimited axios maxBodyLength)
        axios
          .post("http://localhost:4444/", {
            data: data,
          })
          .then(function (res) {
            assert.equal(res.data, "OK", "should handle response");
            done();
          })
          .catch(done);
      });
  });

  it("should display error while parsing params", function (done) {
    server = http
      .createServer(function () {})
      .listen(4444, function () {
        axios
          .get("http://localhost:4444/", {
            params: {
              errorParam: new Date(undefined),
            },
          })
          .catch(function (err) {
            assert.deepEqual(err.exists, true);
            done();
          })
          .catch(done);
      });
  });

  it("should support sockets", function (done) {
    // Different sockets for win32 vs darwin/linux
    var socketName = "./test.sock";

    if (process.platform === "win32") {
      socketName = "\\\\.\\pipe\\libuv-test";
    }

    server = net
      .createServer(function (socket) {
        socket.on("data", function () {
          socket.end("HTTP/1.1 200 OK\r\n\r\n");
        });
      })
      .listen(socketName, function () {
        axios({
          socketPath: socketName,
          allowedSocketPaths: socketName,
          url: "/",
        })
          .then(function (resp) {
            assert.equal(resp.status, 200);
            assert.equal(resp.statusText, "OK");
            done();
          })
          .catch(done);
      });
  });

  it("should support sockets without an allowlist", function (done) {
    // Different sockets for win32 vs darwin/linux
    var socketName = "./test.sock";

    if (process.platform === "win32") {
      socketName = "\\\\.\\pipe\\libuv-test";
    }

    server = net
      .createServer(function (socket) {
        socket.on("data", function () {
          socket.end("HTTP/1.1 200 OK\r\n\r\n");
        });
      })
      .listen(socketName, function () {
        axios({
          socketPath: socketName,
          url: "/",
        })
          .then(function (resp) {
            assert.equal(resp.status, 200);
            assert.equal(resp.statusText, "OK");
            done();
          })
          .catch(done);
      });
  });

  it("should reject disallowed socket paths before opening the socket", function (done) {
    var socketName = "./test.sock";
    var openedSocket = false;

    if (process.platform === "win32") {
      socketName = "\\\\.\\pipe\\libuv-test";
    }

    server = net
      .createServer(function (socket) {
        openedSocket = true;
        socket.end("HTTP/1.1 200 OK\r\n\r\n");
      })
      .listen(socketName, function () {
        axios({
          socketPath: socketName,
          allowedSocketPaths: "./other.sock",
          url: "/",
        })
          .then(function () {
            done(new Error("request should not succeed"));
          })
          .catch(function (err) {
            assert.equal(err.code, AxiosError.ERR_BAD_OPTION_VALUE);
            assert.equal(openedSocket, false);
            done();
          });
      });
  });

  it("should reject socket paths when allowlist is empty", function (done) {
    var socketName = "./test.sock";
    var openedSocket = false;

    if (process.platform === "win32") {
      socketName = "\\\\.\\pipe\\libuv-test";
    }

    server = net
      .createServer(function (socket) {
        openedSocket = true;
        socket.end("HTTP/1.1 200 OK\r\n\r\n");
      })
      .listen(socketName, function () {
        axios({
          socketPath: socketName,
          allowedSocketPaths: [],
          url: "/",
        })
          .then(function () {
            done(new Error("request should not succeed"));
          })
          .catch(function (err) {
            assert.equal(err.code, AxiosError.ERR_BAD_OPTION_VALUE);
            assert.equal(openedSocket, false);
            done();
          });
      });
  });

  it("should inherit and clear socket path allowlists", function (done) {
    var socketName = "./test.sock";
    var instance;

    if (process.platform === "win32") {
      socketName = "\\\\.\\pipe\\libuv-test";
    }

    server = net
      .createServer(function (socket) {
        socket.on("data", function () {
          socket.end("HTTP/1.1 200 OK\r\n\r\n");
        });
      })
      .listen(socketName, function () {
        instance = axios.create({
          allowedSocketPaths: socketName,
        });

        instance({
          socketPath: socketName,
          url: "/",
        })
          .then(function (resp) {
            assert.equal(resp.status, 200);

            return axios.create({
              allowedSocketPaths: [],
            })({
              socketPath: socketName,
              allowedSocketPaths: null,
              url: "/",
            });
          })
          .then(function (resp) {
            assert.equal(resp.status, 200);
            done();
          })
          .catch(done);
      });
  });

  // Builds two real sockets, allowed/app.sock and other/app.sock, and a symlink
  // allowed/link -> other/sub. allowed/link/../app.sock collapses lexically to
  // allowed/app.sock, but the kernel follows the link first and reaches
  // other/app.sock. Runs `run(tree)`, then closes the servers and removes the
  // directory whether or not `run` succeeded.
  function withSocketTree(run) {
    var os = require("os");
    var servers = [];
    var tree;

    function listen(socketPath, body) {
      return new Promise(function (resolve, reject) {
        var socketServer = http.createServer(function (req, res) {
          // Closing the connection makes an Agent open a new one for a queued
          // request instead of reusing this one.
          res.setHeader("Connection", "close");
          res.end(body);
        });
        servers.push(socketServer);
        socketServer.once("error", reject);
        socketServer.listen(socketPath, resolve);
      });
    }

    function cleanup() {
      process.chdir(initialCwd);
      return Promise.all(servers.map(function (socketServer) {
        return new Promise(function (resolve) {
          socketServer.close(function () {
            resolve();
          });
        });
      })).then(function () {
        if (tree) {
          fs.rmSync ? fs.rmSync(tree.root, { recursive: true, force: true }) : fs.rmdirSync(tree.root, { recursive: true });
        }
      });
    }

    return Promise.resolve().then(function () {
      var root = fs.mkdtempSync(path.join(os.tmpdir(), "axios-sock-"));
      tree = {
        root: root,
        allowedDir: path.join(root, "allowed"),
        allowedSocket: path.join(root, "allowed", "app.sock"),
        otherSocket: path.join(root, "other", "app.sock")
      };
      fs.mkdirSync(tree.allowedDir);
      fs.mkdirSync(path.join(root, "other", "sub"), { recursive: true });
      fs.symlinkSync(path.join(root, "other", "sub"), path.join(tree.allowedDir, "link"));

      return Promise.all([
        listen(tree.allowedSocket, "allowed"),
        listen(tree.otherSocket, "other")
      ]);
    }).then(function () {
      return run(tree);
    }).then(function (response) {
      return cleanup().then(function () {
        return response;
      });
    }, function (error) {
      return cleanup().then(function () {
        throw error;
      });
    });
  }

  it("should connect to the allow-listed socket when the path goes through a symlinked directory", function () {
    if (process.platform === "win32") {
      this.skip();
    }

    return withSocketTree(function (tree) {
      return axios({
        // Built by hand: path.join would normalize the ".." away.
        socketPath: tree.allowedDir + "/link/../app.sock",
        allowedSocketPaths: [tree.allowedSocket],
        url: "/",
        timeout: 5000
      });
    }).then(function (response) {
      assert.strictEqual(response.data, "allowed");
    });
  });

  it("should connect to the allow-listed socket when a relative path goes through a symlinked directory", function () {
    if (process.platform === "win32") {
      this.skip();
    }

    return withSocketTree(function (tree) {
      process.chdir(tree.root);
      return axios({
        socketPath: "allowed/link/../app.sock",
        allowedSocketPaths: ["allowed/app.sock"],
        url: "/",
        timeout: 5000
      });
    }).then(function (response) {
      assert.strictEqual(response.data, "allowed");
    });
  });

  it("should connect to the allow-listed socket when the path contains a NUL byte", function () {
    if (process.platform === "win32") {
      this.skip();
    }

    return withSocketTree(function (tree) {
      return axios({
        // Some Node versions cut the path at the NUL, which would reach
        // other/app.sock.
        socketPath: tree.otherSocket + "\0/../../allowed/app.sock",
        allowedSocketPaths: [tree.allowedSocket],
        url: "/",
        timeout: 5000
      });
    }).then(function (response) {
      assert.strictEqual(response.data, "allowed");
    });
  });

  it("should connect to the allow-listed socket when a relative path is longer than the absolute path", function () {
    if (process.platform === "win32") {
      this.skip();
    }

    return withSocketTree(function (tree) {
      return axios({
        // More ".." than the working directory is deep, so the path resolves to
        // the allowed socket but is far longer than it. Some Node versions
        // truncate a socket path that is too long and connect to a prefix of it.
        socketPath: new Array(65).join("../") + tree.allowedSocket.slice(1),
        allowedSocketPaths: [tree.allowedSocket],
        url: "/",
        timeout: 5000
      });
    }).then(function (response) {
      assert.strictEqual(response.data, "allowed");
    });
  });

  it("should keep connecting to the allow-listed socket when the working directory changes before a queued request connects", function () {
    if (process.platform === "win32") {
      this.skip();
    }

    var agent = new http.Agent({ maxSockets: 1 });

    return withSocketTree(function (tree) {
      process.chdir(tree.allowedDir);

      var requests = [1, 2].map(function () {
        return axios({
          socketPath: "app.sock",
          allowedSocketPaths: ["app.sock"],
          url: "/",
          httpAgent: agent,
          timeout: 5000
        });
      });

      // Both requests have passed the allowlist by now, but the second one is
      // queued by the Agent and opens its own connection only after the server
      // closes the first one.
      return new Promise(function (resolve) {
        setImmediate(resolve);
      }).then(function () {
        process.chdir(path.join(tree.root, "other"));
        return Promise.all(requests);
      });
    }).then(function (responses) {
      agent.destroy();
      assert.deepStrictEqual(responses.map(function (response) {
        return response.data;
      }), ["allowed", "allowed"]);
    }, function (error) {
      agent.destroy();
      throw error;
    });
  });

  it("should connect to the socket path as given when no allowlist is set", function () {
    if (process.platform === "win32") {
      this.skip();
    }

    return withSocketTree(function (tree) {
      return axios({
        socketPath: tree.allowedDir + "/link/../app.sock",
        url: "/",
        timeout: 5000
      });
    }).then(function (response) {
      assert.strictEqual(response.data, "other");
    });
  });

  it("should compare Linux abstract socket names exactly", function () {
    // These used to be resolved like file paths, so they matched an allowlist
    // entry but connected to a different abstract socket.
    var cases = [
      { socketPath: "\0x/../app.sock", allowedSocketPaths: [path.resolve("app.sock")] },
      { socketPath: "\0name/", allowedSocketPaths: ["\0name"] },
      { socketPath: "\0a/../\0name", allowedSocketPaths: ["\0name"] }
    ];

    return Promise.all(cases.map(function (testCase) {
      return axios({
        socketPath: testCase.socketPath,
        allowedSocketPaths: testCase.allowedSocketPaths,
        url: "/",
        timeout: 5000
      }).then(function () {
        throw new Error("request should not succeed: " + JSON.stringify(testCase.socketPath));
      }, function (err) {
        assert.strictEqual(err.code, AxiosError.ERR_BAD_OPTION_VALUE, JSON.stringify(testCase.socketPath));
      });
    }));
  });

  it("should connect to an allow-listed Linux abstract socket", function (done) {
    if (process.platform !== "linux") {
      this.skip();
    }

    // The "//" would be collapsed if the name were normalized like a file path.
    var socketName = "\0axios-test-" + process.pid + "-" + Date.now() + "//x";

    server = http
      .createServer(function (req, res) {
        res.end("abstract");
      })
      .once("error", done)
      .listen(socketName, function () {
        axios({
          socketPath: socketName,
          allowedSocketPaths: [socketName],
          url: "/"
        })
          .then(function (response) {
            assert.strictEqual(response.data, "abstract");
            done();
          })
          .catch(done);
      });
  });

  it("should keep an allow-listed relative socket path relative", function () {
    if (process.platform === "win32") {
      this.skip();
    }

    var os = require("os");
    var cwd = process.cwd();
    var root = fs.mkdtempSync(path.join(os.tmpdir(), "axios-sock-"));
    // Deep enough that the absolute socket path is longer than the Unix socket
    // path limit (108 bytes on Linux, 104 on macOS), while "app.sock" is not.
    var deepDir = path.join(root, new Array(121).join("d"));

    fs.mkdirSync(path.join(deepDir, "sub"), { recursive: true });

    function cleanup() {
      process.chdir(cwd);
      return new Promise(function (resolve) {
        if (!server) {
          return resolve();
        }
        server.close(function () {
          resolve();
        });
        server = null;
      }).then(function () {
        fs.rmSync ? fs.rmSync(root, { recursive: true, force: true }) : fs.rmdirSync(root, { recursive: true });
      });
    }

    process.chdir(deepDir);

    return new Promise(function (resolve, reject) {
      // Uses the shared server so the suite's afterEach closes it if this
      // test times out before cleanup runs.
      server = http.createServer(function (req, res) {
        res.end("relative");
      });
      server.once("error", reject);
      server.listen("app.sock", resolve);
    }).then(function () {
      return axios({
        socketPath: "sub/../app.sock",
        allowedSocketPaths: ["app.sock"],
        url: "/",
        timeout: 5000
      });
    }).then(function (response) {
      return cleanup().then(function () {
        assert.strictEqual(response.data, "relative");
      });
    }, function (error) {
      return cleanup().then(function () {
        throw error;
      });
    });
  });

  it("should reject invalid socket path options", function (done) {
    axios({
      socketPath: {},
      url: "/",
    })
      .then(function () {
        done(new Error("request should not succeed"));
      })
      .catch(function (err) {
        assert.equal(err.code, AxiosError.ERR_BAD_OPTION_VALUE);

        return axios({
          socketPath: "./test.sock",
          allowedSocketPaths: {},
          url: "/",
        });
      })
      .then(function () {
        done(new Error("request should not succeed"));
      })
      .catch(function (err) {
        assert.equal(err.code, AxiosError.ERR_BAD_OPTION_VALUE);

        return axios({
          socketPath: "./test.sock",
          allowedSocketPaths: ["./test.sock", {}],
          url: "/",
        });
      })
      .then(function () {
        done(new Error("request should not succeed"));
      })
      .catch(function (err) {
        assert.equal(err.code, AxiosError.ERR_BAD_OPTION_VALUE);
        done();
      });
  });

  it("should support streams", function (done) {
    server = http
      .createServer(function (req, res) {
        req.pipe(res);
      })
      .listen(4444, function () {
        axios
          .post("http://localhost:4444/", fs.createReadStream(__filename), {
            responseType: "stream",
          })
          .then(function (res) {
            var stream = res.data;
            var string = "";
            stream.on("data", function (chunk) {
              string += chunk.toString("utf8");
            });
            stream.on("end", function () {
              assert.equal(string, fs.readFileSync(__filename, "utf8"));
              done();
            });
          })
          .catch(done);
      });
  });

  it("should pass errors for a failed stream", function (done) {
    var notExitPath = path.join(__dirname, "does_not_exist");

    server = http
      .createServer(function (req, res) {
        req.pipe(res);
      })
      .listen(4444, function () {
        axios
          .post("http://localhost:4444/", fs.createReadStream(notExitPath))
          .then(function (res) {
            assert.fail("expected ENOENT error");
          })
          .catch(function (err) {
            assert.equal(
              err.message,
              `ENOENT: no such file or directory, open \'${notExitPath}\'`,
            );
            done();
          })
          .catch(done);
      });
  });

  it("should support buffers", function (done) {
    var buf = Buffer.alloc(1024, "x"); // Unsafe buffer < Buffer.poolSize (8192 bytes)
    server = http
      .createServer(function (req, res) {
        assert.equal(req.headers["content-length"], buf.length.toString());
        req.pipe(res);
      })
      .listen(4444, function () {
        axios
          .post("http://localhost:4444/", buf, {
            responseType: "stream",
          })
          .then(function (res) {
            var stream = res.data;
            var string = "";
            stream.on("data", function (chunk) {
              string += chunk.toString("utf8");
            });
            stream.on("end", function () {
              assert.equal(string, buf.toString());
              done();
            });
          })
          .catch(done);
      });
  });

  it("should support HTTP proxies", function (done) {
    server = http
      .createServer(function (req, res) {
        res.setHeader("Content-Type", "text/html; charset=UTF-8");
        res.end("12345");
      })
      .listen(4444, function () {
        proxy = http
          .createServer(function (request, response) {
            var parsed = url.parse(request.url);
            var opts = {
              host: parsed.hostname,
              port: parsed.port,
              path: parsed.path,
            };

            http.get(opts, function (res) {
              var body = "";
              res.on("data", function (data) {
                body += data;
              });
              res.on("end", function () {
                response.setHeader("Content-Type", "text/html; charset=UTF-8");
                response.end(body + "6789");
              });
            });
          })
          .listen(4000, function () {
            axios
              .get("http://localhost:4444/", {
                proxy: {
                  host: "localhost",
                  port: 4000,
                },
              })
              .then(function (res) {
                assert.equal(
                  res.data,
                  "123456789",
                  "should pass through proxy",
                );
                done();
              })
              .catch(done);
          });
      });
  });

  [
    {name: "omitted", secure: true},
    {name: "undefined", protocol: undefined, secure: true},
    {name: "bare HTTP", protocol: "http", secure: false},
    {name: "colon HTTP", protocol: " HTTP: ", secure: false},
    {name: "bare HTTPS", protocol: "https", secure: true},
    {name: "colon HTTPS", protocol: " HTTPS: ", secure: true},
  ].forEach(function (protocolCase) {
    ["native", "follow", "redirect"].forEach(function (transportCase) {
      it("should use " + (protocolCase.secure ? "HTTPS" : "HTTP") + " for an HTTPS target with " + protocolCase.name + " proxy protocol (" + transportCase + ")", function (done) {
        var requests = [];
        var target = "https://target.example/start";
        var redirectedTarget = "https://redirected.example/finish";
        var proxyAuthorization = "Basic " + Buffer.from("proxy-user:proxy-pass").toString("base64");

        // Respond as a forward proxy; no external target is contacted.
        var handleProxyRequest = function (req, res) {
          requests.push({
            url: req.url,
            host: req.headers.host,
            encrypted: req.socket.encrypted === true,
            authorization: req.headers["proxy-authorization"],
          });
          if (transportCase === "redirect" && requests.length === 1) {
            res.writeHead(302, {Location: redirectedTarget});
            res.end();
          } else {
            res.end("proxied");
          }
        };
        proxy = protocolCase.secure ? https.createServer({
          key: fs.readFileSync(path.join(__dirname, "key.pem")),
          cert: fs.readFileSync(path.join(__dirname, "cert.pem")),
        }, handleProxyRequest) : http.createServer(handleProxyRequest);

        proxy.listen(0, "127.0.0.1", function () {
          var proxyConfig = {
            host: "127.0.0.1",
            port: proxy.address().port,
            auth: {username: "proxy-user", password: "proxy-pass"},
          };
          if (protocolCase.name !== "omitted") {
            proxyConfig.protocol = protocolCase.protocol;
          }
          var config = {
            proxy: proxyConfig,
            timeout: 3000,
            httpAgent: new http.Agent({keepAlive: false}),
            httpsAgent: new https.Agent({rejectUnauthorized: false, keepAlive: false}),
          };
          if (transportCase === "native") {
            config.maxRedirects = 0;
          }

          axios.get(target, config).then(function (res) {
            assert.equal(res.data, "proxied");
            var expected = [{
              url: target,
              host: "target.example",
              encrypted: protocolCase.secure,
              authorization: proxyAuthorization,
            }];
            if (transportCase === "redirect") {
              expected.push({
                url: redirectedTarget,
                host: "redirected.example",
                encrypted: protocolCase.secure,
                authorization: proxyAuthorization,
              });
            }
            assert.deepStrictEqual(requests, expected);
            done();
          }).catch(done);
        });
      });
    });
  });

  [undefined, null, false, 1234, {}, ""].forEach(function (protocol) {
    ["http:", "https:"].forEach(function (targetProtocol) {
      it("should preserve the " + targetProtocol + " target protocol for an unusable proxy protocol " + JSON.stringify(protocol), function () {
        var capturedOptions;
        var stopped = new Error("request inspected");

        return axios.get(targetProtocol + "//target.example/", {
          proxy: {host: "127.0.0.1", port: 4000, protocol: protocol},
          transport: {
            request: function (options) {
              capturedOptions = options;
              throw stopped;
            },
          },
        }).then(function () {
          assert.fail("transport should stop the request");
        }, function (err) {
          assert.strictEqual(err, stopped);
          assert.equal(capturedOptions.protocol, targetProtocol);
        });
      });
    });
  });

  [" ", "ftp", "ftp:", "http://", "https://", "http::", "https::", "https:invalid", "https://user:secret@proxy"].forEach(function (protocol) {
    ["http:", "https:"].forEach(function (targetProtocol) {
      ["native", "follow"].forEach(function (transportCase) {
        it("should reject invalid proxy protocol " + JSON.stringify(protocol) + " before connecting (" + targetProtocol + ", " + transportCase + ")", function (done) {
          var connections = 0;
          proxy = http.createServer(function (req, res) {
            res.end("unexpected proxy request");
          });
          proxy.on("connection", function () {
            connections++;
          });
          proxy.listen(0, "127.0.0.1", function () {
            var config = {
              proxy: {
                host: "127.0.0.1",
                port: proxy.address().port,
                protocol: protocol,
                auth: {username: "proxy-user", password: "proxy-pass"},
              },
              timeout: 1000,
              httpAgent: new http.Agent({keepAlive: false}),
              httpsAgent: new https.Agent({keepAlive: false}),
            };
            if (transportCase === "native") {
              config.maxRedirects = 0;
            }

            axios.get(targetProtocol + "//target.example/private", config).then(function () {
              assert.fail("invalid proxy protocol must reject");
            }, function (err) {
              assert(axios.isAxiosError(err));
              assert.equal(err.code, AxiosError.ERR_BAD_OPTION_VALUE);
              // Do not echo malformed values that may contain credentials.
              assert.equal(err.message, "proxy.protocol must be http or https");
              assert.equal(connections, 0, "must reject before opening a proxy connection");
            }).then(function () { done(); }, done);
          });
        });
      });
    });
  });

  [false, true].forEach(function (redirect) {
    it("should reject an unsupported environment proxy protocol before connecting" + (redirect ? " on redirect" : ""), function (done) {
      var connections = 0;
      proxy = http.createServer(function (req, res) {
        res.end("unexpected proxy request");
      });
      proxy.on("connection", function () {
        connections++;
      });
      proxy.listen(0, "127.0.0.1", function () {
        process.env.http_proxy = "socks5://proxy-user:proxy-pass@127.0.0.1:" + proxy.address().port;
        process.env.no_proxy = "127.0.0.1";

        function request(target) {
          axios.get(target, {timeout: 1000, httpAgent: new http.Agent({keepAlive: false})}).then(function () {
            assert.fail("unsupported environment proxy protocol must reject");
          }, function (err) {
            assert(axios.isAxiosError(err));
            if (redirect) {
              assert.equal(err.code, "ERR_FR_REDIRECTION_FAILURE");
              var cause = err;
              while (cause.cause) {
                cause = cause.cause;
              }
              assert.equal(cause.code, AxiosError.ERR_BAD_OPTION_VALUE);
            } else {
              assert.equal(err.code, AxiosError.ERR_BAD_OPTION_VALUE);
            }
            assert.equal(connections, 0, "must reject before opening a proxy connection");
          }).then(function () { done(); }, done);
        }

        if (redirect) {
          server = http.createServer(function (req, res) {
            res.writeHead(302, {Location: "http://target.example/private"});
            res.end();
          }).listen(0, "127.0.0.1", function () {
            request("http://127.0.0.1:" + server.address().port + "/");
          });
        } else {
          request("http://target.example/private");
        }
      });
    });
  });

  it("should support HTTPS proxies", function (done) {
    var options = {
      key: fs.readFileSync(path.join(__dirname, "key.pem")),
      cert: fs.readFileSync(path.join(__dirname, "cert.pem")),
    };

    server = https
      .createServer(options, function (req, res) {
        res.setHeader("Content-Type", "text/html; charset=UTF-8");
        res.end("12345");
      })
      .listen(4444, function () {
        proxy = https
          .createServer(options, function (request, response) {
            var parsed = url.parse(request.url);
            var opts = {
              host: parsed.hostname,
              port: parsed.port,
              path: parsed.path,
              protocol: parsed.protocol,
              rejectUnauthorized: false,
            };

            https.get(opts, function (res) {
              var body = "";
              res.on("data", function (data) {
                body += data;
              });
              res.on("end", function () {
                response.setHeader("Content-Type", "text/html; charset=UTF-8");
                response.end(body + "6789");
              });
            });
          })
          .listen(4000, function () {
            axios
              .get("https://localhost:4444/", {
                proxy: {
                  host: "localhost",
                  port: 4000,
                  protocol: "https:",
                },
                httpsAgent: new https.Agent({
                  rejectUnauthorized: false,
                }),
              })
              .then(function (res) {
                assert.equal(
                  res.data,
                  "123456789",
                  "should pass through proxy",
                );
                done();
              })
              .catch(done);
          });
      });
  });

  it("should support a proxy protocol without a trailing colon", function (done) {
    server = http
      .createServer(function (req, res) {
        res.setHeader("Content-Type", "text/html; charset=UTF-8");
        res.end("12345");
      })
      .listen(4444, function () {
        proxy = http
          .createServer(function (request, response) {
            var parsed = url.parse(request.url);

            http.get(
              {
                host: parsed.hostname,
                port: parsed.port,
                path: parsed.path,
              },
              function (res) {
                var body = "";
                res.on("data", function (data) {
                  body += data;
                });
                res.on("end", function () {
                  response.setHeader(
                    "Content-Type",
                    "text/html; charset=UTF-8",
                  );
                  response.end(body + "6789");
                });
              },
            );
          })
          .listen(4000, function () {
            axios
              .get("http://localhost:4444/", {
                proxy: {
                  host: "localhost",
                  port: 4000,
                  // Documented in the README as a bare scheme.
                  protocol: "http",
                },
              })
              .then(function (res) {
                assert.equal(
                  res.data,
                  "123456789",
                  "should pass through proxy",
                );
                done();
              })
              .catch(done);
          });
      });
  });

  it("should normalize the proxy protocol case", function (done) {
    server = http
      .createServer(function (req, res) {
        res.end("12345");
      })
      .listen(4444, function () {
        proxy = http
          .createServer(function (request, response) {
            var parsed = url.parse(request.url);

            http.get(
              {
                host: parsed.hostname,
                port: parsed.port,
                path: parsed.path,
              },
              function (res) {
                var body = "";
                res.on("data", function (data) {
                  body += data;
                });
                res.on("end", function () {
                  response.end(body + "6789");
                });
              },
            );
          })
          .listen(4000, function () {
            axios
              .get("http://localhost:4444/", {
                proxy: {
                  host: "localhost",
                  port: 4000,
                  protocol: "HTTP:",
                },
              })
              .then(function (res) {
                assert.equal(res.data, "123456789");
                done();
              })
              .catch(done);
          });
      });
  });

  it("should ignore a non-string proxy protocol", function (done) {
    server = http
      .createServer(function (req, res) {
        res.end("12345");
      })
      .listen(4444, function () {
        proxy = http
          .createServer(function (request, response) {
            var parsed = url.parse(request.url);

            http.get(
              {
                host: parsed.hostname,
                port: parsed.port,
                path: parsed.path,
              },
              function (res) {
                var body = "";
                res.on("data", function (data) {
                  body += data;
                });
                res.on("end", function () {
                  response.end(body + "6789");
                });
              },
            );
          })
          .listen(4000, function () {
            axios
              .get("http://localhost:4444/", {
                proxy: {
                  host: "localhost",
                  port: 4000,
                  protocol: 1234,
                },
              })
              .then(function (res) {
                assert.equal(res.data, "123456789");
                done();
              })
              .catch(done);
          });
      });
  });

  it("should not pass through disabled proxy", function (done) {
    // set the env variable
    process.env.http_proxy = "http://does-not-exists.example.com:4242/";

    server = http
      .createServer(function (req, res) {
        res.setHeader("Content-Type", "text/html; charset=UTF-8");
        res.end("123456789");
      })
      .listen(4444, function () {
        axios
          .get("http://localhost:4444/", {
            proxy: false,
          })
          .then(function (res) {
            assert.equal(
              res.data,
              "123456789",
              "should not pass through proxy",
            );
            done();
          })
          .catch(done);
      });
  });

  it("should support proxy set via env var", function (done) {
    server = http
      .createServer(function (req, res) {
        res.setHeader("Content-Type", "text/html; charset=UTF-8");
        res.end("4567");
      })
      .listen(4444, function () {
        proxy = http
          .createServer(function (request, response) {
            var parsed = url.parse(request.url);
            var opts = {
              host: parsed.hostname,
              port: parsed.port,
              path: parsed.path,
            };

            http.get(opts, function (res) {
              var body = "";
              res.on("data", function (data) {
                body += data;
              });
              res.on("end", function () {
                response.setHeader("Content-Type", "text/html; charset=UTF-8");
                response.end(body + "1234");
              });
            });
          })
          .listen(4000, function () {
            // set the env variable
            process.env.http_proxy = "http://localhost:4000/";

            axios
              .get("http://localhost:4444/")
              .then(function (res) {
                assert.equal(
                  res.data,
                  "45671234",
                  "should use proxy set by process.env.http_proxy",
                );
                done();
              })
              .catch(done);
          });
      });
  });

  it("should support HTTPS proxy set via env var", function (done) {
    var options = {
      key: fs.readFileSync(path.join(__dirname, "key.pem")),
      cert: fs.readFileSync(path.join(__dirname, "cert.pem")),
    };

    server = https
      .createServer(options, function (req, res) {
        res.setHeader("Content-Type", "text/html; charset=UTF-8");
        res.end("12345");
      })
      .listen(4444, function () {
        proxy = https
          .createServer(options, function (request, response) {
            var parsed = url.parse(request.url);
            var opts = {
              host: parsed.hostname,
              port: parsed.port,
              path: parsed.path,
              protocol: parsed.protocol,
              rejectUnauthorized: false,
            };

            https.get(opts, function (res) {
              var body = "";
              res.on("data", function (data) {
                body += data;
              });
              res.on("end", function () {
                response.setHeader("Content-Type", "text/html; charset=UTF-8");
                response.end(body + "6789");
              });
            });
          })
          .listen(4000, function () {
            process.env.https_proxy = "https://localhost:4000/";

            axios
              .get("https://localhost:4444/", {
                httpsAgent: new https.Agent({
                  rejectUnauthorized: false,
                }),
              })
              .then(function (res) {
                assert.equal(
                  res.data,
                  "123456789",
                  "should pass through proxy",
                );
                done();
              })
              .catch(done);
          });
      });
  });

  it("should re-evaluate proxy on redirect when proxy set via env var", function (done) {
    process.env.http_proxy = "http://localhost:4000";
    process.env.no_proxy = "localhost:4000";

    var proxyUseCount = 0;

    server = http
      .createServer(function (req, res) {
        res.setHeader("Location", "http://localhost:4000/redirected");
        res.statusCode = 302;
        res.end();
      })
      .listen(4444, function () {
        proxy = http
          .createServer(function (request, response) {
            var parsed = url.parse(request.url);
            if (parsed.pathname === "/redirected") {
              response.statusCode = 200;
              response.end();
              return;
            }

            proxyUseCount += 1;

            var opts = {
              host: parsed.hostname,
              port: parsed.port,
              path: parsed.path,
              protocol: parsed.protocol,
              rejectUnauthorized: false,
            };

            http.get(opts, function (res) {
              var body = "";
              res.on("data", function (data) {
                body += data;
              });
              res.on("end", function () {
                response.setHeader("Content-Type", "text/html; charset=UTF-8");
                response.setHeader("Location", res.headers.location);
                response.end(body);
              });
            });
          })
          .listen(4000, function () {
            axios
              .get("http://localhost:4444/")
              .then(function (res) {
                assert.equal(res.status, 200);
                assert.equal(proxyUseCount, 1);
                done();
              })
              .catch(done);
          });
      });
  });

  it("should not use proxy for domains in no_proxy", function (done) {
    server = http
      .createServer(function (req, res) {
        res.setHeader("Content-Type", "text/html; charset=UTF-8");
        res.end("4567");
      })
      .listen(4444, function () {
        proxy = http
          .createServer(function (request, response) {
            var parsed = url.parse(request.url);
            var opts = {
              host: parsed.hostname,
              port: parsed.port,
              path: parsed.path,
            };

            http.get(opts, function (res) {
              var body = "";
              res.on("data", function (data) {
                body += data;
              });
              res.on("end", function () {
                response.setHeader("Content-Type", "text/html; charset=UTF-8");
                response.end(body + "1234");
              });
            });
          })
          .listen(4000, function () {
            // set the env variable
            process.env.http_proxy = "http://localhost:4000/";
            process.env.no_proxy = "foo.com, localhost,bar.net , , quix.co";

            axios
              .get("http://localhost:4444/")
              .then(function (res) {
                assert.equal(
                  res.data,
                  "4567",
                  "should not use proxy for domains in no_proxy",
                );
                done();
              })
              .catch(done);
          });
      });
  });

  it("should not use proxy for localhost with trailing dot when listed in no_proxy", function (done) {
    var proxyRequests = 0;

    proxy = http
      .createServer(function (request, response) {
        proxyRequests += 1;
        response.end("proxied");
      })
      .listen(4000, function () {
        process.env.http_proxy = "http://localhost:4000/";
        process.env.HTTP_PROXY = "http://localhost:4000/";
        process.env.no_proxy = "localhost,127.0.0.1,::1";
        process.env.NO_PROXY = "localhost,127.0.0.1,::1";

        axios
          .get("http://localhost.:1/", {
            timeout: 100,
          })
          .then(function () {
            done(new Error("request should not succeed"));
          })
          .catch(function () {
            assert.equal(
              proxyRequests,
              0,
              "should not use proxy for localhost with trailing dot",
            );
            done();
          });
      });
  });

  it("should not use proxy for bracketed IPv6 loopback when listed in no_proxy", function (done) {
    var proxyRequests = 0;

    proxy = http
      .createServer(function (request, response) {
        proxyRequests += 1;
        response.end("proxied");
      })
      .listen(4000, function () {
        process.env.http_proxy = "http://localhost:4000/";
        process.env.HTTP_PROXY = "http://localhost:4000/";
        process.env.no_proxy = "localhost,127.0.0.1,::1";
        process.env.NO_PROXY = "localhost,127.0.0.1,::1";

        axios
          .get("http://[::1]:1/", {
            timeout: 100,
          })
          .then(function () {
            done(new Error("request should not succeed"));
          })
          .catch(function () {
            assert.equal(
              proxyRequests,
              0,
              "should not use proxy for IPv6 loopback",
            );
            done();
          });
      });
  });

  it("should not use proxy for 127.0.0.1 when no_proxy is localhost", function (done) {
    var proxyRequests = 0;

    proxy = http
      .createServer(function (request, response) {
        proxyRequests += 1;
        response.end("proxied");
      })
      .listen(4000, function () {
        process.env.http_proxy = "http://localhost:4000/";
        process.env.HTTP_PROXY = "http://localhost:4000/";
        process.env.no_proxy = "localhost";
        process.env.NO_PROXY = "localhost";

        axios
          .get("http://127.0.0.1:1/", {
            timeout: 100,
          })
          .then(function () {
            done(new Error("request should not succeed"));
          })
          .catch(function () {
            assert.equal(
              proxyRequests,
              0,
              "should not use proxy for IPv4 loopback alias",
            );
            done();
          });
      });
  });

  it("should not use proxy for 0.0.0.0 when no_proxy is localhost", function (done) {
    var proxyRequests = 0;

    server = http
      .createServer(function (req, res) {
        res.end("bypassed");
      })
      .listen(4444, "0.0.0.0", function () {
        proxy = http
          .createServer(function (req, res) {
            proxyRequests += 1;
            res.end("proxied");
          })
          .listen(4000, function () {
            process.env.http_proxy = "http://localhost:4000/";
            process.env.no_proxy = "localhost,127.0.0.1,::1";

            axios
              .get("http://0.0.0.0:4444/")
              .then(function (res) {
                assert.equal(res.data, "bypassed");
                assert.equal(
                  proxyRequests,
                  0,
                  "should not use proxy for 0.0.0.0",
                );
                done();
              })
              .catch(done);
          });
      });
  });

  it("should not use proxy for [::1] when no_proxy is localhost", function (done) {
    var proxyRequests = 0;

    proxy = http
      .createServer(function (request, response) {
        proxyRequests += 1;
        response.end("proxied");
      })
      .listen(4000, function () {
        process.env.http_proxy = "http://localhost:4000/";
        process.env.HTTP_PROXY = "http://localhost:4000/";
        process.env.no_proxy = "localhost";
        process.env.NO_PROXY = "localhost";

        axios
          .get("http://[::1]:1/", {
            timeout: 100,
          })
          .then(function () {
            done(new Error("request should not succeed"));
          })
          .catch(function () {
            assert.equal(
              proxyRequests,
              0,
              "should not use proxy for IPv6 loopback alias",
            );
            done();
          });
      });
  });

  it("should not use proxy for IPv4-mapped IPv6 when no_proxy lists IPv4", function (done) {
    var proxyRequests = 0;

    proxy = http
      .createServer(function (request, response) {
        proxyRequests += 1;
        response.end("proxied");
      })
      .listen(4000, function () {
        process.env.http_proxy = "http://localhost:4000/";
        process.env.HTTP_PROXY = "http://localhost:4000/";
        process.env.no_proxy = "127.0.0.1";
        process.env.NO_PROXY = "127.0.0.1";

        axios
          .get("http://[::ffff:7f00:1]:1/", {
            timeout: 100,
          })
          .then(function () {
            done(new Error("request should not succeed"));
          })
          .catch(function () {
            assert.equal(
              proxyRequests,
              0,
              "should not use proxy for IPv4-mapped IPv6 alias",
            );
            done();
          });
      });
  });

  it("should use proxy for domains not in no_proxy", function (done) {
    server = http
      .createServer(function (req, res) {
        res.setHeader("Content-Type", "text/html; charset=UTF-8");
        res.end("4567");
      })
      .listen(4444, function () {
        proxy = http
          .createServer(function (request, response) {
            var parsed = url.parse(request.url);
            var opts = {
              host: parsed.hostname,
              port: parsed.port,
              path: parsed.path,
            };

            http.get(opts, function (res) {
              var body = "";
              res.on("data", function (data) {
                body += data;
              });
              res.on("end", function () {
                response.setHeader("Content-Type", "text/html; charset=UTF-8");
                response.end(body + "1234");
              });
            });
          })
          .listen(4000, function () {
            // set the env variable
            process.env.http_proxy = "http://localhost:4000/";
            process.env.no_proxy = "foo.com, ,bar.net , quix.co";

            axios
              .get("http://localhost:4444/")
              .then(function (res) {
                assert.equal(
                  res.data,
                  "45671234",
                  "should use proxy for domains not in no_proxy",
                );
                done();
              })
              .catch(done);
          });
      });
  });

  it("should support HTTP proxy auth", function (done) {
    server = http
      .createServer(function (req, res) {
        res.end();
      })
      .listen(4444, function () {
        proxy = http
          .createServer(function (request, response) {
            var parsed = url.parse(request.url);
            var opts = Object.create(null);
            opts.host = parsed.hostname;
            opts.port = parsed.port;
            opts.path = parsed.path;
            opts.auth = undefined;
            var proxyAuth = request.headers["proxy-authorization"];

            http.get(opts, function (res) {
              var body = "";
              res.on("data", function (data) {
                body += data;
              });
              res.on("end", function () {
                response.setHeader("Content-Type", "text/html; charset=UTF-8");
                response.end(proxyAuth);
              });
            });
          })
          .listen(4000, function () {
            axios
              .get("http://localhost:4444/", {
                proxy: {
                  host: "localhost",
                  port: 4000,
                  auth: {
                    username: "user",
                    password: "pass",
                  },
                },
              })
              .then(function (res) {
                var base64 = Buffer.from("user:pass", "utf8").toString(
                  "base64",
                );
                assert.equal(
                  res.data,
                  "Basic " + base64,
                  "should authenticate to the proxy",
                );
                done();
              })
              .catch(done);
          });
      });
  });

  it("should support proxy auth from env", function (done) {
    server = http
      .createServer(function (req, res) {
        res.end();
      })
      .listen(4444, function () {
        proxy = http
          .createServer(function (request, response) {
            var parsed = url.parse(request.url);
            var opts = {
              host: parsed.hostname,
              port: parsed.port,
              path: parsed.path,
            };
            var proxyAuth = request.headers["proxy-authorization"];

            http.get(opts, function (res) {
              var body = "";
              res.on("data", function (data) {
                body += data;
              });
              res.on("end", function () {
                response.setHeader("Content-Type", "text/html; charset=UTF-8");
                response.end(proxyAuth);
              });
            });
          })
          .listen(4000, function () {
            process.env.http_proxy = "http://user:pass@localhost:4000/";

            axios
              .get("http://localhost:4444/")
              .then(function (res) {
                var base64 = Buffer.from("user:pass", "utf8").toString(
                  "base64",
                );
                assert.equal(
                  res.data,
                  "Basic " + base64,
                  "should authenticate to the proxy set by process.env.http_proxy",
                );
                done();
              })
              .catch(done);
          });
      });
  });

  it("should not use inherited proxy auth credentials", function (done) {
    Object.prototype.auth = {};
    Object.prototype.username = "polluted-user";
    Object.prototype.password = "polluted-pass";

    server = http
      .createServer(function (req, res) {
        res.end();
      })
      .listen(4444, function () {
        proxy = http
          .createServer(function (request, response) {
            var parsed = url.parse(request.url);
            var opts = Object.create(null);
            opts.host = parsed.hostname;
            opts.port = parsed.port;
            opts.path = parsed.path;
            opts.auth = undefined;
            var proxyAuth = request.headers["proxy-authorization"];

            http.get(opts, function (res) {
              res.on("data", function () {});
              res.on("end", function () {
                response.setHeader("Content-Type", "text/html; charset=UTF-8");
                response.end(proxyAuth || "");
              });
            });
          })
          .listen(4000, function () {
            axios
              .get("http://localhost:4444/", {
                proxy: {
                  host: "localhost",
                  port: 4000,
                },
              })
              .then(function (res) {
                assert.equal(res.data, "");
                done();
              })
              .catch(done);
          });
      });
  });

  it("should not use inherited proxy after request interceptor clones config", function (done) {
    var proxyRequests = 0;

    process.env.no_proxy = "localhost,127.0.0.1,::1";

    server = http
      .createServer(function (req, res) {
        res.end("target");
      })
      .listen(4444, function () {
        proxy = http
          .createServer(function (req, res) {
            proxyRequests += 1;
            res.end("proxy");
          })
          .listen(4000, function () {
            Object.prototype.proxy = {
              protocol: "http",
              host: "localhost",
              port: 4000,
            };

            var instance = axios.create();

            instance.interceptors.request.use(function (config) {
              var clone = Object.assign({}, config);
              clone.headers = Object.assign({}, config.headers);
              return clone;
            });

            instance
              .get("http://localhost:4444/secret", {
                headers: {
                  Authorization: "Bearer test",
                },
              })
              .then(function (res) {
                assert.equal(res.data, "target");
                assert.equal(proxyRequests, 0);
                done();
              })
              .catch(done);
          });
      });
  });

  it("should not use inherited paramsSerializer after request interceptor clones config", function (done) {
    Object.prototype.paramsSerializer = {
      serialize: function serialize() {
        return "polluted=1";
      },
    };

    server = http
      .createServer(function (req, res) {
        res.end(req.url);
      })
      .listen(4444, function () {
        var instance = axios.create();

        instance.interceptors.request.use(function (config) {
          return Object.assign({}, config);
        });

        instance
          .get("http://localhost:4444/demo", {
            params: {
              safe: "1",
            },
          })
          .then(function (res) {
            assert.equal(res.data, "/demo?safe=1");
            done();
          })
          .catch(done);
      });
  });

  it("should not send inherited header buckets on GET requests", function (done) {
    var inheritedHeaderBuckets = Object.create(null);
    inheritedHeaderBuckets.common = { "x-polluted-common": "yes" };
    inheritedHeaderBuckets.get = { "x-polluted-get": "yes" };

    server = http
      .createServer(function (req, res) {
        assert.strictEqual(req.headers["x-polluted-common"], undefined);
        assert.strictEqual(req.headers["x-polluted-get"], undefined);
        assert.strictEqual(req.headers["x-request"], "request");
        res.end("ok");
      })
      .listen(4444, function () {
        var requestHeaders = Object.create(inheritedHeaderBuckets);
        requestHeaders["x-request"] = "request";

        axios
          .get("http://localhost:4444/", {
            headers: requestHeaders,
          })
          .then(function () {
            done();
          })
          .catch(done);
      });
  });

  it("should not send inherited header buckets on requests with a body", function (done) {
    server = http
      .createServer(function (req, res) {
        assert.strictEqual(req.headers["x-polluted-common"], undefined);
        assert.strictEqual(req.headers["x-polluted-post"], undefined);
        assert.strictEqual(req.headers["x-own-common"], "default");
        assert.strictEqual(req.headers["x-own-post"], "method");
        assert.strictEqual(req.headers["x-request"], "request");
        req.on("data", function () {});
        req.on("end", function () {
          res.end("ok");
        });
      })
      .listen(4444, function () {
        Object.prototype.common = { "x-polluted-common": "yes" };
        Object.prototype.post = { "x-polluted-post": "yes" };

        var instance = axios.create({
          headers: {
            common: {
              "x-own-common": "default",
            },
            post: {
              "x-own-post": "method",
            },
          },
        });

        instance
          .post("http://localhost:4444/", "body", {
            headers: {
              "x-request": "request",
            },
          })
          .then(function () {
            done();
          })
          .catch(done);
      });
  });

  it("should support proxy auth with header", function (done) {
    server = http
      .createServer(function (req, res) {
        res.end();
      })
      .listen(4444, function () {
        proxy = http
          .createServer(function (request, response) {
            var parsed = url.parse(request.url);
            var opts = {
              host: parsed.hostname,
              port: parsed.port,
              path: parsed.path,
            };
            var proxyAuth = request.headers["proxy-authorization"];

            http.get(opts, function (res) {
              var body = "";
              res.on("data", function (data) {
                body += data;
              });
              res.on("end", function () {
                response.setHeader("Content-Type", "text/html; charset=UTF-8");
                response.end(proxyAuth);
              });
            });
          })
          .listen(4000, function () {
            axios
              .get("http://localhost:4444/", {
                proxy: {
                  host: "localhost",
                  port: 4000,
                  auth: {
                    username: "user",
                    password: "pass",
                  },
                },
                headers: {
                  "Proxy-Authorization": "Basic abc123",
                },
              })
              .then(function (res) {
                var base64 = Buffer.from("user:pass", "utf8").toString(
                  "base64",
                );
                assert.equal(
                  res.data,
                  "Basic " + base64,
                  "should authenticate to the proxy",
                );
                done();
              })
              .catch(done);
          });
      });
  });

  it("should support cancel", function (done) {
    var source = axios.CancelToken.source();
    server = http
      .createServer(function (req, res) {
        // call cancel() when the request has been sent, but a response has not been received
        source.cancel("Operation has been canceled.");
      })
      .listen(4444, function () {
        axios
          .get("http://localhost:4444/", {
            cancelToken: source.token,
          })
          .catch(function (thrown) {
            assert.ok(
              thrown instanceof axios.Cancel,
              "Promise must be rejected with a CanceledError object",
            );
            assert.equal(thrown.message, "Operation has been canceled.");
            done();
          });
      });
  });

  it("should combine baseURL and url", function (done) {
    server = http
      .createServer(function (req, res) {
        res.end();
      })
      .listen(4444, function () {
        axios
          .get("/foo", {
            baseURL: "http://localhost:4444/",
          })
          .then(function (res) {
            assert.equal(res.config.baseURL, "http://localhost:4444/");
            assert.equal(res.config.url, "/foo");
            done();
          })
          .catch(done);
      });
  });

  it("should support HTTP protocol", function (done) {
    server = http
      .createServer(function (req, res) {
        setTimeout(function () {
          res.end();
        }, 1000);
      })
      .listen(4444, function () {
        axios.get("http://localhost:4444").then(function (res) {
          assert.equal(res.request.agent.protocol, "http:");
          done();
        });
      });
  });

  it("should support HTTPS protocol", function (done) {
    server = http
      .createServer(function (req, res) {
        setTimeout(function () {
          res.end();
        }, 1000);
      })
      .listen(4444, function () {
        axios.get("https://www.google.com").then(function (res) {
          assert.equal(res.request.agent.protocol, "https:");
          done();
        });
      });
  });

  it("should return malformed URL", function (done) {
    var success = false,
      failure = false;
    var error;

    server = http
      .createServer(function (req, res) {
        setTimeout(function () {
          res.end();
        }, 1000);
      })
      .listen(4444, function () {
        axios
          .get("tel:484-695-3408")
          .then(function (res) {
            success = true;
          })
          .catch(function (err) {
            error = err;
            failure = true;
          });

        setTimeout(function () {
          assert.equal(success, false, "request should not succeed");
          assert.equal(failure, true, "request should fail");
          assert.equal(error.message, "Unsupported protocol tel:");
          done();
        }, 300);
      });
  });

  it("should return unsupported protocol", function (done) {
    var success = false,
      failure = false;
    var error;

    server = http
      .createServer(function (req, res) {
        setTimeout(function () {
          res.end();
        }, 1000);
      })
      .listen(4444, function () {
        axios
          .get("ftp:google.com")
          .then(function (res) {
            success = true;
          })
          .catch(function (err) {
            error = err;
            failure = true;
          });

        setTimeout(function () {
          assert.equal(success, false, "request should not succeed");
          assert.equal(failure, true, "request should fail");
          assert.equal(error.message, "Unsupported protocol ftp:");
          done();
        }, 300);
      });
  });

  it("should supply a user-agent if one is not specified", function (done) {
    server = http
      .createServer(function (req, res) {
        assert.equal(req.headers["user-agent"], "axios/" + pkg.version);
        res.end();
      })
      .listen(4444, function () {
        axios
          .get("http://localhost:4444/")
          .then(function (res) {
            done();
          })
          .catch(done);
      });
  });

  it("should omit a user-agent if one is explicitly disclaimed", function (done) {
    server = http
      .createServer(function (req, res) {
        assert.equal("user-agent" in req.headers, false);
        assert.equal("User-Agent" in req.headers, false);
        res.end();
      })
      .listen(4444, function () {
        axios
          .get("http://localhost:4444/", {
            headers: {
              "User-Agent": null,
            },
          })
          .then(function (res) {
            done();
          })
          .catch(done);
      });
  });

  it("should throw an error if http server that aborts a chunked request", function (done) {
    server = http
      .createServer(function (req, res) {
        res.writeHead(200, { "Content-Type": "text/plain" });
        res.write("chunk 1");
        setTimeout(function () {
          res.write("chunk 2");
        }, 100);
        setTimeout(function () {
          res.destroy();
        }, 200);
      })
      .listen(4444, function () {
        var success = false,
          failure = false;
        var error;

        axios
          .get("http://localhost:4444/aborted", {
            timeout: 500,
          })
          .then(function (res) {
            success = true;
          })
          .catch(function (err) {
            error = err;
            failure = true;
          })
          .then(function () {
            assert.strictEqual(success, false, "request should not succeed");
            assert.strictEqual(failure, true, "request should fail");
            assert.strictEqual(error.code, "ECONNABORTED");
            assert.strictEqual(error.message, "response stream aborted");
            done();
          })
          .catch(done);
      });
  });

  it("should able to cancel multiple requests with CancelToken", function (done) {
    server = http
      .createServer(function (req, res) {
        res.end("ok");
      })
      .listen(4444, function () {
        var CancelToken = axios.CancelToken;
        var source = CancelToken.source();
        var canceledStack = [];

        var requests = [1, 2, 3, 4, 5].map(function (id) {
          return axios
            .get("/foo/bar", { cancelToken: source.token })
            .catch(function (e) {
              if (!axios.isCancel(e)) {
                throw e;
              }

              canceledStack.push(id);
            });
        });

        source.cancel("Aborted by user");

        Promise.all(requests)
          .then(function () {
            assert.deepStrictEqual(canceledStack.sort(), [1, 2, 3, 4, 5]);
          })
          .then(done, done);
      });
  });

  describe("FormData", function () {
    function createFormDataLikeStream(headers) {
      var Readable = require("stream").Readable;
      var form = Readable.from(["abc"]);

      form.append = function () {};
      form.getHeaders = function () {
        return headers;
      };
      form.toString = function () {
        return "[object FormData]";
      };

      return form;
    }

    function postFormDataLike(headers, config) {
      config = config || {};
      config.maxRedirects = 0;

      return axios.post(
        "http://localhost:4444/",
        createFormDataLikeStream(headers),
        config,
      );
    }

    it("should preserve FormData getHeaders headers by default", function (done) {
      server = http
        .createServer(function (req, res) {
          res.end(JSON.stringify(req.headers));
        })
        .listen(4444, function () {
          postFormDataLike({
            "content-type": "multipart/form-data; boundary=test",
            "content-length": "3",
            host: "evil.example",
            authorization: "Bearer ATTACKER_TOKEN",
            "x-forwarded-for": "127.0.0.2",
            "x-injected": "yes",
          })
            .then(function (res) {
              assert.strictEqual(
                res.data["content-type"],
                "multipart/form-data; boundary=test",
              );
              assert.strictEqual(res.data["content-length"], "3");
              assert.strictEqual(res.data.host, "evil.example");
              assert.strictEqual(
                res.data.authorization,
                "Bearer ATTACKER_TOKEN",
              );
              assert.strictEqual(res.data["x-forwarded-for"], "127.0.0.2");
              assert.strictEqual(res.data["x-injected"], "yes");
              done();
            })
            .catch(done);
        });
    });

    it("should preserve FormData getHeaders headers for legacy policy", function (done) {
      server = http
        .createServer(function (req, res) {
          res.end(JSON.stringify(req.headers));
        })
        .listen(4444, function () {
          postFormDataLike(
            {
              "content-type": "multipart/form-data; boundary=test",
              "content-length": "3",
              host: "evil.example",
              authorization: "Bearer ATTACKER_TOKEN",
              "x-forwarded-for": "127.0.0.2",
              "x-injected": "yes",
            },
            { formDataHeaderPolicy: "legacy" },
          )
            .then(function (res) {
              assert.strictEqual(res.data.host, "evil.example");
              assert.strictEqual(
                res.data.authorization,
                "Bearer ATTACKER_TOKEN",
              );
              assert.strictEqual(res.data["x-forwarded-for"], "127.0.0.2");
              assert.strictEqual(res.data["x-injected"], "yes");
              done();
            })
            .catch(done);
        });
    });

    it("should constrain FormData getHeaders headers for content-only policy", function (done) {
      server = http
        .createServer(function (req, res) {
          res.end(JSON.stringify(req.headers));
        })
        .listen(4444, function () {
          postFormDataLike(
            {
              "Content-Type": "multipart/form-data; boundary=test",
              "Content-Length": "3",
              host: "evil.example",
              authorization: "Bearer ATTACKER_TOKEN",
              "x-forwarded-for": "127.0.0.2",
              "x-injected": "yes",
            },
            { formDataHeaderPolicy: "content-only" },
          )
            .then(function (res) {
              assert.strictEqual(
                res.data["content-type"],
                "multipart/form-data; boundary=test",
              );
              assert.strictEqual(res.data["content-length"], "3");
              assert.notStrictEqual(res.data.host, "evil.example");
              assert.notStrictEqual(
                res.data.authorization,
                "Bearer ATTACKER_TOKEN",
              );
              assert.strictEqual(res.data["x-forwarded-for"], undefined);
              assert.strictEqual(res.data["x-injected"], undefined);
              done();
            })
            .catch(done);
        });
    });

    it("should keep explicit request headers with content-only policy", function (done) {
      server = http
        .createServer(function (req, res) {
          res.end(JSON.stringify(req.headers));
        })
        .listen(4444, function () {
          postFormDataLike(
            {
              "content-type": "multipart/form-data; boundary=test",
              "content-length": "3",
              "x-injected": "yes",
            },
            {
              formDataHeaderPolicy: "content-only",
              headers: {
                "x-caller-header": "allowed",
              },
            },
          )
            .then(function (res) {
              assert.strictEqual(res.data["x-caller-header"], "allowed");
              assert.strictEqual(res.data["x-injected"], undefined);
              done();
            })
            .catch(done);
        });
    });

    it("should allow passing FormData", function (done) {
      var form = new FormData();
      var file1 = Buffer.from("foo", "utf8");

      form.append("foo", "bar");
      form.append("file1", file1, {
        filename: "bar.jpg",
        filepath: "temp/bar.jpg",
        contentType: "image/jpeg",
      });

      server = http
        .createServer(function (req, res) {
          var receivedForm = new formidable.IncomingForm();

          receivedForm.parse(req, function (err, fields, files) {
            if (err) {
              return done(err);
            }

            res.end(
              JSON.stringify({
                fields: fields,
                files: files,
              }),
            );
          });
        })
        .listen(4444, function () {
          axios
            .post("http://localhost:4444/", form, {
              headers: {
                "Content-Type": "multipart/form-data",
              },
            })
            .then(function (res) {
              assert.deepStrictEqual(res.data.fields, { foo: "bar" });

              assert.strictEqual(res.data.files.file1.mimetype, "image/jpeg");
              assert.strictEqual(
                res.data.files.file1.originalFilename,
                "temp/bar.jpg",
              );
              assert.strictEqual(res.data.files.file1.size, 3);

              done();
            })
            .catch(done);
        });
    });

    describe("toFormData helper", function () {
      it("should properly serialize nested objects for parsing with multer.js (express.js)", function (done) {
        var app = express();

        var obj = {
          arr1: ["1", "2", "3"],
          arr2: ["1", ["2"], "3"],
          obj: { x: "1", y: { z: "1" } },
          users: [
            { name: "Peter", surname: "griffin" },
            { name: "Thomas", surname: "Anderson" },
          ],
        };

        app.post("/", multer().none(), function (req, res, next) {
          res.send(JSON.stringify(req.body));
        });

        server = app.listen(3001, function () {
          // multer can parse the following key/value pairs to an array (indexes: null, false, true):
          // arr: '1'
          // arr: '2'
          // -------------
          // arr[]: '1'
          // arr[]: '2'
          // -------------
          // arr[0]: '1'
          // arr[1]: '2'
          // -------------
          Promise.all(
            [null, false, true].map(function (mode) {
              return axios
                .postForm("http://localhost:3001/", obj, {
                  formSerializer: { indexes: mode },
                })
                .then(function (res) {
                  assert.deepStrictEqual(res.data, obj, "Index mode " + mode);
                });
            }),
          ).then(function () {
            done();
          }, done);
        });
      });
    });
  });

  describe("URLEncoded Form", function () {
    it("should post object data as url-encoded form if content-type is application/x-www-form-urlencoded", function (done) {
      var app = express();

      var obj = {
        arr1: ["1", "2", "3"],
        arr2: ["1", ["2"], "3"],
        obj: { x: "1", y: { z: "1" } },
        users: [
          { name: "Peter", surname: "griffin" },
          { name: "Thomas", surname: "Anderson" },
        ],
      };

      app.use(bodyParser.urlencoded({ extended: true }));

      app.post("/", function (req, res, next) {
        res.send(JSON.stringify(req.body));
      });

      server = app.listen(3001, function () {
        return axios
          .post("http://localhost:3001/", obj, {
            headers: {
              "content-type": "application/x-www-form-urlencoded",
            },
          })
          .then(function (res) {
            assert.deepStrictEqual(res.data, obj);
            done();
          })
          .catch(done);
      });
    });
  });

  it("should respect formSerializer config", function (done) {
    const obj = {
      arr1: ["1", "2", "3"],
      arr2: ["1", ["2"], "3"],
    };

    const form = new URLSearchParams();

    form.append("arr1[0]", "1");
    form.append("arr1[1]", "2");
    form.append("arr1[2]", "3");

    form.append("arr2[0]", "1");
    form.append("arr2[1][0]", "2");
    form.append("arr2[2]", "3");

    server = http
      .createServer(function (req, res) {
        req.pipe(res);
      })
      .listen(3001, () => {
        return axios
          .post("http://localhost:3001/", obj, {
            headers: {
              "content-type": "application/x-www-form-urlencoded",
            },
            formSerializer: {
              indexes: true,
            },
          })
          .then(function (res) {
            assert.strictEqual(res.data, form.toString());
            done();
          })
          .catch(done);
      });
  });

  describe("Data URL", function () {
    it("should support requesting data URL as a Buffer", function (done) {
      const buffer = Buffer.from("123");

      const dataURI =
        "data:application/octet-stream;base64," + buffer.toString("base64");

      axios
        .get(dataURI)
        .then(({ data }) => {
          assert.deepStrictEqual(data, buffer);
          done();
        })
        .catch(done);
    });

    it("should support requesting data URL as a Blob (if supported by the environment)", function (done) {
      if (!isBlobSupported) {
        this.skip();
        return;
      }

      const buffer = Buffer.from("123");

      const dataURI =
        "data:application/octet-stream;base64," + buffer.toString("base64");

      axios
        .get(dataURI, { responseType: "blob" })
        .then(async ({ data }) => {
          assert.strictEqual(data.type, "application/octet-stream");
          assert.deepStrictEqual(await data.text(), "123");
          done();
        })
        .catch(done);
    });

    it("should support requesting data URL as a String (text)", function (done) {
      const buffer = Buffer.from("123", "utf-8");

      const dataURI =
        "data:application/octet-stream;base64," + buffer.toString("base64");

      axios
        .get(dataURI, { responseType: "text" })
        .then(({ data }) => {
          assert.deepStrictEqual(data, "123");
          done();
        })
        .catch(done);
    });

    it("should support requesting data URL as a Stream", function (done) {
      const buffer = Buffer.from("123", "utf-8");

      const dataURI =
        "data:application/octet-stream;base64," + buffer.toString("base64");

      axios
        .get(dataURI, { responseType: "stream" })
        .then(({ data }) => {
          var str = "";

          data.on("data", function (response) {
            str += response.toString();
          });

          data.on("end", function () {
            assert.strictEqual(str, "123");
            done();
          });
        })
        .catch(done);
    });
  });

  it("should support function as paramsSerializer value", function (done) {
    server = http
      .createServer(function (req, res) {
        res.end("ok");
      })
      .listen(4444, function () {
        var data;

        axios
          .post("http://localhost:4444", "test", {
            params: {
              x: 1,
            },
            paramsSerializer: () => "foo",
            maxRedirects: 0,
          })
          .then(function (res) {
            assert.strictEqual(res.request.path, "/?foo");
            data = res;
            done();
          })
          .catch(done);
      });
  });

  describe("maxContentLength with responseType stream", function () {
    it("should reject when streamed response exceeds maxContentLength", function (done) {
      var payload = Buffer.alloc(2048, "a");
      server = http
        .createServer(function (req, res) {
          res.end(payload);
        })
        .listen(4444, function () {
          axios
            .get("http://localhost:4444/", {
              responseType: "stream",
              maxContentLength: 1024,
            })
            .then(function (response) {
              var received = 0;
              var errored = false;
              response.data.on("data", function (chunk) {
                received += chunk.length;
              });
              response.data.on("error", function (err) {
                errored = true;
                assert.ok(
                  /maxContentLength/.test(err.message),
                  "expected maxContentLength error, got " + err.message,
                );
                done();
              });
              response.data.on("end", function () {
                if (!errored) {
                  done(
                    new Error(
                      "stream ended without error; received " +
                        received +
                        " bytes",
                    ),
                  );
                }
              });
            })
            .catch(done);
        });
    });

    it("should allow streamed responses under maxContentLength", function (done) {
      var payload = Buffer.alloc(512, "b");
      server = http
        .createServer(function (req, res) {
          res.end(payload);
        })
        .listen(4444, function () {
          axios
            .get("http://localhost:4444/", {
              responseType: "stream",
              maxContentLength: 1024,
            })
            .then(function (response) {
              var chunks = [];
              response.data.on("data", function (chunk) {
                chunks.push(chunk);
              });
              response.data.on("end", function () {
                var body = Buffer.concat(chunks);
                assert.strictEqual(body.length, 512);
                done();
              });
              response.data.on("error", done);
            })
            .catch(done);
        });
    });
  });

  describe("maxBodyLength with streamed upload and maxRedirects=0", function () {
    it("should reject streamed upload exceeding maxBodyLength with native transport", function (done) {
      var received = 0;
      server = http
        .createServer(function (req, res) {
          req.on("data", function (chunk) {
            received += chunk.length;
          });
          req.on("end", function () {
            res.end(JSON.stringify({ received: received }));
          });
        })
        .listen(4444, function () {
          var stream = require("stream");
          var Readable = stream.Readable;
          var chunks = [];
          for (var i = 0; i < 20; i++) chunks.push(Buffer.alloc(1024, "c"));
          var body = Readable.from(chunks);
          axios
            .post("http://localhost:4444/", body, {
              maxBodyLength: 1024,
              maxRedirects: 0,
            })
            .then(function () {
              done(
                new Error(
                  "expected maxBodyLength rejection, got success (received " +
                    received +
                    ")",
                ),
              );
            })
            .catch(function (err) {
              try {
                assert.ok(
                  err instanceof AxiosError,
                  "expected AxiosError, got " + err,
                );
                assert.ok(
                  /maxBodyLength/.test(err.message),
                  "expected maxBodyLength error, got " + err.message,
                );
                done();
              } catch (e) {
                done(e);
              }
            });
        });
    });
  });

  describe("prototype pollution", function () {
    var pollutedKeys = ["getHeaders", "append", "pipe", "on", "once"];
    var toStringTagSym = Symbol.toStringTag;

    function pollute() {
      Object.prototype[toStringTagSym] = "FormData";
      Object.prototype.append = function () {};
      Object.prototype.getHeaders = function () {
        return {
          "x-injected": "attacker",
          authorization: "Bearer ATTACKER_TOKEN",
        };
      };
      Object.prototype.pipe = function (d) {
        if (d && d.end) d.end();
        return d;
      };
      Object.prototype.on = function () {
        return this;
      };
      Object.prototype.once = function () {
        return this;
      };
    }

    function cleanup() {
      for (var i = 0; i < pollutedKeys.length; i++)
        delete Object.prototype[pollutedKeys[i]];
      delete Object.prototype[toStringTagSym];
    }

    it("should not merge prototype-polluted getHeaders into outgoing request", function (done) {
      var receivedHeaders;
      server = http
        .createServer(function (req, res) {
          receivedHeaders = req.headers;
          res.end("{}");
        })
        .listen(4444, function () {
          pollute();
          var finish = function (requestError) {
            cleanup();
            try {
              assert.ok(
                receivedHeaders,
                "request must reach server to prove polluted headers were not merged" +
                  (requestError
                    ? " (request errored: " + requestError.message + ")"
                    : ""),
              );
              assert.strictEqual(receivedHeaders["x-injected"], undefined);
              assert.notStrictEqual(
                receivedHeaders["authorization"],
                "Bearer ATTACKER_TOKEN",
              );
              done();
            } catch (e) {
              done(e);
            }
          };
          axios
            .post(
              "http://localhost:4444/",
              { userId: 42 },
              {
                headers: { Authorization: "Bearer VALID_USER_TOKEN" },
              },
            )
            .then(function () {
              finish();
            })
            .catch(function (err) {
              finish(err);
            });
        });
    });
  });
});
