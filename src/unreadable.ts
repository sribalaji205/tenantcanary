/** A file, or a part of one, that could not be read. The message completes the sentence "report.pdf: …". */
export class Unreadable extends Error {
  override readonly name = "Unreadable";
}
