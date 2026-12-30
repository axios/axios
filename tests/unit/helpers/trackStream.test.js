import { describe, it, expect, vi } from 'vitest';
import { trackStream } from '../../../lib/helpers/trackStream.js';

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

  for (const useAsyncIterator of [true, false]) {
    it(`cancels the source while a read is pending (async iterator: ${useAsyncIterator})`, async () => {
      const cancel = vi.fn();
      const pull = vi.fn((controller) => {
        // Only the first read gets a chunk, so the second one stays pending.
        pull.mock.calls.length === 1 && controller.enqueue(new Uint8Array([1]));
      });
      const source = new ReadableStream({ pull, cancel }, { highWaterMark: 0 });
      if (!useAsyncIterator) {
        source[Symbol.asyncIterator] = undefined;
      }
      const onProgress = vi.fn();
      const onFinish = vi.fn();
      const reader = trackStream(source, 2, onProgress, onFinish).getReader();

      expect((await reader.read()).value).toEqual(new Uint8Array([1]));
      const pendingRead = reader.read();
      await vi.waitFor(() => expect(pull).toHaveBeenCalledTimes(2));
      const canceled = reader.cancel('stop');

      await vi.waitFor(() => expect(cancel).toHaveBeenCalledTimes(1));
      await canceled;
      expect((await pendingRead).done).toBe(true);
      expect(onProgress.mock.calls).toEqual([[1]]);
      expect(onFinish).toHaveBeenCalledExactlyOnceWith('stop');
      await vi.waitFor(() => expect(source.locked).toBe(false));
    });
  }

  it('releases the source when it ends or is canceled between reads', async () => {
    const createSource = () =>
      new ReadableStream({
        start(controller) {
          controller.enqueue(new Uint8Array(8));
          controller.close();
        },
      });

    const ended = createSource();
    await new Response(trackStream(ended, 2)).arrayBuffer();
    expect(ended.locked).toBe(false);

    const canceled = createSource();
    const reader = trackStream(canceled, 2).getReader();
    await reader.read();
    await reader.cancel();
    await vi.waitFor(() => expect(canceled.locked).toBe(false));
  });

  it('cancels and releases the source when it is canceled before the first read', async () => {
    const cancel = vi.fn();
    const source = new ReadableStream({ cancel });

    await trackStream(source, 2).cancel();
    expect(cancel).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(source.locked).toBe(false));
  });

  it('rejects cancel() with the error of the source cancellation', async () => {
    const error = new Error('cancel failed');
    const source = new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array(8));
      },
      cancel() {
        throw error;
      },
    });
    const reader = trackStream(source, 2).getReader();

    await reader.read();
    await expect(reader.cancel()).rejects.toBe(error);
  });

  it('resolves cancel() after the source has been read to the end', async () => {
    const source = new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array(1));
        controller.close();
      },
    });
    const onFinish = vi.fn();
    const stream = trackStream(source, 2, undefined, onFinish);

    // The chunk fits in the queue, so the source ends before anything is read.
    await vi.waitFor(() => expect(onFinish).toHaveBeenCalledTimes(1));
    await expect(stream.cancel()).resolves.toBeUndefined();
  });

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
});
