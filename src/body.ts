interface CappedText {
  text: string;
  /** Bytes read after decompression, at most the cap. */
  bytes: number;
  truncated: boolean;
  bom: boolean;
  validUtf8: boolean;
}

const READABLE = [/^text\//, /^application\/xml$/, /^application\/xhtml\+xml$/];

const mediaTypeOf = (contentType: string | null): string => (contentType ?? '').split(';')[0]!.trim().toLowerCase();

/** Only text is ever read: an image, an archive or a download is left on the wire. */
export const isReadableType = (contentType: string | null): boolean =>
  READABLE.some((pattern) => pattern.test(mediaTypeOf(contentType)));

/** Reads a body as text and stops at `maxBytes`: the rest of the stream is cancelled, never buffered. */
export async function readCappedText(body: ReadableStream<Uint8Array> | null, maxBytes: number): Promise<CappedText> {
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  let truncated = false;
  if (body) {
    const reader = body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (bytes + value.byteLength > maxBytes) {
        chunks.push(value.subarray(0, maxBytes - bytes));
        bytes = maxBytes;
        truncated = true;
        await reader.cancel();
        break;
      }
      chunks.push(value);
      bytes += value.byteLength;
    }
  }
  const all = new Uint8Array(bytes);
  let offset = 0;
  for (const chunk of chunks) {
    all.set(chunk, offset);
    offset += chunk.byteLength;
  }
  const bom = all[0] === 0xef && all[1] === 0xbb && all[2] === 0xbf;
  let validUtf8 = true;
  try {
    // A cut in the middle of a character is not an encoding error of the file.
    new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(all, { stream: truncated });
  } catch {
    validUtf8 = false;
  }
  return { text: new TextDecoder('utf-8').decode(all), bytes, truncated, bom, validUtf8 };
}
