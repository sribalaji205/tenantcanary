import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { deflateSync, gzipSync } from "node:zlib";
import { Parser, PdfString } from "../src/pdf-syntax.ts";
import { HELVETICA, pageWith, pdf } from "./build-files.ts";
import { assertClean, assertFound, assertUnread, CANARY, FIRST, look, SECOND } from "./look.ts";

const hex = (text: string): string => Buffer.from(text, "latin1").toString("hex");

describe("PDF text is found", () => {
  const split = `BT /F1 12 Tf (${FIRST}) Tj 0 -14 Td (${SECOND}) Tj ET`;
  const cases: [string, Buffer][] = [
    ["split over two lines", pageWith(split.replace(")", " )"))],
    ["after some empty lines", Buffer.concat([Buffer.from("\n\n"), pageWith(split)])],
    ["with spacing between letters", pageWith(`BT /F1 12 Tf [(${FIRST}) -20.5 <${hex(SECOND)}>] TJ ET`)],
    ["with the operators that start a new line", pageWith(`BT /F1 12 Tf (${FIRST}) ' 1 2 (${SECOND}) " ET`)],
    [
      "written with escapes",
      pageWith(`BT /F1 12 Tf (\\124\\${FIRST.slice(1)}\\\n\\(\\)) Tj ET`.replace("\\(\\)", SECOND)),
    ],
    [
      "on a page with several parts",
      pageWith("", { 3: page("[4 0 R 7 0 R]"), 4: ["", "BT /F1 12 Tf"], 7: ["", split.slice(13)] }),
    ],
    ["after a picture in the page content", pageWith(`q BI /W 1 /H 1 ID \x00(\xff EI Q ${split}`)],
    ["after a comment and an empty string", pageWith(`% not (closed\n${split.replace("Tf", "Tf () Tj")}`)],
    ["with a colour set in between", pageWith(split.replace("Td", "Td 0 0 0 rg /P <</MCID 0 /Lang (en)>> BDC EMC"))],
    [
      "in hex",
      pageWith("", { 4: ["/Filter [/ASCIIHexDecode /FlateDecode]", `${deflateSync(split).toString("hex")}>`] }),
    ],
    // Four zero bytes and `split`, encoded with Python's base64.a85encode.
    [
      "in base 85",
      pageWith("", {
        4: [
          "/Filter /ASCII85Decode",
          `z6<#'\\7PQ#?1*BP.+=L2c6U=I5;HZ:P6Ra-WC*52Q/MT()<+I+"6q'R884lNK9hnM^;H$Op<\`\`BY1FXGGC*5rE+9~>`,
        ],
      }),
    ],
    [
      "when the length is wrong",
      pageWith("", { 4: `<< /Length 9 /Filter /FlateDecode >>\nstream\n${packedText(split)}\nendstream` }),
    ],
    ["in an old version of a page", pdf({ 4: ["", ""] }, pageWith(split).toString("latin1"))],
    [
      "in a font that was replaced",
      pdf({ 5: HELVETICA }, pageWith(split, { 5: "<< /Subtype /Type0 >>" }).toString("latin1")),
    ],
    ["in a font whose name is written with codes", pageWith(split, { 6: "<< /Font << /F#31 5 0 R >> >>" })],
    ["in a reusable part of a page", pageWith("/X1 Do", { 7: ["/Subtype /Form /Resources 6 0 R", split] })],
    ["in a pattern", pageWith("", { 7: ["/PatternType 1 /Resources 6 0 R", split] })],
    [
      "in the readable copy next to drawn letters",
      pageWith(`/Span << /ActualText <${hex(`\xfe\xff${wide(CANARY)}`)}> >> BDC EMC`),
    ],
    ["in a form field, wide letters", pageWith("", { 7: `<< /FT /Tx /V <${hex(`\xfe\xff${wide(CANARY)}`)}> >>` })],
    ["in the title, packed inside another object", pageWith("", { 7: packed(`<< /Title (${CANARY}) >>`) })],
    ["in an attachment", pageWith("", { 7: ["/Type /EmbeddedFile", gzipSync(CANARY)] })],
    ["in a PDF that is attached to it", pageWith("", { 7: ["/Type /EmbeddedFile", pageWith(split)] })],
    [
      "in the metadata",
      pageWith("", { 7: ["/Type /Metadata /Subtype /XML /Filter /FlateDecode", deflateSync(`<x>${CANARY}</x>`)] }),
    ],
  ];
  for (const [name, body] of cases) test(name, () => assertFound(body));

  test("in the right font, after another one was used", () => {
    // F2 shows the next letter of the alphabet: "S" looks like "T".
    const more = {
      6: "<< /Font << /F1 5 0 R /F2 7 0 R >> /ExtGState << /G1 << /Font [7 0 R 12] >> >> >>",
      7: "<< /Type /Font /Subtype /Type1 /ToUnicode 8 0 R >>",
      8: ["", "1 beginbfrange <40> <59> <0041> endbfrange"] as const,
    };
    const shifted = CANARY.replace(/[A-Z]/g, (letter) => String.fromCharCode(letter.charCodeAt(0) - 1));
    assertFound(pageWith(`BT /F1 12 Tf q /F2 12 Tf (note) Tj Q [(${FIRST}) (${SECOND})] TJ ET`, more));
    assertFound(pageWith(`BT /F1 12 Tf /G1 gs (${shifted}) Tj ET`, more));
    assertClean(pageWith(`BT /F1 12 Tf (${shifted}) Tj ET`, more));
  });
});

describe("PDF fonts", () => {
  const codes = [...CANARY].map((_, i) => String.fromCharCode(i + 1)).join("");
  const show = `BT /F1 12 Tf <${hex(codes)}> Tj ET`;
  const list = [...CANARY].map((letter, i) => `<${hex(String.fromCharCode(i + 1))}> <${hex(wide(letter))}>`).join("\n");
  const font = (entries: string): string => `<< /Type /Font /BaseFont /ABCDEF+Private ${entries} >>`;
  const DIGITS: Record<string, string> = { 2: "two", 3: "three" };
  const names = [...CANARY].map((letter) => `/${DIGITS[letter] ?? letter}`).join(" ");
  const embedded = { 9: "<< /Type /FontDescriptor /FontFile2 10 0 R >>", 10: ["", "\0\x01\0\0 not text"] as const };

  test("with a list of letters are read", () => {
    assertFound(pageWith(show, { 5: font("/Subtype /TrueType /ToUnicode 7 0 R"), 7: ["", `${list} endbfchar`] }));
    const wideShow = `BT /F1 12 Tf <${hex(wide(codes))}> Tj ET`;
    const table = `1 begincodespacerange <0000> <ffff> endcodespacerange 1 beginbfrange <0001> <0020> [${[...CANARY].map((letter) => `<${hex(wide(letter))}>`).join(" ")}] endbfrange`;
    assertFound(pageWith(wideShow, { 5: font("/Subtype /Type0 /ToUnicode 7 0 R"), 7: ["", table] }));
  });
  test("with named letters are read", () => {
    const encoding = `/Encoding << /Differences [1 ${names} /comma /eacute] >>`;
    assertFound(pageWith(show, { 5: font(`/Subtype /Type1 /FontDescriptor 9 0 R ${encoding}`), ...embedded }));
    assertFound(
      pageWith(show, {
        5: font("/Subtype /Type1 /Encoding 7 0 R"),
        7: `<< /Differences [1 ${names.replace("/two", "/uni0032")}] >>`,
      }),
    );
  });

  const unknown: [string, string][] = [
    ["two-byte codes without a list", "/Subtype /Type0 /Encoding /Identity-H"],
    ["an embedded font without an encoding", "/Subtype /TrueType /FontDescriptor 9 0 R"],
    [
      "letters with private names",
      `/Subtype /Type1 /Encoding << /Differences [1 ${names.replaceAll("/T", "/g20")}] >>`,
    ],
    ["old-style digits", `/Subtype /Type1 /Encoding << /Differences [1 ${names.replace("/two", "/twooldstyle")}] >>`],
    ["drawn letters, whatever they are called", `/Subtype /Type3 /Encoding << /Differences [1 ${names}] >>`],
    ["a symbol font", "/Subtype /Type1 /BaseFont /Symbol"],
    ["a list with private letters", "/Subtype /Type0 /ToUnicode 7 0 R"],
    ["codes of different lengths", "/Subtype /Type0 /ToUnicode 8 0 R"],
  ];
  for (const [name, entries] of unknown) {
    test(`${name} are unread`, () => {
      const table = "begincodespacerange <00> <ff> endcodespacerange beginbfrange <01> <20> <e000> endbfrange";
      const mixed =
        "begincodespacerange <00> <7f> <8000> <ffff> endcodespacerange beginbfrange <01> <20> <0041> endbfrange";
      const body = pageWith(show, { 5: `<< /Type /Font ${entries} >>`, 7: ["", table], 8: ["", mixed], ...embedded });
      assertUnread(body, /does not say which letters/);
    });
  }
  test("are not needed for a page that shows nothing in them", () => {
    assertClean(pageWith("BT /F9 12 Tf ET", { 5: font("/Subtype /Type0") }));
  });
});

describe("PDFs are unread when", () => {
  const show = `BT /F1 12 Tf (nothing) Tj ET`;
  const cases: [string, Buffer, RegExp][] = [
    ["a page part is missing", pageWith(show, { 3: page("9 0 R") }), /missing/],
    ["one of several page parts is missing", pageWith(show, { 3: page("[4 0 R 9 0 R]") }), /missing/],
    ["a font is missing", pageWith(show.replace("F1", "F9")), /font that is not in the file/],
    ["text is shown before a font is set", pageWith("BT (nothing) Tj ET"), /font that is not in the file/],
    ["text belongs to no page", pageWith("", { 7: ["", show] }), /belongs to no page/],
    ["the end is missing", pageWith(show).subarray(0, -8), /end is missing/],
    ["there is nothing in it", pdf({}), /damaged/],
    ["an object does not end", pageWith(show, { 7: "<< /A 1 >> x" }), /damaged/],
    ["a page has unknown operators", pageWith("BT /F1 12 Tf (nothing) Tz ET foo"), /pages is damaged/],
    ["the compression is unknown", pageWith("", { 4: ["/Filter /LZWDecode", "x"] }), /not supported/],
    [
      "the data was changed before packing",
      pageWith("", { 4: ["/Filter /FlateDecode /DecodeParms << /Predictor 12 >>", deflateSync(show)] }),
      /not supported/,
    ],
    [
      "packed data is damaged",
      pageWith("", { 4: ["/Filter /FlateDecode", deflateSync(show).subarray(0, -6)] }),
      /damaged/,
    ],
    [
      "base 85 has a wrong character",
      pageWith("", {
        7: ["/Type /EmbeddedFile /Filter /ASCII85Decode", "DJsW./6}G55u'^D=[>AA6q'R884lNK9hnM^;H$Op<``BY1G!H["],
      }),
      /damaged/,
    ],
    ["packed objects are not counted", pageWith("", { 7: ["/Type /ObjStm /First 4", "9 0 (x)"] }), /damaged/],
    ["packed objects are missing", pageWith("", { 7: ["/Type /ObjStm /N 2 /First 4", "9 0 (x)"] }), /damaged/],
    [
      "a font lists more letters than there are",
      pageWith(show, {
        5: "<< /Type /Font /Subtype /Type1 /ToUnicode 7 0 R >>",
        7: ["", "1 beginbfrange <00> <ffffffff> <0041> endbfrange"],
      }),
      /fonts is damaged/,
    ],
    ["it holds a file that is", pageWith("", { 7: ["/Type /EmbeddedFile", "\0\x01"] }), /not text/],
    ["a hex string has other letters in it", pageWith("BT /F1 12 Tf <41xy> Tj ET"), /damaged/],
  ];
  for (const [name, body, reason] of cases) test(name, () => assertUnread(body, reason));
});

test("PDF parts that hold no text by definition are skipped, and pictures are counted", () => {
  const bytes = Buffer.from([0, 1, 2, 3, 0xff]);
  const profile = Buffer.concat([Buffer.alloc(36), Buffer.from("acsp"), bytes]);
  const { unread, pictures } = look(
    pageWith("", {
      7: ["/Subtype /Image /Filter /DCTDecode", bytes],
      8: ["/FunctionType 0", bytes],
      9: ["/ShadingType 4", bytes],
      10: ["/N 3", profile],
      11: "[/Indexed /DeviceRGB 1 12 0 R]",
      12: ["", bytes],
      13: "<< /FontFile3 14 0 R /CIDSet 15 0 R /CIDToGIDMap 16 0 R >>",
      14: ["", bytes],
      15: ["", bytes],
      16: ["", bytes],
      17: ["/Type /XRef", bytes],
      18: "<< /Type /Font /Subtype /Type3 /CharProcs << /a 19 0 R >> >>",
      19: ["", Buffer.concat([Buffer.from("8 0 0 0 8 8 d1 BI /W 8 /H 5 ID "), bytes, Buffer.from(" EI")])],
    }),
  );
  assert.deepEqual([unread, pictures], [[], 1]);
});

test("the built-in encodings are trusted, and nothing else is", () => {
  const show = `BT /F1 12 Tf [(${FIRST}) (${SECOND})] TJ ET`;
  for (const encoding of ["/WinAnsiEncoding", "/MacRomanEncoding", "/StandardEncoding"]) {
    assertFound(pageWith(show, { 5: HELVETICA.replace("/WinAnsiEncoding", encoding) }));
  }
  assertFound(pageWith(show, { 5: HELVETICA.replace("/Encoding /WinAnsiEncoding", "") }));
  assertUnread(pageWith(show, { 5: HELVETICA.replace("/WinAnsiEncoding", "/Private") }), /which letters/);
});

describe("PDF values", () => {
  const strings: [string, string][] = [
    ["(a (b) c)", "a (b) c"],
    ["(\\(\\)\\\\\\n)", "()\\\n"],
    ["(\\53\\053\\0053)", "++\x053"],
    ["(a\\\nb\\\r\nc\\\rd)", "abcd"],
    ["<41 42\n4>", "AB@"],
    ["% a comment (\n(a)", "a"],
  ];
  for (const [text, value] of strings) {
    test(`${JSON.stringify(text)} is read`, () => assert.deepEqual(new Parser(text).next(), new PdfString(value)));
  }
  for (const text of ["(a", "(a\\", "<41", "<4x>", "[1 2", "[1 obj]", "<< /A 1", "<< /A >>", "<< 1 2 >>"]) {
    test(`${text} is damaged`, () => assert.throws(() => new Parser(text).next(), /damaged/));
  }
  test("a picture that does not end is damaged", () => {
    assert.throws(() => new Parser("\0\xff E").skipInlineImage(), /damaged/);
  });
});

/** Two bytes per letter, as PDF writes text outside the page content. */
function wide(text: string): string {
  return [...text].map((letter) => `\0${letter}`).join("");
}
function page(contents: string): string {
  return `<< /Type /Page /Parent 2 0 R /Contents ${contents} >>`;
}
function packed(object: string): [string, Buffer] {
  return ["/Type /ObjStm /N 1 /First 5 /Filter /FlateDecode", deflateSync(`20 0 ${object}`)];
}
function packedText(text: string): string {
  return deflateSync(text).toString("latin1");
}
