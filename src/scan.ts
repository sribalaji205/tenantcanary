import { gunzipSync } from "node:zlib";
import { readPdf } from "./pdf.ts";
import { Unreadable } from "./unreadable.ts";
import { MAX_UNPACKED, unzip } from "./zip.ts";

/** Something a tenant received or can read: a response body, an exported file, a cached page. */
export interface Output {
  /** Where it came from, for the report. */
  readonly name: string;
  /**
   * Its bytes, or text you extracted yourself. Plain text, zip, gzip, Excel, Word, OpenDocument and PDF files can be
   * searched as they are.
   */
  readonly body: Uint8Array | string;
}

export interface Scan {
  /** The canaries that are in it. */
  readonly found: ReadonlySet<string>;
  /** Why some of it could not be read. Unless this is empty, not finding a canary proves nothing. */
  readonly unread: readonly string[];
  /** Pictures inside a document. Text in a picture is never found. */
  readonly pictures: number;
}

/** A string cannot hold a very large file, so files are searched in pieces of this size. */
const PIECE = 1024 * 1024;
const MAX_DEPTH = 4;

/** Searches an output for canaries, ignoring case. */
export function scan(output: Output, canaries: readonly string[]): Scan {
  const found = new Set<string>();
  const unread = new Set<string>();
  let pictures = 0;

  const wanted = canaries.map((canary) => [canary, canary.toUpperCase()] as const);
  const longest = Math.max(...canaries.map((canary) => canary.length));

  function search(pieces: Iterable<string>): void {
    let text = "";
    for (const piece of pieces) {
      // Starts with the end of the previous piece, because a canary can sit across two of them.
      text = text.slice(-longest) + piece.toUpperCase();
      for (const [canary, upper] of wanted) if (text.includes(upper)) found.add(canary);
    }
  }

  /** HTML and Office files can split a word over several tags, for example when half of it is bold. */
  function searchText(text: () => Generator<string>): void {
    search(text());
    if (/^\s*</.test(text().next().value ?? "")) search(withoutTags(text()));
  }

  function read(bytes: Buffer, depth: number): void {
    // A canary that is there byte for byte is a leak, whatever the rest of the file is.
    search(inPieces(bytes.length, (from, to) => bytes.toString("latin1", from, to)));
    try {
      if (!open(bytes, depth)) searchText(() => decodeText(bytes));
    } catch (error) {
      if (depth > 0 && isPicture(bytes)) pictures++;
      else unread.add(error instanceof Unreadable ? error.message : "it is damaged or too large");
    }
  }

  /** Searches a file that holds other files or packed text. Returns false for anything else. */
  function open(bytes: Buffer, depth: number): boolean {
    const isZip = startsWith(bytes, "PK\x03\x04") || startsWith(bytes, "PK\x05\x06");
    const isGzip = startsWith(bytes, "\x1f\x8b");
    // The first line of a PDF is allowed to come a little later.
    const isPdf = !isZip && !isGzip && bytes.toString("latin1", 0, 1024).includes("%PDF-");
    if (!isZip && !isGzip && !isPdf) return false;
    if (depth === MAX_DEPTH) throw new Unreadable("it holds files inside files inside files");

    if (isGzip) read(gunzipSync(bytes, { maxOutputLength: MAX_UNPACKED }), depth + 1);
    if (isZip) for (const file of unzip(bytes)) read(file, depth + 1);
    if (isPdf) {
      const pdf = readPdf(bytes);
      search([pdf.text]);
      pictures += pdf.pictures;
      for (const file of pdf.files) read(file, depth + 1);
    }
    return true;
  }

  const { body } = output;
  if (typeof body === "string") searchText(() => inPieces(body.length, (from, to) => body.slice(from, to)));
  else read(Buffer.from(body.buffer, body.byteOffset, body.byteLength), 0);
  return { found, unread: [...unread], pictures };
}

const startsWith = (bytes: Buffer, signature: string): boolean =>
  bytes.toString("latin1", 0, signature.length) === signature;

const isPicture = (bytes: Buffer): boolean =>
  ["\x89PNG", "\xff\xd8\xff", "GIF8"].some((signature) => startsWith(bytes, signature)) ||
  (startsWith(bytes, "RIFF") && bytes.toString("latin1", 8, 12) === "WEBP");

function* inPieces(length: number, slice: (from: number, to: number) => string): Generator<string> {
  for (let at = 0; at < length; at += PIECE) yield slice(at, at + PIECE);
}

/**
 * Throws unless everything is text. This is deliberately not a list of known binary formats: pictures, databases and
 * formats nobody thought of all fail to decode, so they are never mistaken for a clean file.
 */
function* decodeText(bytes: Buffer): Generator<string> {
  const decoder = new TextDecoder(encodingOf(bytes), { fatal: true });
  const decode = (from: number, to: number): string => {
    let text: string | undefined;
    try {
      text = decoder.decode(bytes.subarray(from, to), { stream: to < bytes.length });
    } catch {
      // Not valid in this encoding.
    }
    if (text === undefined || hasControlCharacters(text)) {
      throw new Unreadable("it is not text, and not a file type that can be opened");
    }
    return text;
  };
  yield* inPieces(bytes.length, decode);
}

function encodingOf(bytes: Buffer): string {
  if (startsWith(bytes, "\xff\xfe")) return "utf-16le";
  if (startsWith(bytes, "\xfe\xff")) return "utf-16be";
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

function* withoutTags(text: Iterable<string>): Generator<string> {
  let unfinished = "";
  for (const piece of text) {
    const joined = unfinished + piece;
    const lastTag = joined.lastIndexOf("<");
    const end = lastTag > joined.lastIndexOf(">") ? lastTag : joined.length;
    unfinished = joined.slice(end);
    yield joined.slice(0, end).replace(/<[^>]*>|\s+/g, "");
  }
}
