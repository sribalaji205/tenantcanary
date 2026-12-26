# Sample files

Made on 26 Dec 2026, to test the readers against files that this project did not write itself. Each one holds the canary
`TPCANARYABCDEFGHJKLMNPQRSTUVWX23` in a packed or encoded form. All data is made up.

| File | Made with | Why it is here |
|---|---|---|
| `chrome.pdf` | Chrome 159, print to PDF | The usual way to turn HTML into a PDF. Letters are numbers from an embedded font |
| `libreoffice.pdf` | LibreOffice 26.8 | Embedded font, lengths kept in other objects |
| `pdfkit.pdf` | PDFKit | Built-in font, text split for spacing |
| `pdf-lib-form.pdf` | pdf-lib | Objects packed inside other objects, and a form field |
| `reportlab.pdf` | ReportLab 5.2 | Two layers of encoding |
| `pdfkit-encrypted.pdf` | PDFKit | Must be reported as unread |
| `libreoffice.xlsx`, `libreoffice.ods` | LibreOffice 26.8 | The second one holds a preview picture |
| `exceljs.xlsx` | ExcelJS, streaming | Sizes are written after the data |
| `xlsxwriter-half-bold.xlsx` | XlsxWriter 3.3 | The canary is split over a bold and a normal part |
| `docx.docx` | docx | Word document |

The PDFs embed parts of Liberation Sans (SIL Open Font License) or no font at all.
