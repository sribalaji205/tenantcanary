import { deflateSync } from "node:zlib";
import { pageWith, zip } from "../../test/build-files.ts";

export interface Row {
  readonly note: string;
  readonly cents: number;
}

export const MEDIA_TYPES = {
  csv: "text/csv",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pdf: "application/pdf",
} as const;

export type Format = keyof typeof MEDIA_TYPES;

export const isFormat = (value: unknown): value is Format =>
  typeof value === "string" && Object.hasOwn(MEDIA_TYPES, value);

/** Small stand-ins for the export libraries that a real app would use. */
export const WRITERS: Record<Format, (rows: readonly Row[]) => Buffer> = {
  csv: (rows) =>
    Buffer.from(
      ["note,cents", ...rows.map((row) => `"${row.note.replaceAll('"', '""')}",${row.cents}`), ""].join("\r\n"),
    ),

  xlsx: (rows) => {
    const cells = [{ note: "note", cents: "cents" }, ...rows].map(
      (row) =>
        `<row><c t="inlineStr"><is><t>${escapeXml(row.note)}</t></is></c><c t="inlineStr"><is><t>${row.cents}</t></is></c></row>`,
    );
    const office = "http://schemas.openxmlformats.org";
    const part = (name: string, body: string) => ({
      name,
      body: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>${body}`,
    });
    const relation = (id: string, kind: string, target: string): string =>
      `<Relationships xmlns="${office}/package/2006/relationships"><Relationship Id="${id}" Type="${office}/officeDocument/2006/relationships/${kind}" Target="${target}"/></Relationships>`;
    const type = (path: string, kind: string): string =>
      `<Override PartName="${path}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.${kind}+xml"/>`;
    return zip([
      part(
        "[Content_Types].xml",
        `<Types xmlns="${office}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>${type("/xl/workbook.xml", "sheet.main")}${type("/xl/worksheets/sheet1.xml", "worksheet")}</Types>`,
      ),
      part("_rels/.rels", relation("r1", "officeDocument", "xl/workbook.xml")),
      part(
        "xl/workbook.xml",
        `<workbook xmlns="${office}/spreadsheetml/2006/main" xmlns:r="${office}/officeDocument/2006/relationships"><sheets><sheet name="Report" sheetId="1" r:id="r1"/></sheets></workbook>`,
      ),
      part("xl/_rels/workbook.xml.rels", relation("r1", "worksheet", "worksheets/sheet1.xml")),
      part(
        "xl/worksheets/sheet1.xml",
        `<worksheet xmlns="${office}/spreadsheetml/2006/main"><sheetData>${cells.join("")}</sheetData></worksheet>`,
      ),
    ]);
  },

  pdf: (rows) => {
    const lines = ["Report", ...rows.map((row) => `${row.note}  ${row.cents}`)];
    const drawn = lines.map((line) => `(${line.replace(/[\\()]/g, "\\$&")}) Tj T*`).join("\n");
    return pageWith("", {
      3: "<< /Type /Page /Parent 2 0 R /Contents 4 0 R /MediaBox [0 0 595 842] >>",
      4: ["/Filter /FlateDecode", deflateSync(`BT /F1 11 Tf 14 TL 50 780 Td\n${drawn}\nET`)],
    });
  },
};

const escapeXml = (text: string): string =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
