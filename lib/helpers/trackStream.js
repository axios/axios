export const streamChunk = function* (chunk, chunkSize) {
  let len = chunk.byteLength;

  if (!chunkSize || len < chunkSize) {
    yield chunk;
    return;
  }

  let pos = 0;
  let end;

  while (pos < len) {
    end = pos + chunkSize;
    yield chunk.slice(pos, end);
    pos = end;
  }
};

export const readBytes = async function* (iterable, chunkSize) {
  for await (const chunk of readStream(iterable)) {
    yield* streamChunk(chunk, chunkSize);
  }
};

const readFrom = async function* (reader) {
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      yield value;
    }
  } finally {
    try {
      await reader.cancel();
    } finally {
      reader.releaseLock();
    }
  }
};

const readStream = async function* (stream) {
  yield* stream[Symbol.asyncIterator] ? stream : readFrom(stream.getReader());
};

export const trackStream = (stream, chunkSize, onProgress, onFinish) => {
  // Keep the reader of a web stream, to be able to cancel it during a read.
  // A Node.js stream has no getReader() and is iterated directly.
  const reader = typeof stream.getReader === 'function' ? stream.getReader() : null;
  const iterator = readBytes(reader ? readFrom(reader) : stream, chunkSize);

  let bytes = 0;
  let done;
  let _onFinish = (e) => {
    if (!done) {
      done = true;
      onFinish && onFinish(e);
    }
  };

  return new ReadableStream(
    {
      async pull(controller) {
        try {
          const { done, value } = await iterator.next();

          if (done) {
            _onFinish();
            controller.close();
            return;
          }

          let len = value.byteLength;
          if (onProgress) {
            let loadedBytes = (bytes += len);
            onProgress(loadedBytes);
          }
          controller.enqueue(new Uint8Array(value));
        } catch (err) {
          // A progress callback can fail while the source iterator is suspended at
          // a yield. Close it without delaying or replacing the original error.
          // This return() call has no cancellation reason, so the source's cancel()
          // receives undefined, as it does from the cancel() hook below.
          iterator.return().catch(() => {});
          _onFinish(err);
          throw err;
        }
      },
      cancel(reason) {
        _onFinish(reason);
        if (!reader || !stream.locked) {
          return iterator.return();
        }
        // iterator.return() waits for a pending read, which may never settle on an idle
        // connection. Canceling the reader first settles that read and closes the source.
        const canceled = reader.cancel();
        // If nothing was read yet, readFrom() has not started and does not release the lock.
        iterator
          .return()
          .then(() => reader.releaseLock())
          .catch(() => {});
        return canceled;
      },
    },
    {
      highWaterMark: 2,
    }
  );
};
