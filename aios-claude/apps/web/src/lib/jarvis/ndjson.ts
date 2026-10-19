/**
 * Incremental NDJSON line splitter: chunks may cut lines anywhere, including
 * inside a multi-byte character (the TextDecoder handles that) or a JSON string.
 */
export function createLineSplitter(onLine: (line: string) => void): { push: (chunk: string) => void; end: () => void } {
  let buffer = '';
  return {
    push(chunk: string) {
      buffer += chunk;
      let index = buffer.indexOf('\n');
      while (index >= 0) {
        const line = buffer.slice(0, index).trim();
        buffer = buffer.slice(index + 1);
        if (line) onLine(line);
        index = buffer.indexOf('\n');
      }
    },
    end() {
      const line = buffer.trim();
      buffer = '';
      if (line) onLine(line);
    },
  };
}

/** Reads an NDJSON body, parsing each line as JSON; malformed lines go to onBadLine. */
export async function readNdjson(body: ReadableStream<Uint8Array>, onValue: (value: unknown) => void, onBadLine?: (line: string) => void): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  const splitter = createLineSplitter((line) => {
    let value: unknown;
    try {
      value = JSON.parse(line);
    } catch {
      onBadLine?.(line);
      return;
    }
    onValue(value);
  });
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    splitter.push(decoder.decode(value, { stream: true }));
  }
  splitter.push(decoder.decode());
  splitter.end();
}
