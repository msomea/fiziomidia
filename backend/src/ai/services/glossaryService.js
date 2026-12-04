import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const GLOSSARY_PATH = path.join(
  __dirname,
  "..",
  "data",
  "physiotherapyGlossary.json",
);

let cache = null;

export const loadGlossary = () => {
  if (!cache) {
    cache = JSON.parse(fs.readFileSync(GLOSSARY_PATH, "utf8"));
  }
  return cache;
};

const tokenize = (text) =>
  new Set(
    (text || "")
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter((w) => w.length > 2),
  );

/**
 * Score glossary entries against a context string (subforum name/description,
 * topic, etc.) and return the most relevant entries.
 * Matching is keyword-based: English term words score highest, Swahili term
 * words and category matches score lower.
 */
export const getRelevantTerms = (contextText, limit = 40) => {
  const glossary = loadGlossary();
  const contextWords = tokenize(contextText);
  if (contextWords.size === 0) return [];

  const scored = [];
  for (const entry of glossary) {
    let score = 0;
    for (const w of tokenize(entry.en)) if (contextWords.has(w)) score += 2;
    for (const w of tokenize(entry.sw)) if (contextWords.has(w)) score += 1;
    if (entry.category && contextWords.has(entry.category.toLowerCase()))
      score += 1;
    if (score > 0) scored.push({ entry, score });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map((s) => s.entry);
};

export const formatTermsForPrompt = (entries) =>
  entries.map((e) => `- ${e.en} = ${e.sw}`).join("\n");

const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Words that, when immediately preceding a glossary term, indicate a
// different compound term (e.g. "heat stroke" is not "kiharusi").
const BLOCKING_PREFIXES = new Set([
  "heat",
  "cold",
  "mini",
  "low",
  "high",
  "heat",
  "heat",
]);

/**
 * Deterministic post-processing: replace English glossary terms in generated
 * text with their Kiswahili equivalents. Parenthesized spans (allowed English
 * clarifications like "(Stroke)") are protected. Returns the fixed text and
 * the number of replacements made.
 */
export const enforceGlossary = (text) => {
  if (!text) return { text, replacements: 0 };
  const glossary = loadGlossary();

  // Protect parenthesized spans — English terms in brackets are allowed once
  const protectedSpans = [];
  const masked = text.replace(/\([^)]*\)/g, (m) => {
    protectedSpans.push(m);
    return `\u0000${protectedSpans.length - 1}\u0000`;
  });

  let out = masked;
  let replacements = 0;
  const sorted = [...glossary].sort((a, b) => b.en.length - a.en.length);

  for (const entry of sorted) {
    if (!entry.en || !entry.sw) continue;
    if (entry.en.toLowerCase() === entry.sw.toLowerCase()) continue;
    const re = new RegExp(`\\b${escapeRegExp(entry.en)}\\b`, "gi");
    out = out.replace(re, (match, offset, whole) => {
      const before = whole.slice(Math.max(0, offset - 20), offset);
      const prevWord = before.trim().split(/\s+/).pop()?.toLowerCase();
      if (prevWord && BLOCKING_PREFIXES.has(prevWord)) return match;
      replacements++;
      // Preserve capitalization for sentence-start matches
      if (/^[A-Z]/.test(match) && /^[a-z]/.test(entry.sw)) {
        return entry.sw.charAt(0).toUpperCase() + entry.sw.slice(1);
      }
      return entry.sw;
    });
  }

  out = out.replace(/\u0000(\d+)\u0000/g, (_, i) => protectedSpans[Number(i)]);
  return { text: out, replacements };
};
