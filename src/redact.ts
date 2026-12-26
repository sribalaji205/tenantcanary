const MAX_LENGTH = 500;

/** Makes a name or an error message safe to log: no signed-URL parameters, URL passwords or authorization values. */
export function redact(text: string): string {
  return text
    .slice(0, MAX_LENGTH)
    .replace(/([a-z][a-z0-9+.-]*:\/\/)[^\s/@]+@/gi, "$1[redacted]@")
    .replace(/\?[^\s"'<>?]*=[^\s"'<>]*/g, "?[redacted]")
    .replace(/\b(bearer|basic)\s+[\w.~+/=-]+/gi, "$1 [redacted]");
}
