import { contentOf, PdfFile, type PdfObject, unpack } from "./pdf-file.ts";
import { type Letters, lettersOf, plainText } from "./pdf-font.ts";
import { type Dict, Keyword, Parser, PdfString, Ref, type Value } from "./pdf-syntax.ts";
import { Unreadable } from "./unreadable.ts";

export interface PdfContent {
  /** All text in the file. Spaces are left out, because a long word can be split over two lines. */
  readonly text: string;
  /** Attachments, metadata and other streams that are not page content. */
  readonly files: readonly Buffer[];
  readonly pictures: number;
}

/** Keys that point to streams without text: fonts, and the tables that belong to them. */
const FONT_DATA = /^\/(FontFile[23]?|ToUnicode|CIDToGIDMap|CIDSet|JBIG2Globals)$/;
const SHOWS_TEXT = /\bBT\b[\s\S]*\bT[jJ]\b/;
/** All page operators there are. Anything else means that the page was not decoded correctly. */
const OPERATOR = new RegExp(
  "^([bBf]\\*?|BDC|BI|BMC|BT|BX|c|cm|CS|cs|d[01]?|Do|DP|EI|EMC|ET|EX|F|G|g|gs|h|i|ID|j|J|K|k|l|m|M|MP|n|q|Q|re|RG|rg|" +
    "ri|s|S|SCN?|scn?|sh|T[*cdDfjJLmrswz]|v|w|W\\*?|y|'|\")$",
);

/**
 * Reads a PDF. Every stream in the file must be accounted for and every letter must be known. Otherwise it throws,
 * because text that was silently skipped would look like a file without a leak.
 */
export function readPdf(bytes: Buffer): PdfContent {
  const file = new PdfFile(bytes);
  // Kept apart, because a note between two halves of a drawn word would split it.
  const drawn: string[] = [];
  const notes: string[] = [];
  const files: Buffer[] = [];
  let pictures = 0;

  const done = new Set<PdfObject>();
  const notText = new Set<number>();
  const drawnLetters = new Map<number, Dict>();
  for (const { value } of file.objects) {
    walk(value, (part) => {
      if (part instanceof PdfString) notes.push(plainText(part));
      if (Array.isArray(part) && part[0] === "/Indexed" && part[3] instanceof Ref) notText.add(part[3].number);
      if (!(part instanceof Map)) return;
      for (const [key, target] of part) if (target instanceof Ref && FONT_DATA.test(key)) notText.add(target.number);
      for (const drawing of file.dict(part.get("/CharProcs"))?.values() ?? []) {
        if (drawing instanceof Ref) drawnLetters.set(drawing.number, part);
      }
    });
  }

  const fonts = new Map<Dict, Letters>();
  const readText = createTextReader(file, fonts, drawn, notes);

  // Pages first: only a page knows which fonts its content uses.
  for (const { value: page } of file.objects) {
    if (!(page instanceof Map) || page.get("/Type") !== "/Page" || !page.has("/Contents")) continue;
    const contents = file.resolve(page.get("/Contents"));
    const parts = (Array.isArray(contents) ? contents : [page.get("/Contents")]).flatMap((part) => file.streams(part));
    for (const part of parts) done.add(part);
    readText(parts.map(contentOf).join("\n"), page);
  }

  for (const object of file.objects) {
    const { value: dict, stream, number } = object;
    if (!stream || !(dict instanceof Map) || done.has(object) || notText.has(number)) continue;
    const [type, subtype] = [dict.get("/Type"), dict.get("/Subtype")];
    if (type === "/XRef" || type === "/ObjStm" || dict.has("/FunctionType") || dict.has("/ShadingType")) continue;
    const drawing = drawnLetters.get(number) ?? (subtype === "/Form" || dict.has("/PatternType") ? dict : undefined);
    if (subtype === "/Image") pictures++;
    else if (drawing) readText(contentOf(object), drawing);
    else {
      const body = unpack(object);
      const isColourProfile = body.toString("latin1", 36, 40) === "acsp";
      if (type !== "/EmbeddedFile" && SHOWS_TEXT.test(body.toString("latin1"))) {
        throw new Unreadable("some of its text belongs to no page");
      }
      if (!isColourProfile) files.push(body);
    }
  }
  const text = [drawn.join(""), ...notes].map((part) => part.replace(/\s+/g, "")).join("\n");
  return { text, files, pictures };
}

/** Returns a function that collects the text drawn by a page, or by a reusable part of one, and the notes in it. */
function createTextReader(file: PdfFile, known: Map<Dict, Letters>, drawn: string[], notes: string[]) {
  return (content: string, owner: Dict): void => {
    const resources = file.dict(file.inherited(owner, "/Resources"));
    const fonts = file.dict(resources?.get("/Font"));
    const states = file.dict(resources?.get("/ExtGState"));
    let font: Dict | undefined;
    const saved: (Dict | undefined)[] = [];

    const show = (value: Value | undefined): void => {
      if (!(value instanceof PdfString)) return;
      if (!font) throw new Unreadable("some of its text uses a font that is not in the file");
      const letters = known.get(font) ?? lettersOf(font, file);
      known.set(font, letters);
      drawn.push(letters(value.bytes));
    };

    const parser = new Parser(content);
    let operands: Value[] = [];
    for (let value = parser.next(); value !== undefined; value = parser.next()) {
      if (!(value instanceof Keyword)) {
        operands.push(value);
        continue;
      }
      if (!OPERATOR.test(value.word)) throw new Unreadable("one of its pages is damaged");
      const last = operands.at(-1);
      switch (value.word) {
        case "q":
          saved.push(font);
          break;
        case "Q":
          font = saved.pop();
          break;
        case "Tf":
          font = file.dict(fonts?.get(String(operands[0])));
          break;
        case "gs": {
          const change = file.resolve(file.dict(states?.get(String(last)))?.get("/Font"));
          if (Array.isArray(change)) font = file.dict(change[0]);
          break;
        }
        case "Tj":
        case "'":
        case '"':
          show(last);
          break;
        case "TJ":
          if (Array.isArray(last)) last.forEach(show);
          break;
        case "BDC": // can carry the text in readable form next to the drawn letters
          if (last) walk(last, (part) => part instanceof PdfString && notes.push(plainText(part)));
          break;
        case "ID":
          parser.skipInlineImage();
          break;
      }
      operands = [];
    }
  };
}

/** Visits a value and everything inside it, without following references. */
function walk(value: Value, visit: (part: Value) => void): void {
  visit(value);
  if (value instanceof Map || Array.isArray(value)) for (const part of value.values()) walk(part, visit);
}
