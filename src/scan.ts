/** Something a tenant received or can read: a response body, an exported file, a cached page. */
export interface Output {
  /** Where it came from, for the report. */
  readonly name: string;
  /** Raw bytes, or text you already extracted, for example from a PDF or a spreadsheet. */
  readonly body: Uint8Array | string;
}

export interface Scan {
  /** False when the body is not plain text, so not finding a canary in it proves nothing. */
  readonly readable: boolean;
  contains(canary: string): boolean;
}

export function scan(output: Output): Scan {
  const { text, readable } = decode(output.body);
  const haystack = text.toUpperCase();
  return { readable, contains: (canary) => haystack.includes(canary.toUpperCase()) };
}

/**
 * Only text counts as readable. This is deliberately not a list of known binary formats: zip, xlsx, gzip, images and
 * formats nobody thought of all fail to decode as text, so they are never mistaken for a clean file.
 */
function decode(body: Uint8Array | string): { text: string; readable: boolean } {
  if (typeof body === "string") return { text: body, readable: true };
  try {
    const text = new TextDecoder(encodingOf(body), { fatal: true }).decode(body);
    return { text, readable: !hasControlCharacters(text) && !text.startsWith("%PDF-") };
  } catch {
    // Still searched byte by byte: a canary found in a binary file is a leak all the same.
    return { text: Buffer.from(body.buffer, body.byteOffset, body.byteLength).toString("latin1"), readable: false };
  }
}

function encodingOf(body: Uint8Array): string {
  if (body[0] === 0xff && body[1] === 0xfe) return "utf-16le";
  if (body[0] === 0xfe && body[1] === 0xff) return "utf-16be";
  return "utf-8";
}

/** Anything below a space except tab, line feed, form feed and carriage return. */
function hasControlCharacters(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 32 && code !== 9 && code !== 10 && code !== 12 && code !== 13) return true;
  }
  return false;
}
