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

  it('gives the same output for a truncated zlib body on every run', async () => {
    const body = Buffer.from([0x78, 0x9c, 0xcb, 0x48]);
    for (let i = 0; i < 50; i++) {
      const out = await collect(new ZlibHeaderTransformStream(), [body]);
      expect(out).toEqual(body);
    }
  });
});
