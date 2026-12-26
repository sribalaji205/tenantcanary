import { crc32, deflateRawSync } from "node:zlib";

interface ZipEntry {
  readonly name: string;
  readonly body: string | Buffer;
  /** Changes to the directory entry, to build files that are damaged or unusual. */
  readonly flags?: number;
  readonly method?: number;
  readonly crc?: number;
  /** Write the sizes and the position in the zip64 field, as some Java libraries always do. */
  readonly zip64?: boolean;
}

export function zip(entries: readonly ZipEntry[], count = entries.length): Buffer {
  const files: Buffer[] = [];
  const directory: Buffer[] = [];
  let at = 0;
  for (const { name, body, flags = 0, method = 8, crc, zip64 = false } of entries) {
    const bytes = Buffer.from(body);
    const data = method === 0 ? bytes : deflateRawSync(bytes);
    const [size, full, position] = zip64 ? [0xffffffff, 0xffffffff, 0xffffffff] : [data.length, bytes.length, at];
    const extra = zip64
      ? Buffer.concat([
          numbers("SS", 0x9999, 2),
          Buffer.from("??"),
          numbers("SSLLL", 1, 24, bytes.length, data.length, at),
        ])
      : Buffer.alloc(0);
    const sum = crc ?? crc32(bytes);
    const local = numbers("IS SSSS III SS", 0x04034b50, 20, flags, method, 0, 0, sum, size, full, name.length, 0);
    files.push(local, Buffer.from(name), data);
    directory.push(
      numbers(
        "I SS SSSS III SSSS S II",
        0x02014b50,
        20,
        20,
        flags,
        method,
        0,
        0,
        sum,
        size,
        full,
        name.length,
        extra.length,
        0,
        0,
        0,
        0,
        position,
      ).subarray(0, 46),
      Buffer.from(name),
      extra,
    );
    at += local.length + name.length + data.length;
  }
  const list = Buffer.concat(directory);
  return Buffer.concat([...files, list, numbers("I SSSS II S", 0x06054b50, 0, 0, count, count, list.length, at, 0)]);
}

/** Little-endian numbers: S is 2 bytes, I is 4, L is 8. */
function numbers(format: string, ...values: number[]): Buffer {
  return Buffer.concat(
    [...format.replaceAll(" ", "")].map((kind, i) => {
      const bytes = Buffer.alloc(8);
      bytes.writeBigUInt64LE(BigInt(values[i] ?? 0));
      return bytes.subarray(0, kind === "S" ? 2 : kind === "I" ? 4 : 8);
    }),
  );
}

/** Text in a format that nothing can open. Real compression leaves a short text readable now and then. */
export const scramble = (text: string): Buffer => Buffer.from(Buffer.from(text).map((byte) => byte ^ 0xa5));

type PdfPart = string | readonly [entries: string, stream: string | Buffer];

/** A PDF from its numbered objects: a value, or the entries of a dictionary and the stream that follows it. */
export function pdf(objects: Record<number, PdfPart>, before = "%PDF-1.7\n"): Buffer {
  const parts: Buffer[] = [Buffer.from(before, "latin1")];
  for (const [number, object] of Object.entries(objects)) {
    if (typeof object === "string") parts.push(Buffer.from(`${number} 0 obj\n${object}\nendobj\n`, "latin1"));
    else {
      const stream = Buffer.from(object[1] as string, "latin1");
      const head = `${number} 0 obj\n<< ${object[0]} /Length ${stream.length} >>\nstream\n`;
      parts.push(Buffer.from(head, "latin1"), stream, Buffer.from("\nendstream\nendobj\n"));
    }
  }
  const size = Math.max(...Object.keys(objects).map(Number)) + 1;
  return Buffer.concat([...parts, Buffer.from(`trailer\n<< /Root 1 0 R /Size ${size} >>\nstartxref\n0\n%%EOF\n`)]);
}

export const HELVETICA = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>";

/** A PDF with one page that uses object 5 as its font, called F1. `more` adds objects or replaces these. */
export function pageWith(content: string, more: Record<number, PdfPart> = {}): Buffer {
  return pdf({
    1: "<< /Type /Catalog /Pages 2 0 R >>",
    2: "<< /Type /Pages /Kids [3 0 R] /Count 1 /Resources 6 0 R >>",
    3: "<< /Type /Page /Parent 2 0 R /Contents 4 0 R >>",
    4: ["", content],
    5: HELVETICA,
    6: "<< /Font << /F1 5 0 R >> >>",
    ...more,
  });
}
