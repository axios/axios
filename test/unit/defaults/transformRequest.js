'use strict';

var assert = require('assert');
var http = require('http');
var MessageChannel = require('worker_threads').MessageChannel;
var axios = require('../../../index');
var defaults = require('../../../lib/defaults');

var transformRequest = defaults.transformRequest[0];

function fill(buffer) {
  new Uint8Array(buffer).set([1, 2, 3, 4]);
  return buffer;
}

function detach(buffer) {
  var channel = new MessageChannel();
  channel.port1.postMessage(buffer, [buffer]);
  channel.port1.close();
}

describe('transformRequest', function () {
  describe('ArrayBuffer views', function () {
    var buffer = fill(new ArrayBuffer(4));
    var shared = fill(new SharedArrayBuffer(4));

    [
      ['Uint8Array subarray', new Uint8Array(buffer).subarray(1, 3), [2, 3]],
      ['Uint16Array', new Uint16Array(buffer, 2, 1), [3, 4]],
      ['DataView', new DataView(buffer, 1, 2), [2, 3]],
      ['empty view', new Uint8Array(buffer, 2, 0), []],
      ['partial shared view', new Uint8Array(shared, 1, 2), [2, 3]],
      ['full shared view', new Uint8Array(shared), [1, 2, 3, 4]]
    ].forEach(function (item) {
      it('should serialize only the selected bytes: ' + item[0], function () {
        var result = transformRequest(item[1], {});
        assert.ok(result instanceof ArrayBuffer);
        assert.deepStrictEqual(Array.from(new Uint8Array(result)), item[2]);
      });
    });

    it('should reuse the buffer of a full-length view', function () {
      assert.strictEqual(transformRequest(new Uint8Array(buffer), {}), buffer);
    });

    [Uint8Array, DataView].forEach(function (View) {
      it('should pass on the empty buffer of a detached ' + View.name, function () {
        var detached = new ArrayBuffer(4);
        var view = new View(detached, 1, 2);
        detach(detached);

        assert.strictEqual(transformRequest(view, {}), detached);
        assert.strictEqual(detached.byteLength, 0);
      });
    });

    it('should send only the selected bytes over HTTP', function (done) {
      var server = http.createServer(function (req, res) {
        req.pipe(res);
      }).listen(0, '127.0.0.1', function () {
        axios.post('http://127.0.0.1:' + server.address().port + '/', new DataView(buffer, 1, 2), {
          proxy: false,
          responseType: 'arraybuffer'
        }).then(function (res) {
          assert.deepStrictEqual(Array.from(res.data), [2, 3]);
        }).then(function () {
          server.close(done);
        }, function (error) {
          server.close(function () {
            done(error);
          });
        });
      });
    });
  });
});
