'use strict';

import stream from 'stream';

const $pending = Symbol('pending');

// RFC 1950: the CMF byte carries compression method 8 (deflate) in its low
// nibble and a 0-7 window size (CINFO) in its high nibble, so valid values are
// 0x08, 0x18, ..., 0x78, and CMF * 256 + FLG must be a multiple of 31 (FCHECK).
// zlib writes 0x18-0x68 for windowBits 9-14, so checking only for 0x78 misses
// those streams.
//
// A raw deflate stream can only pass this check if it opens with a stored
// block whose padding bits are not zero (a low nibble of 8 means BFINAL=0,
// BTYPE=00 and padding bit 3 set). Conforming encoders write zero padding, so
// this check does not misclassify raw deflate they produce.
function hasZlibHeader(chunk) {
  const cmf = chunk[0];
  return (cmf & 0x0f) === 8 && cmf <= 0x78 && (cmf * 256 + chunk[1]) % 31 === 0;
}

function zlibHeader() {
  const header = Buffer.alloc(2);
  header[0] = 120; // Hex: 78
  header[1] = 156; // Hex: 9C
  return header;
}

class ZlibHeaderTransformStream extends stream.Transform {
  __transform(chunk, encoding, callback) {
    this.push(chunk);
    callback();
  }

  _transform(chunk, encoding, callback) {
    const pending = this[$pending];
    if (pending) {
      this[$pending] = null;
      chunk = chunk.length ? Buffer.concat([pending, chunk]) : pending;
    }

    if (chunk.length === 0) {
      return callback();
    }

    // the header check needs two bytes, so hold a lone first byte until the
    // next chunk arrives; copy it so a view into a larger buffer does not keep
    // that buffer alive while the stream waits
    if (chunk.length < 2) {
      this[$pending] = Buffer.from(chunk);
      return callback();
    }

    this._transform = this.__transform;

    // Add Default Compression headers if no zlib headers are present
    if (!hasZlibHeader(chunk)) {
      this.push(zlibHeader());
    }

    this.__transform(chunk, encoding, callback);
  }

  _flush(callback) {
    const pending = this[$pending];
    if (pending) {
      // a body that ended after a single byte cannot carry a zlib header
      this[$pending] = null;
      this.push(zlibHeader());
      this.push(pending);
    }
    callback();
  }
}

export default ZlibHeaderTransformStream;
