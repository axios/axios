// Reference encoder for the LZW format written by Unix `compress` (`.Z`), used
// to build test bodies for the `compress` content coding. Its output is
// checked against `compress`, `uncompress` and `gzip -d` in
// tests/unit/helpers/LzwDecompressStream.test.js where those tools exist.

const CLEAR = 256;
const INIT_BITS = 9;

/**
 * @param {Buffer|string} input
 * @param {object} [options]
 * @param {number} [options.maxBits=16] maximum code size, 9-16
 * @param {boolean} [options.blockMode=true] whether CLEAR codes are allowed
 * @param {number} [options.clearEvery=0] emit a CLEAR code after this many codes
 * @returns {Buffer}
 */
export function lzwCompress(input, { maxBits = 16, blockMode = true, clearEvery = 0 } = {}) {
  const data = Buffer.isBuffer(input) ? input : Buffer.from(input);
  const maxMaxCode = 1 << maxBits;
  const firstFree = blockMode ? CLEAR + 1 : CLEAR;

  const bytes = [0x1f, 0x9d, maxBits | (blockMode ? 0x80 : 0)];
  let acc = 0;
  let accBits = 0;
  let groupBits = 0;

  let bits = INIT_BITS;
  let maxCode = (1 << INIT_BITS) - 1;
  let dict = new Map();
  let freeEnt = firstFree;
  // codes written since the last reset, to mirror when the decoder grows
  let codesSinceReset = 0;

  const writeBits = (value, count) => {
    acc |= value << accBits;
    accBits += count;
    groupBits += count;
    while (accBits >= 8) {
      bytes.push(acc & 0xff);
      acc >>>= 8;
      accBits -= 8;
    }
  };

  const pad = () => {
    const groupSize = bits << 3;
    const rest = groupBits % groupSize;
    if (rest !== 0) {
      let skip = groupSize - rest;
      while (skip > 0) {
        const n = Math.min(skip, 8);
        writeBits(0, n);
        skip -= n;
      }
    }
    groupBits = 0;
  };

  const emit = (code) => {
    // the decoder adds its first entry after the second code it reads
    const decoderFree = Math.min(firstFree + Math.max(0, codesSinceReset - 1), maxMaxCode);
    if (decoderFree > maxCode) {
      pad();
      bits++;
      maxCode = bits === maxBits ? maxMaxCode : (1 << bits) - 1;
    }
    writeBits(code, bits);
    codesSinceReset++;
  };

  const clear = () => {
    emit(CLEAR);
    pad();
    bits = INIT_BITS;
    maxCode = (1 << INIT_BITS) - 1;
    dict = new Map();
    freeEnt = firstFree;
    codesSinceReset = 0;
  };

  if (data.length) {
    let w = data[0];
    let emitted = 0;
    for (let i = 1; i < data.length; i++) {
      const c = data[i];
      const key = w * 256 + c;
      const next = dict.get(key);
      if (next !== undefined) {
        w = next;
        continue;
      }
      emit(w);
      emitted++;
      if (freeEnt < maxMaxCode) {
        dict.set(key, freeEnt++);
      }
      if (blockMode && clearEvery && emitted % clearEvery === 0) {
        clear();
      }
      w = c;
    }
    emit(w);
  }

  if (accBits > 0) {
    bytes.push(acc & 0xff);
  }

  return Buffer.from(bytes);
}
