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

const encoder = typeof TextEncoder === 'function' ? new TextEncoder() : null;

// A string chunk has no byteLength, so streamChunk would drop it and the request
// would go out empty. Encode it as UTF-8 here, including on runtimes without
// TextEncoder, so its bytes are counted and sent.
const encodeString = (str) => {
  if (encoder) {
    return encoder.encode(str);
  }

  const bytes = [];

  for (const char of str) {
    let code = char.codePointAt(0);

    if (code >= 0xd800 && code <= 0xdfff) {
      code = 0xfffd; // a lone surrogate, which TextEncoder also replaces
    }

    if (code > 0xffff) {
      bytes.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f)
      );
    } else if (code > 0x7ff) {
      bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    } else if (code > 0x7f) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else {
      bytes.push(code);
    }
  }

  return new Uint8Array(bytes);
};

export const readBytes = async function* (iterable, chunkSize) {
  for await (const chunk of readStream(iterable)) {
    // A ReadableStream may emit strings, which fetch encodes as UTF-8 on send.
    // Encode them here so their byte length is counted and they are not dropped.
    yield* streamChunk(typeof chunk === 'string' ? encodeString(chunk) : chunk, chunkSize);
  }
};

const readStream = async function* (stream) {
  if (stream[Symbol.asyncIterator]) {
    yield* stream;
    return;
  }

  const reader = stream.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      yield value;
    }
  } finally {
    await reader.cancel();
  }
};

export const trackStream = (stream, chunkSize, onProgress, onFinish) => {
  const iterator = readBytes(stream, chunkSize);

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
        return iterator.return();
      },
    },
    {
      highWaterMark: 2,
    }
  );
};
