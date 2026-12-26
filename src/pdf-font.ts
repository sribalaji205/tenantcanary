import { contentOf, type PdfFile } from "./pdf-file.ts";
import { type Dict, Keyword, Parser, PdfString, type Value } from "./pdf-syntax.ts";
import { Unreadable } from "./unreadable.ts";

/** Turns the codes that a page shows into letters. Throws when a code could be any letter. */
export type Letters = (codes: string) => string;

export function lettersOf(font: Dict, file: PdfFile): Letters {
  const composite = font.get("/Subtype") === "/Type0";
  const table = font.has("/ToUnicode")
    ? readTable(file.streams(font.get("/ToUnicode")).map(contentOf).join("\n"))
    : undefined;
  const fallback = letterFromEncoding(font, file);
  const size = composite ? table?.codeSize : 1;
  if (!size) return unknownLetter;
  return (codes) => {
    let letters = "";
    for (let at = 0; at < codes.length; at += size) {
      const code = codeOf(codes.slice(at, at + size));
      const known = table?.letters.get(code);
      // Private characters and U+FFFD are how a font says that it does not know.
      letters += known === undefined || /[\0\ufffd\ue000-\uf8ff]/.test(known) ? fallback(code) : known;
    }
    return letters;
  };
}

/** A string that is not shown on a page, such as a title or a form field. */
export function plainText({ bytes }: PdfString): string {
  return bytes.startsWith("\xfe\xff") ? fromUtf16(bytes) : bytes;
}

const fromUtf16 = (bytes: string): string =>
  bytes.length % 2 ? bytes : Buffer.from(bytes, "latin1").swap16().toString("utf16le");

const codeOf = (bytes: string): number => [...bytes].reduce((code, byte) => code * 256 + byte.charCodeAt(0), 0);

function unknownLetter(): never {
  throw new Unreadable("some of its text uses a font that does not say which letters it shows");
}

/** The font's own list of what each code means. `codeSize` is undefined when codes have different sizes. */
function readTable(table: string): { letters: Map<number, string>; codeSize: number | undefined } {
  const letters = new Map<number, string>();
  const sizes = new Set<number>();
  const parser = new Parser(table);
  let values: Value[] = [];
  const bytes = (value: Value | undefined): string => {
    if (!(value instanceof PdfString)) throw new Unreadable("one of its fonts is damaged");
    return value.bytes;
  };
  for (let value = parser.next(); value !== undefined; value = parser.next()) {
    if (!(value instanceof Keyword)) {
      values.push(value);
      continue;
    }
    if (value.word === "endcodespacerange") {
      for (const size of values) sizes.add(bytes(size).length);
    } else if (value.word === "endbfchar") {
      for (let i = 0; i < values.length; i += 2) letters.set(codeOf(bytes(values[i])), fromUtf16(bytes(values[i + 1])));
    } else if (value.word === "endbfrange") {
      for (let i = 0; i < values.length; i += 3) {
        const [from, to, target] = [codeOf(bytes(values[i])), codeOf(bytes(values[i + 1])), values[i + 2]];
        if (to - from > 0xffff) throw new Unreadable("one of its fonts is damaged");
        for (let code = from; code <= to; code++) {
          if (Array.isArray(target)) letters.set(code, fromUtf16(bytes(target[code - from])));
          else letters.set(code, addToLast(fromUtf16(bytes(target)), code - from));
        }
      }
    }
    values = [];
  }
  return { letters, codeSize: sizes.size === 1 ? [...sizes][0] : undefined };
}

const addToLast = (text: string, offset: number): string =>
  text.slice(0, -1) + String.fromCharCode(text.charCodeAt(text.length - 1) + offset);

/** For fonts without a list. Works only when the codes are known to be ordinary letters, or the letters are named. */
function letterFromEncoding(font: Dict, file: PdfFile): (code: number) => string {
  if (!/^\/(Type1|MMType1|TrueType)$/.test(String(font.get("/Subtype")))) return unknownLetter;
  const encoding = file.resolve(font.get("/Encoding"));
  const custom = encoding instanceof Map ? encoding : undefined;
  const base = custom ? custom.get("/BaseEncoding") : encoding;
  const embedded = [...(file.dict(font.get("/FontDescriptor"))?.keys() ?? [])].some((key) => /^\/FontFile/.test(key));
  const ordinary = base
    ? /^\/(WinAnsi|MacRoman|Standard)Encoding$/.test(String(base))
    : !embedded && !/Symbol|Dingbats/.test(String(font.get("/BaseFont")));

  const names = new Map<number, string>();
  const differences = file.resolve(custom?.get("/Differences"));
  let next = 0;
  for (const item of Array.isArray(differences) ? differences : []) {
    if (typeof item === "number") next = item;
    else names.set(next++, String(item).slice(1));
  }
  return (code) => {
    const name = names.get(code);
    if (name !== undefined) return letterNamed(name);
    return ordinary ? String.fromCharCode(code) : unknownLetter();
  };
}

const DIGITS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];
const NOT_A_LETTER_OR_DIGIT = new RegExp(
  "^(space|exclam|quote(dbl|single|left|right)|quotedbl(left|right)|numbersign|dollar|percent|ampersand|" +
    "(paren|bracket|brace)(left|right)|asterisk|plus|comma|hyphen|minus|period|slash|colon|semicolon|less|equal|" +
    "greater|question|at|backslash|underscore|bar|bullet|endash|emdash|ellipsis|Euro|" +
    "[A-Za-z](acute|grave|circumflex|dieresis|tilde|ring|cedilla|caron))$",
);

/** "A" and "seven" say what they are, and so does "comma". A name like "g23" could be any letter. */
function letterNamed(name: string): string {
  if (/^([A-Za-z]|ff|ff?[il])$/.test(name)) return name;
  if (DIGITS.includes(name)) return String(DIGITS.indexOf(name));
  if (/^uni[0-9A-F]{4}$/.test(name)) return String.fromCharCode(Number.parseInt(name.slice(3), 16));
  return NOT_A_LETTER_OR_DIGIT.test(name) ? " " : unknownLetter();
}
