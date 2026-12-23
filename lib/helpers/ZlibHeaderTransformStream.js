'use strict';

import stream from 'stream';

class ZlibHeaderTransformStream extends stream.Transform {
  __transform(chunk, encoding, callback) {
    this.push(chunk);
    callback();
  }

  _transform(chunk, encoding, callback) {
    if (chunk.length !== 0) {
      this._transform = this.__transform;

      // Add Default Compression headers if no zlib headers are present.
      // A gzip body (first byte 0x1f) is left as is so unzip detects it:
      // 0x1f is neither a zlib CMF byte (method 15) nor the start of a raw
      // deflate block (its block type would be the reserved 11).
      if (chunk[0] !== 120 && chunk[0] !== 0x1f) {
        // Hex: 78
        const header = Buffer.alloc(2);
        header[0] = 120; // Hex: 78
        header[1] = 156; // Hex: 9C
        this.push(header, encoding);
      }
    }

    this.__transform(chunk, encoding, callback);
  }
}

export default ZlibHeaderTransformStream;
