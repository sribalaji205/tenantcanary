import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { gzipSync } from "node:zlib";
import { zip } from "./build-files.ts";
import { assertClean, assertFound, assertUnread, CANARY, FILES, FIRST, look, SECOND, sample } from "./look.ts";

describe("files made by other programs are read", () => {
  for (const name of FILES.filter((name) => !name.includes("encrypted"))) test(name, () => assertFound(sample(name)));
  test("except when they are encrypted", () => assertUnread(sample("pdfkit-encrypted.pdf"), /encrypted/));
  test("and preview pictures are counted", () => assert.equal(look(sample("libreoffice.ods")).pictures, 1));
});

test("a damaged file is never mistaken for one without a leak", () => {
  let seed = 1;
  const random = (limit: number): number => {
    seed = (seed * 1103515245 + 12345) % 2 ** 31;
    return Math.floor((seed / 2 ** 31) * limit);
  };
  for (const name of FILES) {
    for (let i = 0; i < 400; i++) {
      const body = sample(name);
      const at = 8 + random(body.length - 8);
      const damaged = i % 4 === 0 ? body.subarray(0, at) : body;
      if (damaged === body) body[at] = random(256);
      const { found, unread } = look(damaged);
      assert.ok(found.has(CANARY) || unread.length > 0, `${name}, damaged at byte ${at}`);
    }
  }
});

describe("zip files", () => {
  const note = { name: "report.csv", body: `note\r\n${CANARY}` };

  test("inside each other, and next to a PDF", () => {
    assertFound(zip([{ name: "inner.zip", body: zip([note]) }]));
    assertFound(
      zip([
        { name: "empty.txt", body: "" },
        { name: "report.pdf", body: sample("pdfkit.pdf") },
      ]),
    );
  });
  test("with file names that leak", () => {
    const { found, unread } = look(zip([{ name: `${CANARY}.csv`, body: "nothing" }]));
    assert.deepEqual([[...found], unread], [[CANARY], []]);
  });
  test("with sizes in the zip64 field", () => {
    const large = [{ name: "empty.txt", body: "" }, note].map((entry) => ({ ...entry, zip64: true }));
    assertFound(zip(large));
  });
  test("without files, or with an unpacked one", () => {
    assertClean(zip([]));
    assertClean(zip([{ name: "a.txt", body: "nothing", method: 0 }]));
  });
  test("gzip", () => assertFound(gzipSync(CANARY)));

  test("are unread when a file inside is", () => {
    assertUnread(zip([{ ...note, flags: 1 }]), /encrypted/);
    assertUnread(zip([{ ...note, method: 12 }]), /compression method 12/);
    assertUnread(zip([{ ...note, crc: 1 }]), /inside it is damaged/);
    assertUnread(zip([{ name: "macro.bin", body: Buffer.from([0xd0, 0xcf, 0x11, 0xe0]) }]), /not text/);
  });
  test("are unread when their directory is wrong", () => {
    assertUnread(zip([note]).subarray(0, -22), /directory is missing/);
    assertUnread(zip([note, note], 1), /directory is damaged/);
    assertUnread(zip([note], 2), /damaged/);
    assertUnread(zip([note], 0xffff), /very large/);
    for (const signature of ["PK\x01\x02", "PK\x03\x04"]) {
      const body = zip([note, note]);
      body.write("??", body.lastIndexOf(signature));
      assertUnread(body, /directory is damaged/);
    }
  });
  test("are unread when they are nested too deeply", () => {
    let nested = zip([note]);
    for (let i = 0; i < 5; i++) nested = zip([{ name: "inner.zip", body: nested }]);
    assertUnread(nested, /files inside files/);
  });
  test("may hold pictures, but a picture alone is unread", () => {
    for (const start of ["\x89PNG\r\n\x1a\n\0", "\xff\xd8\xff\xe0", "GIF89a\0", "RIFF\0\0\0\0WEBP"]) {
      const picture = Buffer.from(start, "latin1");
      const { unread, pictures } = look(zip([{ name: "logo", body: picture }]));
      assert.deepEqual([unread, pictures], [[], 1]);
      assertUnread(picture, /not text/);
    }
    assertUnread(zip([{ name: "call.wav", body: Buffer.from("RIFF\0\0\0\0WAVE") }]), /not text/);
  });
});

describe("words split by tags are found", () => {
  test("in HTML, as bytes and as text", () => {
    const html = `\ufeff\n<!doctype html><p>${FIRST}<wbr>\n  <b class="x">${SECOND}</b></p>`;
    assertFound(Buffer.from(html));
    assert.ok(look(html).found.has(CANARY));
  });
  test("when a tag sits across two pieces of a large file", () => {
    for (const shift of [0, 3, 6, 9]) {
      const filler = " ".repeat(1024 * 1024 - 10 - FIRST.length - shift);
      assertFound(Buffer.from(`<p>${filler}${FIRST}<b class="x">${SECOND}</b></p>`));
    }
  });
});

describe("large files", () => {
  test("a canary that sits across two pieces is found", () => {
    for (const shift of [1, 16, 31]) {
      const text = `${"é".repeat(512 * 1024 - 16)}${"x".repeat(32 - shift)}${CANARY}${"y".repeat(100)}`;
      assert.deepEqual([...look(text).found], [CANARY]);
      const { found, unread } = look(Buffer.from(text));
      assert.deepEqual([[...found], unread], [[CANARY], []]);
    }
  });
  test("a letter that sits across two pieces is still text", () => {
    assertClean(Buffer.from(`x${"é".repeat(1024 * 1024)}`));
  });
  test("a file that stops being text later on is unread", () => {
    assertUnread(Buffer.concat([Buffer.alloc(1024 * 1024, "x"), Buffer.from([0xff, 0xfe])]), /not text/);
    assertUnread(Buffer.concat([Buffer.alloc(1024 * 1024, "x"), Buffer.from("é").subarray(0, 1)]), /not text/);
  });
});
