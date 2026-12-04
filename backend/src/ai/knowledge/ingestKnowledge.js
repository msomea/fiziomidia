import AIKnowledgeDocument from "../../models/AIKnowledgeDocument.js";
import AIKnowledgeChunk from "../../models/AIKnowledgeChunk.js";

/*
Knowledge ingestion — splits source text into retrievable chunks and
stores them under an AIKnowledgeDocument. Documents start in
"discovered" status; they only become retrievable after the governance
workflow (licence → clinical → language review → approved + approvedForAI).

PDF extraction is handled by the caller (scripts/ingestKnowledge.js);
this module works on plain text/markdown.
*/

const CHUNK_SIZE = 1200; // chars
const CHUNK_OVERLAP = 150; // chars

/*
Front/back-matter removal — PDF extraction preserves page markers
("\n\n\f\nPage N\n\n"), so we can drop whole noise pages (licence,
credits, contents, references) before chunking. Pages that don't match
are kept verbatim.
*/
const LICENCE_RE =
  /(creative commons|all rights reserved|licensed under|licence:|license:|©\s*\d{4}|copyright\s+©|isbn\s*[:\d-])/i;
const TOC_HEADING_RE =
  /^\s*(contents|table of contents|foreword|preface|acknowledg(e)?ments|abbreviations|list of (figures|tables|boxes))\b/im;
// Allow multi-level numeric prefixes: "12 1.4        References"
const REFERENCES_HEADING_RE =
  /^[\d.\s\t]{0,20}(references|bibliography|further reading|selected readings|endnotes)\b/im;
// Contributor lists / ethics declarations — never useful to the agent.
// Unanchored: headings carry multi-level numbers ("18 1.3 Members of…")
// and annex prefixes ("Annex 2. Summary of declarations of interest").
const BACK_MATTER_RE =
  /(members of the working groups?|declarations? of interest|disclosure of interest)/i;
const TOC_DOT_LEADER_RE = /\.{4,}|…{2,}|\.{2,}\s*\d+\s*$/;
// Citations: "Author A. Title. Journal, 2020." style lines
const CITATION_RE = /\b(19|20)\d{2}[a-z]?\.?\s*$|doi\s*[:/]|https?:\/\/\S+/i;

const pageLooksLikeList = (page) => {
  const lines = page.split("\n").map((l) => l.trim()).filter(Boolean);
  if (lines.length < 3) return false;
  const shortLines = lines.filter((l) => l.length < 80).length;
  const dotLeaderLines = lines.filter((l) => TOC_DOT_LEADER_RE.test(l)).length;
  return dotLeaderLines >= 2 || shortLines / lines.length > 0.8;
};

const isNoisePage = (page) => {
  const text = page.trim();
  // Near-empty pages (blanks, covers with just a logo) carry nothing
  if (text.length < 60) return true;
  // Licence/credits pages are short and boilerplate-heavy
  if (LICENCE_RE.test(page) && page.length < 4000) return true;
  // Contributor lists and conflict-of-interest declarations
  if (BACK_MATTER_RE.test(page) && page.length < 8000) return true;
  // TOC / front matter: heading + list-like layout
  if (TOC_HEADING_RE.test(page) && pageLooksLikeList(page)) return true;
  // References: heading + citation-dense lines
  if (REFERENCES_HEADING_RE.test(page)) {
    const lines = page.split("\n").filter((l) => l.trim());
    const citationLines = lines.filter((l) => CITATION_RE.test(l)).length;
    if (citationLines / Math.max(lines.length, 1) > 0.3) return true;
    if (pageLooksLikeList(page)) return true;
  }
  return false;
};;;;

/**
 * Remove noise pages (licence, contents, references) from extracted text.
 * Page markers inserted by extractTextFromBuffer are preserved for kept
 * pages so chunk page numbers stay accurate-ish (they reflect kept order).
 */
export const cleanKnowledgeText = (text) => {
  if (!text) return text;
  // Split keeping the "Page N" markers: [pre, marker+page, marker+page, ...]
  const parts = text.split(/(\n\n\f\nPage \d+\n\n)/);
  if (parts.length <= 1) {
    // No page markers (plain txt/md) — fall back to whole-text check
    return isNoisePage(text) ? "" : text;
  }
  // parts alternates: [preamble, marker1, page1, marker2, page2, ...]
  // — each marker precedes the page content it labels.
  const kept = [];
  for (let i = 0; i < parts.length; i++) {
    const isMarker = /^\n\n\f\nPage \d+\n\n$/.test(parts[i]);
    if (isMarker) {
      const page = parts[i + 1] || "";
      if (!isNoisePage(page)) kept.push(parts[i] + page);
      i++; // consume the page content
    } else if (parts[i].trim()) {
      kept.push(parts[i]); // preamble before the first marker
    }
  }
  return kept.join("").trim();
};

/**
 * Split text into overlapping chunks on paragraph/sentence boundaries.
 * Tracks approximate page numbers when the text contains form feeds (\f)
 * or "Page N" markers from PDF extraction.
 */
export const chunkText = (text) => {
  const normalized = text.replace(/\r\n/g, "\n").trim();
  if (!normalized) return [];

  // Split into blocks by blank lines, keeping page markers
  const blocks = normalized.split(/\n{2,}/).map((b) => b.trim()).filter(Boolean);

  const chunks = [];
  let current = "";
  let page = 1;

  const push = () => {
    if (current.trim()) {
      chunks.push({ content: current.trim(), page });
      // overlap: keep tail of current chunk
      current = current.slice(-CHUNK_OVERLAP);
    }
  };

  for (const rawBlock of blocks) {
    let block = rawBlock;
    // Detect page breaks from PDF extraction (form feed or "Page N" header)
    const pageMatch = block.match(/^\f|^Page\s+(\d+)/im);
    if (pageMatch) {
      const m = block.match(/^Page\s+(\d+)/im);
      if (m) page = parseInt(m[1], 10);
      push();
      current = "";
      // Strip the marker itself — a block that is ONLY a page marker
      // ("Page 50", "\f") carries no content and must not become a chunk.
      block = block
        .replace(/^\f+/gim, "")
        .replace(/^Page\s+\d+\s*$/gim, "")
        .trim();
      if (!block) continue;
    }

    if ((current + "\n\n" + block).length > CHUNK_SIZE && current) {
      push();
    }
    current = current ? `${current}\n\n${block}` : block;
  }
  push();

  // Hard-split any oversized chunks
  const finalChunks = [];
  for (const c of chunks) {
    if (c.content.length <= CHUNK_SIZE * 1.5) {
      finalChunks.push(c);
    } else {
      for (let i = 0; i < c.content.length; i += CHUNK_SIZE - CHUNK_OVERLAP) {
        finalChunks.push({
          content: c.content.slice(i, i + CHUNK_SIZE),
          page: c.page,
        });
      }
    }
  }
  return finalChunks;
};

/**
 * Ingest a document: upsert AIKnowledgeDocument + replace its chunks.
 * @param {Object} params
 * @param {string} params.documentId - e.g. "FM-KB-MS-0001"
 * @param {string} params.title
 * @param {string} params.specialty - enum value
 * @param {string[]} [params.conditionTags]
 * @param {string} params.language - "en"|"sw"
 * @param {string} params.documentType - enum value
 * @param {string[]} [params.targetAudience]
 * @param {Object} params.source - {organization, documentTitle, url, publicationDate, edition, licence}
 * @param {string} params.text - full extracted text
 * @param {string} [params.fileRef] - R2 key / file path
 * @param {string} [params.status] - default "discovered"
 * @returns {Promise<{document, chunkCount}>}
 */
export const ingestDocument = async ({
  documentId,
  title,
  specialty,
  conditionTags = [],
  language,
  documentType,
  targetAudience = [],
  source,
  text,
  fileRef = null,
  status = "discovered",
}) => {
  const cleaned = cleanKnowledgeText(text);
  const chunks = chunkText(cleaned);
  if (chunks.length === 0) {
    throw new Error("No content to ingest — text is empty");
  }

  // Drop exact-duplicate chunks (e.g. repeated title pages)
  const seen = new Set();
  const uniqueChunks = chunks.filter((c) => {
    const key = c.content.replace(/\s+/g, " ").trim().toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  // Drop citation-dense chunks — references sections that spill onto
  // continuation pages without a "References" heading survive page-level
  // cleaning. A chunk that is mostly citation lines carries no clinical
  // content worth retrieving.
  const contentChunks = uniqueChunks.filter((c) => {
    const lines = c.content.split("\n").filter((l) => l.trim());
    if (lines.length < 4) return true; // short chunks: keep
    const citationLines = lines.filter((l) => CITATION_RE.test(l)).length;
    return citationLines / lines.length <= 0.5;
  });

  const doc = await AIKnowledgeDocument.findOneAndUpdate(
    { documentId },
    {
      $set: {
        title,
        specialty,
        conditionTags,
        language,
        documentType,
        targetAudience,
        source,
        fileRef,
        status,
        chunkCount: contentChunks.length,
      },
    },
    { upsert: true, new: true, setDefaultsOnInsert: true },
  );

  // Replace chunks atomically-ish: delete old, insert new
  await AIKnowledgeChunk.deleteMany({ document: doc._id });
  const chunkDocs = contentChunks.map((c, i) => ({
    document: doc._id,
    documentId,
    specialty,
    language,
    conditionTags,
    chunkIndex: i,
    heading: c.heading || null,
    page: c.page || null,
    content: c.content,
  }));
  await AIKnowledgeChunk.insertMany(chunkDocs);

  return { document: doc, chunkCount: contentChunks.length };
};;;;;;
