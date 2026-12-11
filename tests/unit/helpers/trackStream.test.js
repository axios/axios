import { describe, it, expect, vi } from 'vitest';
import { trackStream } from '../../../lib/helpers/trackStream.js';

const makeStream = (chunks) =>
  new ReadableStream({
    start(controller) {
      chunks.forEach((chunk) => controller.enqueue(chunk));
      controller.close();
    },
  });

const drain = async (stream) => {
  const parts = [];
  const reader = stream.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
  }
  return Buffer.concat(parts);
};

describe('helpers::trackStream', () => {
  for (const useAsyncIterator of [true, false]) {
    for (const rejectCancel of [true, false]) {
      it(`closes the source after progress fails (async iterator: ${useAsyncIterator}, cancel rejects: ${rejectCancel})`, async () => {
        const error = new Error('progress failed');
        const cancel = vi.fn(() => {
          if (rejectCancel) {
            throw new Error('cancel failed');
          }
        });
        const source = new ReadableStream({
          start(controller) {
            controller.enqueue(new Uint8Array([1, 2, 3, 4]));
          },
          cancel,
        });
        if (!useAsyncIterator) {
          source[Symbol.asyncIterator] = undefined;
        }
        const onFinish = vi.fn();
        const reader = trackStream(
          source,
          2,
          () => {
            throw error;
          },
          onFinish
        ).getReader();

        try {
          await expect(reader.read()).rejects.toBe(error);
          await vi.waitFor(() => expect(cancel).toHaveBeenCalledTimes(1));
          expect(onFinish).toHaveBeenCalledExactlyOnceWith(error);
          await expect(reader.read()).rejects.toBe(error);
        } finally {
          reader.releaseLock();
        }
      });
    }
  }

  it('rejects promptly even if source cancellation never settles', async () => {
    const error = new Error('progress failed');
    const cancel = vi.fn(() => new Promise(() => {}));
    const source = new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array([1]));
      },
      cancel,
    });
    const reader = trackStream(source, 2, () => {
      throw error;
    }).getReader();
    try {
      await expect(reader.read()).rejects.toBe(error);
      await vi.waitFor(() => expect(cancel).toHaveBeenCalledTimes(1));
    } finally {
      reader.releaseLock();
    }
  });

  it('preserves chunks and progress on normal completion', async () => {
    const source = new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array([1, 2, 3]));
        controller.enqueue(new Uint8Array([4]));
        controller.close();
      },
    });
    const onProgress = vi.fn();
    const onFinish = vi.fn();
    const chunks = [];
    for await (const chunk of trackStream(source, 2, onProgress, onFinish)) {
      chunks.push([...chunk]);
    }
    expect(chunks).toEqual([[1, 2], [3], [4]]);
    expect(onProgress.mock.calls).toEqual([[2], [3], [4]]);
    expect(onFinish).toHaveBeenCalledExactlyOnceWith(undefined);
  });

  it('should encode string chunks as UTF-8 and count their bytes', async () => {
    const progress = [];
    const tracked = trackStream(makeStream(['h\u00e9', 'llo\ud83d\ude42']), 64 * 1024, (loaded) =>
      progress.push(loaded)
    );

    const body = await drain(tracked);

    expect(body.toString('utf8')).toBe('h\u00e9llo\ud83d\ude42');
    expect(progress).toEqual([3, 10]);
  });

  it('should encode string chunks as UTF-8 when TextEncoder is unavailable', async () => {
    const { TextEncoder: NativeTextEncoder } = globalThis;
    const text = 'h\u00e9llo\ud83d\ude42';

    vi.stubGlobal('TextEncoder', undefined);
    vi.resetModules();

    try {
      const { trackStream: trackStreamWithoutTextEncoder } =
        await import('../../../lib/helpers/trackStream.js');
      const progress = [];
      const tracked = trackStreamWithoutTextEncoder(makeStream([text]), 64 * 1024, (loaded) =>
        progress.push(loaded)
      );

      const body = await drain(tracked);

      expect([...body]).toEqual([...new NativeTextEncoder().encode(text)]);
      expect(progress).toEqual([10]);
    } finally {
      vi.unstubAllGlobals();
      vi.resetModules();
    }
  });

  it('should pass byte chunks through unchanged', async () => {
    const bytes = new Uint8Array([1, 2, 3, 4]);
    const body = await drain(trackStream(makeStream([bytes]), 64 * 1024));

    expect([...body]).toEqual([1, 2, 3, 4]);
  });
});
