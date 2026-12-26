import { inflateSync } from "node:zlib";
import { type Dict, fromHex, Keyword, Parser, Ref, type Value } from "./pdf-syntax.ts";
import { Unreadable } from "./unreadable.ts";
import { MAX_UNPACKED } from "./zip.ts";

export interface PdfObject {
  readonly number: number;
  readonly value: Value;
  /** The bytes that follow the dictionary, still compressed. */
  readonly stream?: Buffer;
}

/** The objects a PDF is made of, and the links between them. */
export class PdfFile {
  /** In file order. An update appends a new version of an object and leaves the old one in the file, so both are here. */
  readonly objects: readonly PdfObject[];
  private readonly versions = new Map<number, PdfObject[]>();

  constructor(bytes: Buffer) {
    this.objects = readObjects(bytes);
    for (const object of this.objects) {
      const versions = this.versions.get(object.number);
      if (versions) versions.push(object);
      else this.versions.set(object.number, [object]);
    }
  }

  /** Follows references until there is a value. */
  resolve(value: Value | undefined): Value | undefined {
    for (let hops = 0; value instanceof Ref && hops < 10; hops++)
      value = this.versions.get(value.number)?.at(-1)?.value;
    return value;
  }

  dict(value: Value | undefined): Dict | undefined {
    const target = this.resolve(value);
    return target instanceof Map ? target : undefined;
  }

  /** Every version of a stream. A link that leads nowhere means that something was missed. */
  streams(target: Value | undefined): PdfObject[] {
    const found =
      target instanceof Ref ? this.versions.get(target.number)?.filter((object) => object.stream) : undefined;
    if (!found?.length) throw new Unreadable("a part of it is missing");
    return found;
  }

  /** The value for `key` here, or in the closest parent that has it. */
  inherited(dict: Dict, key: string): Value | undefined {
    let level: Dict | undefined = dict;
    for (let depth = 0; level && depth < 50; depth++) {
      const found = this.resolve(level.get(key));
      if (found !== undefined) return found;
      level = this.dict(level.get("/Parent"));
    }
    return undefined;
  }
}

function readObjects(bytes: Buffer): PdfObject[] {
  const text = bytes.toString("latin1");
  if (/\/Encrypt\s*(?:\d+\s+\d+\s+R|<<)/.test(text)) throw new Unreadable("it is encrypted");
  if (!/startxref\s+\d+\s+%%EOF\s*$/.test(text.slice(-1024))) throw new Unreadable("its end is missing");

  const objects: PdfObject[] = [];
  const start = /(\d+)\s+\d+\s+obj\b/g;
  for (let match = start.exec(text); match; match = start.exec(text)) {
    const number = Number(match[1]);
    const parser = new Parser(text, start.lastIndex);
    const value = parser.next();
    const after = /\s*(?:endobj|stream(?:\r\n|\n|\r))/y;
    after.lastIndex = parser.at;
    const next = after.exec(text)?.[0].trim();
    if (value === undefined || next === undefined) throw new Unreadable("it is damaged");
    start.lastIndex = after.lastIndex;
    if (next === "endobj") {
      objects.push({ number, value });
      continue;
    }
    if (!(value instanceof Map)) throw new Unreadable("it is damaged");
    const end = endOfStream(text, after.lastIndex, value.get("/Length"));
    const object = { number, value, stream: bytes.subarray(after.lastIndex, end) };
    objects.push(object);
    if (value.get("/Type") === "/ObjStm") objects.push(...packedObjects(object));
    start.lastIndex = end;
  }
  if (objects.length === 0) throw new Unreadable("it is damaged");
  return objects;
}

/** Uses the stated length when it is right. It can also be missing, wrong, or kept in another object. */
function endOfStream(text: string, start: number, length: Value | undefined): number {
  if (typeof length === "number" && /^\s*endstream/.test(text.slice(start + length, start + length + 20))) {
    return start + length;
  }
  const end = text.indexOf("endstream", start);
  if (end < 0) throw new Unreadable("it is damaged");
  return end - (/(?:\r\n|\n|\r)$/.exec(text.slice(Math.max(start, end - 2), end))?.[0].length ?? 0);
}

/** Objects packed into a stream. It starts with two numbers for each: the object's number, and where it begins. */
function packedObjects(object: PdfObject): PdfObject[] {
  const text = contentOf(object);
  const header = new Parser(text);
  const dict = object.value as Dict;
  const [count, first] = [dict.get("/N"), dict.get("/First")];
  if (typeof count !== "number" || typeof first !== "number") throw new Unreadable("it is damaged");
  return Array.from({ length: count }, () => {
    const [number, offset] = [header.next(), header.next()];
    const value = new Parser(text, first + Number(offset)).next();
    if (typeof number !== "number" || value === undefined) throw new Unreadable("it is damaged");
    return { number, value };
  });
}

/** A stream without its compression, one character per byte. */
export function contentOf(object: PdfObject): string {
  return unpack(object).toString("latin1");
}

/** A stream without its compression. Throws for the kinds that only pictures and very old files use. */
export function unpack({ value, stream }: PdfObject): Buffer {
  if (!stream || !(value instanceof Map)) throw new Unreadable("a part of it is missing");
  let data = stream;
  const filters = [value.get("/Filter") ?? []].flat();
  if (filters.length > 0 && [value.get("/DecodeParms") ?? []].flat().some(isPredictor)) throw unsupported();
  for (const filter of filters) {
    if (filter === "/FlateDecode") data = inflateSync(data, { maxOutputLength: MAX_UNPACKED });
    else if (filter === "/ASCII85Decode") data = fromAscii85(data.toString("latin1"));
    else if (filter === "/ASCIIHexDecode")
      data = Buffer.from(fromHex(data.toString("latin1").replace(/>\s*$/, "")), "latin1");
    else throw unsupported();
  }
  return data;
}

const unsupported = (): Unreadable => new Unreadable("it uses a kind of compression that is not supported");

const isPredictor = (parameters: Value): boolean =>
  !(parameters instanceof Keyword) && !(parameters instanceof Map && Number(parameters.get("/Predictor") ?? 1) === 1);

/** Five characters stand for four bytes, and "z" for four zeros. */
function fromAscii85(text: string): Buffer {
  const digits = text.replace(/\s+/g, "").replace(/^<~/, "").replace(/~>$/, "").replaceAll("z", "!!!!!");
  if (!/^[!-u]*$/.test(digits)) throw new Unreadable("it is damaged");
  const bytes: number[] = [];
  for (let at = 0; at < digits.length; at += 5) {
    const group = digits.slice(at, at + 5);
    const value = [...group.padEnd(5, "u")].reduce((sum, digit) => sum * 85 + digit.charCodeAt(0) - 33, 0);
    bytes.push(...[24, 16, 8, 0].map((shift) => (value >>> shift) & 0xff).slice(0, group.length - 1));
  }
  return Buffer.from(bytes);
}
