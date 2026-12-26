import { describe, it, expect } from 'vitest';
import { execFileSync } from 'child_process';
import crypto from 'crypto';
import zlib from 'zlib';
import LzwDecompressStream from '../../../lib/helpers/LzwDecompressStream.js';
import AxiosError from '../../../lib/core/AxiosError.js';
import { lzwCompress } from '../../setup/lzw.js';

const decode = (body, { chunkSize, fallback } = {}) =>
  new Promise((resolve, reject) => {
    const stream = new LzwDecompressStream({ fallback });
    const out = [];
    stream.on('data', (chunk) => out.push(chunk));
    stream.on('end', () => resolve(Buffer.concat(out)));
    stream.on('error', reject);
    if (chunkSize) {
      for (let i = 0; i < body.length; i += chunkSize) {
        stream.write(body.subarray(i, i + chunkSize));
      }
    } else {
      stream.write(body);
    }
    stream.end();
  });

const unzipFallback = () =>
  zlib.createUnzip({
    flush: zlib.constants.Z_SYNC_FLUSH,
    finishFlush: zlib.constants.Z_SYNC_FLUSH,
  });

const text = Array.from(
  { length: 3000 },
  (_, i) => `line ${i} of the quick brown fox ${i % 7}`
).join('\n');

// pseudo-random bytes from a fixed seed, so table resets and code size
// changes land in the same places on every run
const seeded = (length, seed = 1) => {
  const out = Buffer.alloc(length);
  let s = seed;
  for (let i = 0; i < length; i++) {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    out[i] = s >> 16;
  }
  return out;
};

const hasCompress = (() => {
  try {
    execFileSync('compress', ['-c'], { input: 'a', stdio: ['pipe', 'pipe', 'ignore'] });
    return true;
  } catch {
    return false;
  }
})();

describe('LzwDecompressStream', () => {
  it('decodes output of Unix compress', async () => {
    // `printf 'hello hello hello hello' | compress -c -b 16` and `-b 9`
    const b16 = Buffer.from('1f9d9068cab061f30644c081050f1234289020', 'hex');
    const b9 = Buffer.from('1f9d8968cab061f30644c081050f1234289020', 'hex');
    expect((await decode(b16)).toString()).toBe('hello hello hello hello');
    expect((await decode(b9)).toString()).toBe('hello hello hello hello');
  });

  it('decodes a single byte', async () => {
    // `printf a | compress -c`
    expect((await decode(Buffer.from('1f9d906100', 'hex'))).toString()).toBe('a');
  });

  it('decodes a header without codes as an empty body', async () => {
    expect((await decode(Buffer.from([0x1f, 0x9d, 0x90]))).length).toBe(0);
  });

  it('emits nothing for an empty body', async () => {
    expect((await decode(Buffer.alloc(0))).length).toBe(0);
  });

  describe.each([9, 10, 12, 14, 16])('maximum code size %i', (maxBits) => {
    it.each([
      ['text', Buffer.from(text)],
      ['random bytes', seeded(40000)],
      ['a long run', Buffer.alloc(200000, 0x61)],
    ])('round-trips %s', async (name, input) => {
      const body = lzwCompress(input, { maxBits });
      expect((await decode(body)).equals(input)).toBe(true);
    });

    it('round-trips with CLEAR codes', async () => {
      const input = seeded(20000, maxBits);
      for (const clearEvery of [1, 7, 300]) {
        const body = lzwCompress(input, { maxBits, clearEvery });
        expect((await decode(body)).equals(input)).toBe(true);
      }
    });

    it('round-trips without block mode', async () => {
      const input = Buffer.from(text);
      const body = lzwCompress(input, { maxBits, blockMode: false });
      expect(body[2]).toBe(maxBits);
      expect((await decode(body)).equals(input)).toBe(true);
    });
  });

  it.each([1, 2, 3, 7, 1000])('decodes the same with %i-byte chunks', async (chunkSize) => {
    const input = seeded(30000, 3);
    const body = lzwCompress(input, { maxBits: 12, clearEvery: 500 });
    expect((await decode(body, { chunkSize })).equals(input)).toBe(true);
  });

  it('decodes a code that refers to the entry it defines', async () => {
    // "aaaa..." makes the encoder emit each new code before the decoder has it
    const input = Buffer.from('a'.repeat(1000));
    expect((await decode(lzwCompress(input))).equals(input)).toBe(true);
  });

  it.skipIf(!hasCompress)(
    'matches the system compress tool, including its CLEAR codes',
    async () => {
      const input = Buffer.concat([seeded(60000, 5), Buffer.from(text), seeded(60000, 6)]);
      for (const bits of ['9', '12', '16']) {
        const body = execFileSync('compress', ['-c', '-b', bits], { input, maxBuffer: 1 << 24 });
        expect((await decode(body)).equals(input)).toBe(true);
      }
    }
  );

  describe('errors', () => {
    it.each([8, 17, 0])('rejects a maximum code size of %i bits', async (maxBits) => {
      const error = await decode(Buffer.from([0x1f, 0x9d, 0x80 | maxBits, 0x61, 0x00])).catch(
        (e) => e
      );
      expect(error).toBeInstanceOf(AxiosError);
      expect(error.code).toBe(AxiosError.ERR_BAD_RESPONSE);
      expect(error.message).toContain(`${maxBits} bits`);
    });

    it('rejects a first code that is not a literal', async () => {
      // first 9-bit code is 0x101
      const error = await decode(Buffer.from([0x1f, 0x9d, 0x90, 0x01, 0x01])).catch((e) => e);
      expect(error).toBeInstanceOf(AxiosError);
      expect(error.message).toBe('LZW data is corrupt');
    });

    it('rejects a code beyond the next free table entry', async () => {
      // codes 0x61 then 0x1ff, while the next free entry is 0x101
      const error = await decode(Buffer.from([0x1f, 0x9d, 0x90, 0x61, 0xfe, 0x07])).catch((e) => e);
      expect(error).toBeInstanceOf(AxiosError);
      expect(error.message).toBe('LZW data is corrupt');
    });

    it('rejects a body that is not LZW data when there is no fallback', async () => {
      const error = await decode(Buffer.from('plain text')).catch((e) => e);
      expect(error).toBeInstanceOf(AxiosError);
      expect(error.message).toBe('Response is not LZW data');
    });

    it('rejects a body that ends inside the header when there is no fallback', async () => {
      const error = await decode(Buffer.from([0x1f, 0x9d])).catch((e) => e);
      expect(error).toBeInstanceOf(AxiosError);
      expect(error.message).toBe('LZW data ended before its header was complete');
    });
  });

  describe('fallback', () => {
    it.each([
      ['gzip', zlib.gzipSync(text)],
      ['zlib', zlib.deflateSync(text)],
    ])('hands a %s body to the fallback stream', async (name, body) => {
      expect((await decode(body, { fallback: unzipFallback })).toString()).toBe(text);
      expect((await decode(body, { fallback: unzipFallback, chunkSize: 1 })).toString()).toBe(text);
    });

    it('decodes LZW without creating the fallback', async () => {
      let created = 0;
      const fallback = () => {
        created++;
        return unzipFallback();
      };
      const body = lzwCompress(text);
      expect((await decode(body, { fallback, chunkSize: 1 })).toString()).toBe(text);
      expect(created).toBe(0);
    });

    it('passes fallback errors on', async () => {
      const error = await decode(Buffer.from('not compressed'), { fallback: unzipFallback }).catch(
        (e) => e
      );
      expect(error.code).toBe('Z_DATA_ERROR');
    });

    it('hands a body that ends inside the magic bytes to the fallback', async () => {
      const error = await decode(Buffer.from([0x1f, 0x9d]), { fallback: unzipFallback }).catch(
        (e) => e
      );
      expect(error.code).toBe('Z_DATA_ERROR');
      expect((await decode(Buffer.from([0x1f]), { fallback: unzipFallback })).length).toBe(0);
    });

    it('applies backpressure from a paused reader to the fallback', async () => {
      const input = crypto.randomBytes(1 << 20);
      const stream = new LzwDecompressStream({ fallback: unzipFallback });
      stream.end(zlib.gzipSync(input));
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(stream.readableLength).toBeLessThan(input.length);

      const out = [];
      for await (const chunk of stream) {
        out.push(chunk);
      }
      expect(Buffer.concat(out).equals(input)).toBe(true);
    });
  });

  describe('output limits', () => {
    // about 18 KiB of LZW that decodes to 64 MiB
    const bomb = lzwCompress(Buffer.alloc(64 * 1024 * 1024));

    it('pushes highly compressible output in slices', async () => {
      const stream = new LzwDecompressStream();
      let largest = 0;
      let total = 0;
      stream.on('data', (chunk) => {
        largest = Math.max(largest, chunk.length);
        total += chunk.length;
      });
      await new Promise((resolve, reject) => {
        stream.on('end', resolve);
        stream.on('error', reject);
        stream.end(bomb);
      });
      expect(total).toBe(64 * 1024 * 1024);
      expect(largest).toBeLessThanOrEqual(128 * 1024);
    });

    it('stops decoding while the reader is paused', async () => {
      const stream = new LzwDecompressStream();
      stream.end(bomb);
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(stream.readableLength).toBeLessThanOrEqual(256 * 1024);
      stream.destroy();
    });

    it('stops decoding once destroyed', async () => {
      const stream = new LzwDecompressStream();
      let total = 0;
      stream.on('data', (chunk) => {
        total += chunk.length;
        if (total > 1024 * 1024) {
          stream.destroy();
        }
      });
      const closed = new Promise((resolve) => stream.on('close', resolve));
      stream.end(bomb);
      await closed;
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(total).toBeLessThan(2 * 1024 * 1024);
    });
  });
});
