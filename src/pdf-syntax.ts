import { Unreadable } from "./unreadable.ts";

// A PDF name is a string that starts with its slash, such as "/Type". The other kinds have a type of their own.
export type Dict = Map<string, Value>;
export type Value = string | number | Dict | Value[] | PdfString | Ref | Keyword;

export class PdfString {
  /** One character per byte. What the bytes mean depends on the font they are shown in. */
  readonly bytes: string;
  constructor(bytes: string) {
    this.bytes = bytes;
  }
}

/** Points to another object: "7 0 R". */
export class Ref {
  readonly number: number;
  constructor(number: number) {
    this.number = number;
  }
}

/** Anything else: true, null, endobj, and the drawing operators of a page. */
export class Keyword {
  readonly word: string;
  constructor(word: string) {
    this.word = word;
  }
}

const SPACE = "\\0\\t\\n\\f\\r ";
const SPACE_OR_COMMENT = new RegExp(`(?:[${SPACE}]+|%[^\\r\\n]*)*`, "y");
const WORD = new RegExp(`[^${SPACE}()<>[\\]{}/%]*`, "y");
const PLAIN_CHARACTERS = /[^()\\]+/y;
const ESCAPED = /[0-7]{1,3}|\r\n|[\s\S]/y;
const INLINE_IMAGE_END = new RegExp(`[${SPACE}]EI(?=[${SPACE}]|$)`, "g");
/** A line end after a backslash only wraps a long string. */
const ESCAPES: Record<string, string> = { n: "\n", r: "\r", t: "\t", b: "\b", f: "\f", "\n": "", "\r": "", "\r\n": "" };

/** Reads PDF values one after another. The same syntax is used for objects, page content and letter tables. */
export class Parser {
  readonly text: string;
  at: number;

  constructor(text: string, at = 0) {
    this.text = text;
    this.at = at;
  }

  /** The next value, or undefined at the end. */
  next(): Value | undefined {
    this.take(SPACE_OR_COMMENT);
    const character = this.text[this.at];
    if (character === undefined) return undefined;
    if (!"()<>[]{}/".includes(character)) {
      const word = this.take(WORD);
      const number = Number(word);
      return Number.isNaN(number) ? new Keyword(word) : number;
    }
    this.at++;
    if (character === "/") return `/${this.take(WORD).replace(/#([0-9a-f]{2})/gi, (_, hex) => fromHex(hex))}`;
    if (character === "(") return new PdfString(this.literal());
    if (character === "[") return this.list("]");
    if (character === "<") {
      if (this.text[this.at] === "<") {
        this.at++;
        return toDict(this.list(">>"));
      }
      const end = this.text.indexOf(">", this.at);
      if (end < 0) throw new Unreadable("it is damaged");
      const digits = this.text.slice(this.at, end);
      this.at = end + 1;
      return new PdfString(fromHex(digits));
    }
    if (character === ">" && this.text[this.at] === ">") {
      this.at++;
      return new Keyword(">>");
    }
    return new Keyword(character);
  }

  /** Skips the pixels of a picture that is part of the page content. */
  skipInlineImage(): void {
    INLINE_IMAGE_END.lastIndex = this.at;
    if (!INLINE_IMAGE_END.test(this.text)) throw new Unreadable("it is damaged");
    this.at = INLINE_IMAGE_END.lastIndex;
  }

  private take(pattern: RegExp): string {
    pattern.lastIndex = this.at;
    const found = pattern.exec(this.text)?.[0] ?? "";
    this.at += found.length;
    return found;
  }

  private list(close: string): Value[] {
    const values: Value[] = [];
    for (;;) {
      const value = this.next();
      if (value === undefined) throw new Unreadable("it is damaged");
      if (!(value instanceof Keyword)) values.push(value);
      else if (value.word === close) return values;
      else if (value.word === "R") values.push(new Ref(Number(values.splice(-2)[0])));
      else if (/^(true|false|null)$/.test(value.word)) values.push(value);
      else throw new Unreadable("it is damaged");
    }
  }

  /** The rest of a string in brackets. Brackets inside it are allowed when they come in pairs. */
  private literal(): string {
    let result = "";
    for (let open = 1; ; ) {
      result += this.take(PLAIN_CHARACTERS);
      const character = this.text[this.at++];
      if (character === undefined) throw new Unreadable("it is damaged");
      if (character === ")" && --open === 0) return result;
      if (character === "(") open++;
      if (character !== "\\") {
        result += character;
        continue;
      }
      const escaped = this.take(ESCAPED);
      const isOctal = /^[0-7]/.test(escaped);
      result += isOctal ? String.fromCharCode(Number.parseInt(escaped, 8) & 0xff) : (ESCAPES[escaped] ?? escaped);
    }
  }
}

function toDict(values: Value[]): Dict {
  const dict: Dict = new Map();
  for (let i = 0; i < values.length; i += 2) {
    const [key, value] = [values[i], values[i + 1]];
    if (typeof key !== "string" || value === undefined) throw new Unreadable("it is damaged");
    dict.set(key, value);
  }
  return dict;
}

export function fromHex(text: string): string {
  const digits = text.replace(/[\0\s]+/g, "");
  if (!/^[0-9a-f]*$/i.test(digits)) throw new Unreadable("it is damaged");
  return Buffer.from(digits.length % 2 ? `${digits}0` : digits, "hex").toString("latin1");
}
