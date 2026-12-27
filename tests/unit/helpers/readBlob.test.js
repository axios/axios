import { describe, it, expect } from 'vitest';
import readBlob from '../../../lib/helpers/readBlob.js';

describe('helpers::readBlob', () => {
  it('yields a byte view for Blob implementations with arrayBuffer but no stream', async () => {
    const bytes = Uint8Array.of(0, 128, 255, 1);
    const blob = { arrayBuffer: async () => bytes.buffer };
    const chunks = [];

    for await (const chunk of readBlob(blob)) {
      chunks.push(chunk);
    }

    expect(Buffer.concat(chunks)).toEqual(Buffer.from(bytes));
  });

  it('still prefers streaming when both methods are available', async () => {
    const blob = {
      stream: async function* () {
        yield Uint8Array.of(1);
        yield Uint8Array.of(2);
      },
      arrayBuffer: async () => {
        throw new Error('unexpected buffering');
      },
    };
    const chunks = [];

    for await (const chunk of readBlob(blob)) {
      chunks.push(chunk);
    }

    expect(chunks).toEqual([Uint8Array.of(1), Uint8Array.of(2)]);
  });
});
