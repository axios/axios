import { describe, it, expect } from 'vitest';
import zlib from 'zlib';
import ZlibHeaderTransformStream from '../../../lib/helpers/ZlibHeaderTransformStream.js';

const collect = (stream, chunks) =>
  new Promise((resolve, reject) => {
    const out = [];
    stream.on('data', (chunk) => out.push(chunk));
    stream.on('end', () => resolve(Buffer.concat(out)));
    stream.on('error', reject);
    for (const chunk of chunks) {
      stream.write(chunk);
    }
    stream.end();
  });

const ZLIB_HEADER = Buffer.from([0x78, 0x9c]);

// the adapter decodes with finishFlush: Z_SYNC_FLUSH, which tolerates the
// missing adler trailer on streams the helper prepends a header to
const unzip = (buf) =>
  new Promise((resolve, reject) => {
    const u = zlib.createUnzip({
      flush: zlib.constants.Z_SYNC_FLUSH,
      finishFlush: zlib.constants.Z_SYNC_FLUSH,
    });
    const out = [];
    u.on('data', (c) => out.push(c));
    u.on('end', () => resolve(Buffer.concat(out)));
    u.on('error', reject);
    u.end(buf);
  });

const adler32 = (buf) => {
  let a = 1;
  let b = 0;
  for (const byte of buf) {
    a = (a + byte) % 65521;
    b = (b + a) % 65521;
  }
  const out = Buffer.alloc(4);
  out.writeUInt32BE(((b << 16) | a) >>> 0);
  return out;
};

const TEXT = 'hello world '.repeat(50);
const WINDOW_BITS = [9, 10, 11, 12, 13, 14, 15];
const LEVELS = [0, 1, 6, 9];

describe('ZlibHeaderTransformStream', () => {
  describe.each(WINDOW_BITS)('windowBits %i', (windowBits) => {
    it.each(LEVELS)('passes a zlib stream at level %i through unchanged', async (level) => {
      const body = zlib.deflateSync(TEXT, { windowBits, level });
      const out = await collect(new ZlibHeaderTransformStream(), [body]);
      expect(out).toEqual(body);
      expect((await unzip(out)).toString()).toBe(TEXT);
    });

    it.each(LEVELS)('prepends a zlib header to a raw stream at level %i', async (level) => {
      const body = zlib.deflateRawSync(TEXT, { windowBits, level });
      const out = await collect(new ZlibHeaderTransformStream(), [body]);
      expect(out).toEqual(Buffer.concat([ZLIB_HEADER, body]));
      expect((await unzip(out)).toString()).toBe(TEXT);
    });
  });

  it('detects a zlib stream whose header arrives split after one byte', async () => {
    const body = zlib.deflateSync(TEXT, { windowBits: 9 });
    const out = await collect(new ZlibHeaderTransformStream(), [
      body.subarray(0, 1),
      body.subarray(1),
    ]);
    expect(out).toEqual(body);
    expect((await unzip(out)).toString()).toBe(TEXT);
  });

  it('detects a raw stream whose first byte arrives alone', async () => {
    const body = zlib.deflateRawSync(TEXT, { windowBits: 9 });
    const out = await collect(new ZlibHeaderTransformStream(), [
      body.subarray(0, 1),
      body.subarray(1),
    ]);
    expect(out).toEqual(Buffer.concat([ZLIB_HEADER, body]));
    expect((await unzip(out)).toString()).toBe(TEXT);
  });

  it('ignores empty chunks between header bytes', async () => {
    const body = zlib.deflateSync(TEXT, { windowBits: 9 });
    const out = await collect(new ZlibHeaderTransformStream(), [
      Buffer.alloc(0),
      body.subarray(0, 1),
      Buffer.alloc(0),
      body.subarray(1, 2),
      Buffer.alloc(0),
      body.subarray(2),
    ]);
    expect(out).toEqual(body);
    expect((await unzip(out)).toString()).toBe(TEXT);
  });

  it('prepends a zlib header to a lone byte at end of stream', async () => {
    const out = await collect(new ZlibHeaderTransformStream(), [Buffer.from([0x03])]);
    expect(out).toEqual(Buffer.concat([ZLIB_HEADER, Buffer.from([0x03])]));
    expect((await unzip(out)).length).toBe(0);
  });

  it('emits nothing for an empty body', async () => {
    const out = await collect(new ZlibHeaderTransformStream(), [Buffer.alloc(0)]);
    expect(out.length).toBe(0);
  });

  it('prepends a zlib header when a 0x78 first byte fails the FCHECK constraint', async () => {
    // 0x78 0x00: 0x7800 % 31 !== 0, so this is not a zlib header
    const body = Buffer.from([0x78, 0x00, 0x01, 0x02]);
    const out = await collect(new ZlibHeaderTransformStream(), [body]);
    expect(out).toEqual(Buffer.concat([ZLIB_HEADER, body]));
  });

  it('keeps a zlib header that requests a preset dictionary', async () => {
    // 0x78 0xbb satisfies FCHECK with FDICT set; the bytes must reach unzip
    // unchanged so it reports the missing dictionary
    const body = Buffer.concat([Buffer.from([0x78, 0xbb]), Buffer.alloc(64, 0x01)]);
    const out = await collect(new ZlibHeaderTransformStream(), [body]);
    expect(out).toEqual(body);
  });

  it('prepends a zlib header to a raw stream after an empty first chunk', async () => {
    const body = zlib.deflateRawSync(TEXT, { windowBits: 9 });
    const out = await collect(new ZlibHeaderTransformStream(), [Buffer.alloc(0), body]);
    expect(out).toEqual(Buffer.concat([ZLIB_HEADER, body]));
    expect((await unzip(out)).toString()).toBe(TEXT);
  });

  it.each([
    ['  hello world', [0x53, 0x50]],
    ['b hello world', [0x4b, 0x52]],
  ])(
    'prepends a zlib header to raw deflate of %j whose first bytes pass FCHECK',
    async (text, prefix) => {
      // fixed Huffman blocks: CMF <= 0x78 and FCHECK pass, so only the
      // compression method nibble tells these apart from a zlib header
      const body = zlib.deflateRawSync(text);
      expect([body[0], body[1]]).toEqual(prefix);
      const out = await collect(new ZlibHeaderTransformStream(), [body]);
      expect(out).toEqual(Buffer.concat([ZLIB_HEADER, body]));
      expect((await unzip(out)).toString()).toBe(text);
    }
  );

  it('prepends a zlib header when the window size is out of range', async () => {
    // 0x88 0x1c has compression method 8 and passes FCHECK but CINFO is 8; read
    // as raw deflate it is a stored block of 28 bytes (with nonzero padding)
    // followed by a final empty stored block
    const payload = Buffer.alloc(28, 0x41);
    const body = Buffer.concat([
      Buffer.from([0x88, 0x1c, 0x00, 0xe3, 0xff]),
      payload,
      Buffer.from([0x01, 0x00, 0x00, 0xff, 0xff]),
    ]);
    const out = await collect(new ZlibHeaderTransformStream(), [body]);
    expect(out).toEqual(Buffer.concat([ZLIB_HEADER, body]));
    expect(await unzip(out)).toEqual(payload);
  });

  it('keeps the header of a zlib stream with a 256-byte window', async () => {
    // CMF 0x08 (CINFO 0) is valid but zlib's own encoder never writes it; the
    // same two bytes would also open a raw stored block with nonzero padding,
    // which conforming encoders do not produce, so they are read as zlib
    const text = Buffer.from('hello');
    const body = Buffer.concat([
      Buffer.from([0x08, 0x1d]),
      zlib.deflateRawSync(text, { windowBits: 9 }),
      adler32(text),
    ]);
    expect(zlib.inflateSync(body)).toEqual(text);
    const out = await collect(new ZlibHeaderTransformStream(), [body]);
    expect(out).toEqual(body);
    expect(await unzip(out)).toEqual(text);
  });

  it('keeps a two-byte zlib header that is the whole body', async () => {
    const out = await collect(new ZlibHeaderTransformStream(), [ZLIB_HEADER]);
    expect(out).toEqual(ZLIB_HEADER);
  });

  it('prepends a zlib header to a lone 0x78 byte at end of stream', async () => {
    const out = await collect(new ZlibHeaderTransformStream(), [Buffer.from([0x78])]);
    expect(out).toEqual(Buffer.from([0x78, 0x9c, 0x78]));
  });

  it('does not retain the buffer behind a held first byte', async () => {
    const backing = Buffer.alloc(64 * 1024, 0x18);
    const transform = new ZlibHeaderTransformStream();
    transform.write(backing.subarray(0, 1));
    const held = Object.getOwnPropertySymbols(transform)
      .map((key) => transform[key])
      .find((value) => Buffer.isBuffer(value));
    expect(held.length).toBe(1);
    expect(held.buffer).not.toBe(backing.buffer);
    transform.destroy();
  });
});
