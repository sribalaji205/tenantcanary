import { crc32, inflateRawSync } from "node:zlib";
import { Unreadable } from "./unreadable.ts";

/** Larger than any export worth testing with, and small enough to survive a zip bomb. */
export const MAX_UNPACKED = 1024 ** 3;

const [DIRECTORY_ENTRY, LOCAL_HEADER] = [0x02014b50, 0x04034b50];
/** The directory ends with the second of these. Large archives have the first one before it. */
const DIRECTORY_END = [0x06064b50, 0x06054b50];
/** Stands for "too large for this field, see the zip64 field". Some Java libraries always write it. */
const IN_ZIP64_FIELD = 0xffffffff;

/** The contents of every file in a zip archive. Excel, Word and OpenDocument files are zip archives too. */
export function* unzip(bytes: Buffer): Generator<Buffer> {
  const end = bytes.lastIndexOf("PK\x05\x06", undefined, "latin1");
  if (end < 0) throw new Unreadable("its zip directory is missing");
  const count = bytes.readUInt16LE(end + 10);
  let next = bytes.readUInt32LE(end + 16);
  if (count === 0xffff || next === IN_ZIP64_FIELD) throw new Unreadable("it is a very large zip file");

  for (let i = 0; i < count; i++) {
    const at = next;
    if (bytes.readUInt32LE(at) !== DIRECTORY_ENTRY) throw new Unreadable("its zip directory is damaged");
    const nameEnd = at + 46 + bytes.readUInt16LE(at + 28);
    const extraEnd = nameEnd + bytes.readUInt16LE(at + 30);
    next = extraEnd + bytes.readUInt16LE(at + 32);
    if (bytes.readUInt16LE(at + 8) & 1) throw new Unreadable("it is encrypted");

    const [, size = 0, local = 0] = zip64Values(bytes.subarray(nameEnd, extraEnd), [
      bytes.readUInt32LE(at + 24),
      bytes.readUInt32LE(at + 20),
      bytes.readUInt32LE(at + 42),
    ]);
    if (bytes.readUInt32LE(local) !== LOCAL_HEADER) throw new Unreadable("its zip directory is damaged");
    const start = local + 30 + bytes.readUInt16LE(local + 26) + bytes.readUInt16LE(local + 28);
    const body = unpack(bytes.subarray(start, start + size), bytes.readUInt16LE(at + 10));
    if (crc32(body) !== bytes.readUInt32LE(at + 16)) throw new Unreadable("a file inside it is damaged");
    yield body;
  }
  if (!DIRECTORY_END.includes(bytes.readUInt32LE(next))) throw new Unreadable("its zip directory is damaged");
}

function unpack(data: Buffer, method: number): Buffer {
  if (method === 0) return data;
  if (method === 8) return inflateRawSync(data, { maxOutputLength: MAX_UNPACKED });
  throw new Unreadable(`it uses zip compression method ${method}`);
}

/** Replaces the values that did not fit with those from the zip64 field, which lists only the missing ones. */
function zip64Values(extra: Buffer, values: number[]): number[] {
  for (let at = 0; at + 4 <= extra.length; at += 4 + extra.readUInt16LE(at + 2)) {
    if (extra.readUInt16LE(at) !== 1) continue;
    let field = at + 4;
    return values.map((value) => {
      if (value !== IN_ZIP64_FIELD) return value;
      field += 8;
      return Number(extra.readBigUInt64LE(field - 8));
    });
  }
  return values;
}
