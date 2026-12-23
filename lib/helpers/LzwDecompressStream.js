'use strict';

import stream from 'stream';
import AxiosError from '../core/AxiosError.js';

const $state = Symbol('state');

const MAGIC_0 = 0x1f;
const MAGIC_1 = 0x9d;
const HEADER_LENGTH = 3;
const BLOCK_MODE = 0x80;
const MAX_BITS_MASK = 0x1f;
const INIT_BITS = 9;
const MAX_BITS = 16;
const CLEAR = 256;

// output is pushed in slices of about this size so a small, highly
// compressible body cannot build one huge buffer before downstream limits
// such as maxContentLength get a chance to stop the stream
const OUTPUT_SLICE = 64 * 1024;

function corrupt(message) {
  return new AxiosError(message, AxiosError.ERR_BAD_RESPONSE);
}

/**
 * Decodes the LZW format written by Unix `compress` (the `compress` HTTP
 * content coding, RFC 9110 section 8.4.1.1).
 *
 * A body that does not start with the LZW magic bytes is handed to the stream
 * returned by `options.fallback()`, when given, so servers that label a gzip or
 * zlib body as `compress` keep working. Without a fallback such a body is an
 * error.
 */
class LzwDecompressStream extends stream.Transform {
  constructor(options = {}) {
    const { fallback, ...streamOptions } = options;
    super(streamOptions);

    this[$state] = {
      fallback,
      inner: null,
      innerEnded: false,
      flushCallback: null,
      resume: null,
      // header bytes seen so far
      head: null,
      decoding: false,
      // decoder state
      maxBits: 0,
      blockMode: false,
      maxMaxCode: 0,
      bits: INIT_BITS,
      maxCode: (1 << INIT_BITS) - 1,
      freeEnt: 0,
      oldCode: -1,
      finChar: 0,
      prefix: null,
      suffix: null,
      stack: null,
      out: null,
      // unread input and the bit position in it
      input: null,
      bitPos: 0,
      // bits read since the last code size change, for group alignment
      groupBits: 0,
      // bits still to skip that have not arrived yet
      skipBits: 0,
    };
  }

  _transform(chunk, encoding, callback) {
    const state = this[$state];

    if (state.inner) {
      return this._writeInner(chunk, callback);
    }

    if (state.decoding) {
      state.input = state.input ? Buffer.concat([state.input, chunk]) : chunk;
      return this._decode(callback);
    }

    // collect the three header bytes
    const head = state.head ? Buffer.concat([state.head, chunk]) : chunk;

    if (head.length === 0) {
      return callback();
    }

    if (head[0] !== MAGIC_0 || (head.length >= 2 && head[1] !== MAGIC_1)) {
      return this._startFallback(head, callback);
    }
    if (head.length < HEADER_LENGTH) {
      state.head = Buffer.from(head);
      return callback();
    }

    state.head = null;

    const flags = head[2];
    const maxBits = flags & MAX_BITS_MASK;

    if (maxBits < INIT_BITS || maxBits > MAX_BITS) {
      return callback(
        corrupt('LZW data uses an unsupported maximum code size of ' + maxBits + ' bits')
      );
    }

    state.decoding = true;
    state.maxBits = maxBits;
    state.blockMode = (flags & BLOCK_MODE) !== 0;
    state.maxMaxCode = 1 << maxBits;
    state.freeEnt = state.blockMode ? CLEAR + 1 : CLEAR;
    state.prefix = new Uint16Array(state.maxMaxCode);
    state.suffix = new Uint8Array(state.maxMaxCode);
    state.stack = new Uint8Array(state.maxMaxCode);
    state.out = Buffer.allocUnsafe(OUTPUT_SLICE + state.maxMaxCode);
    for (let i = 0; i < CLEAR; i++) {
      state.suffix[i] = i;
    }
    state.input = head.subarray(HEADER_LENGTH);

    this._decode(callback);
  }

  _flush(callback) {
    const state = this[$state];

    if (state.inner) {
      if (state.innerEnded) {
        return callback();
      }
      state.flushCallback = callback;
      state.inner.end();
      return;
    }

    if (state.head) {
      // the body ended inside the magic bytes or the flags byte: let the
      // fallback decide, as it would have without this stream
      const head = state.head;
      state.head = null;
      if (typeof state.fallback !== 'function') {
        return callback(corrupt('LZW data ended before its header was complete'));
      }
      return this._startFallback(head, (err) => (err ? callback(err) : this._flush(callback)));
    }

    // leftover bits shorter than one code are padding
    callback();
  }

  _read(size) {
    const state = this[$state];

    if (state.inner && state.inner.isPaused()) {
      state.inner.resume();
    }

    if (state.resume) {
      const resume = state.resume;
      state.resume = null;
      return resume();
    }

    return super._read(size);
  }

  _destroy(err, callback) {
    const state = this[$state];
    if (state.inner) {
      state.inner.destroy();
    }
    state.input = null;
    state.prefix = state.suffix = state.stack = state.out = null;
    state.resume = null;
    callback(err);
  }

  _startFallback(chunk, callback) {
    const state = this[$state];
    state.head = null;

    if (typeof state.fallback !== 'function') {
      return callback(corrupt('Response is not LZW data'));
    }

    const inner = (state.inner = state.fallback());

    inner.on('data', (data) => {
      if (!this.push(data)) {
        inner.pause();
      }
    });
    inner.on('error', (err) => this.destroy(err));
    inner.once('end', () => {
      state.innerEnded = true;
      const flushCallback = state.flushCallback;
      if (flushCallback) {
        state.flushCallback = null;
        flushCallback();
      }
    });

    this._writeInner(chunk, callback);
  }

  _writeInner(chunk, callback) {
    const inner = this[$state].inner;
    if (inner.write(chunk)) {
      callback();
    } else {
      inner.once('drain', () => callback());
    }
  }

  _decode(callback) {
    const state = this[$state];
    const { prefix, suffix, stack, out, blockMode, maxBits, maxMaxCode } = state;

    let input = state.input;
    let bitPos = state.bitPos;
    let bits = state.bits;
    let maxCode = state.maxCode;
    let freeEnt = state.freeEnt;
    let oldCode = state.oldCode;
    let finChar = state.finChar;
    let groupBits = state.groupBits;
    let skipBits = state.skipBits;

    let outPos = 0;
    let error = null;

    // `compress` writes codes in groups of `bits` bytes, and after a code size
    // change or a CLEAR code it skips to the end of the current group
    const alignGroup = () => {
      const groupSize = bits << 3;
      const rest = groupBits % groupSize;
      if (rest !== 0) {
        skipBits += groupSize - rest;
      }
      groupBits = 0;
    };

    const totalBits = input.length << 3;

    for (;;) {
      if (skipBits !== 0) {
        const skip = Math.min(skipBits, totalBits - bitPos);
        bitPos += skip;
        skipBits -= skip;
        if (skipBits !== 0) {
          break;
        }
      }

      if (freeEnt > maxCode) {
        alignGroup();
        bits++;
        maxCode = bits === maxBits ? maxMaxCode : (1 << bits) - 1;
        continue;
      }

      if (totalBits - bitPos < bits) {
        break;
      }

      // codes are packed least significant bit first
      const byte = bitPos >> 3;
      const word = input[byte] | (input[byte + 1] << 8) | (input[byte + 2] << 16);
      let code = (word >>> (bitPos & 7)) & ((1 << bits) - 1);
      bitPos += bits;
      groupBits += bits;

      if (oldCode === -1) {
        if (code >= CLEAR) {
          error = corrupt('LZW data is corrupt');
          break;
        }
        oldCode = finChar = code;
        out[outPos++] = code;
      } else if (code === CLEAR && blockMode) {
        alignGroup();
        bits = INIT_BITS;
        maxCode = (1 << INIT_BITS) - 1;
        freeEnt = CLEAR + 1;
        oldCode = -1;
      } else {
        const inCode = code;
        let top = stack.length;

        if (code >= freeEnt) {
          // the code being defined by this step (the KwKwK case)
          if (code > freeEnt) {
            error = corrupt('LZW data is corrupt');
            break;
          }
          stack[--top] = finChar;
          code = oldCode;
        }

        while (code >= CLEAR) {
          stack[--top] = suffix[code];
          code = prefix[code];
        }
        finChar = code;
        stack[--top] = finChar;

        out.set(stack.subarray(top), outPos);
        outPos += stack.length - top;

        if (freeEnt < maxMaxCode) {
          prefix[freeEnt] = oldCode;
          suffix[freeEnt] = finChar;
          freeEnt++;
        }

        oldCode = inCode;
      }

      if (outPos >= OUTPUT_SLICE) {
        break;
      }
    }

    // keep only the bytes that still hold unread bits
    const consumed = bitPos >> 3;
    state.input = consumed >= input.length ? null : input.subarray(consumed);
    state.bitPos = bitPos & 7;
    state.bits = bits;
    state.maxCode = maxCode;
    state.freeEnt = freeEnt;
    state.oldCode = oldCode;
    state.finChar = finChar;
    state.groupBits = groupBits;
    state.skipBits = skipBits;

    if (error) {
      return callback(error);
    }

    const more = outPos >= OUTPUT_SLICE;
    const accepted = outPos === 0 || this.push(Buffer.from(out.subarray(0, outPos)));

    if (!more) {
      return callback();
    }

    const resume = () => {
      if (!this.destroyed) {
        state.input ? this._decode(callback) : callback();
      }
    };

    if (accepted) {
      setImmediate(resume);
    } else {
      state.resume = resume;
    }
  }
}

export default LzwDecompressStream;
