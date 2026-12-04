import path from "path";

/*
Shared text extraction for knowledge ingestion.
Supports .txt/.md (utf8) and .pdf (pdf-parse, optional dependency).
Accepts a Buffer + filename (used by both CLI and upload endpoint).
*/

// Markers must match what chunkText() in ingestKnowledge.js detects:
// a form feed or a line starting with "Page N".
const pageMarker = (n) => `\n\n\f\nPage ${n}\n\n`;

export const extractTextFromBuffer = async (buffer, filename) => {
  const ext = path.extname(filename || "").toLowerCase();

  if (ext === ".pdf") {
    let PDFParse;
    try {
      ({ PDFParse } = await import("pdf-parse"));
    } catch {
      throw new Error(
        "PDF extraction unavailable — install pdf-parse: npm i pdf-parse",
      );
    }
    const parser = new PDFParse({ data: new Uint8Array(buffer) });
    try {
      const result = await parser.getText();
      const raw = result.text || "";
      // Preserve page boundaries so chunks can record page numbers.
      // Most PDFs emit \f between pages; some (e.g. WHO packages) only
      // have "-- N of M --" running footers — split on those instead.
      let pages = raw.split("\f");
      if (pages.length <= 1) {
        const markerParts = raw.split(/--\s*\d+\s+of\s+\d+\s*--/);
        if (markerParts.length > 2) pages = markerParts;
      }
      return pages
        .map((p, i) => `${pageMarker(i + 1)}${p}`)
        .join("")
        .trim();
    } finally {
      await parser.destroy();
    }
  }

  if ([".txt", ".md", ".markdown", ".text"].includes(ext) || !ext) {
    return buffer.toString("utf8");
  }

  throw new Error(`Unsupported file type: ${ext || "unknown"}`);
};
