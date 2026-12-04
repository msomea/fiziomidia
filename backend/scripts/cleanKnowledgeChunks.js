#!/usr/bin/env node
/*
Knowledge chunk cleanup — removes chunks that contain front/back-matter
noise (licence pages, table of contents, reference lists) which pollute
$text retrieval.

Usage:
  node scripts/cleanKnowledgeChunks.js [--dry-run] [--document <documentId>]

--dry-run   report what would be deleted without touching the DB
--document  limit cleanup to one documentId (e.g. FM-KB-MS-0001)

After deletion, each affected document's chunkCount is recalculated.
Safe to re-run; already-deleted chunks are simply not found.
*/

import mongoose from "mongoose";
import AIKnowledgeChunk from "../src/models/AIKnowledgeChunk.js";
import AIKnowledgeDocument from "../src/models/AIKnowledgeDocument.js";
import { connectDB } from "../src/config/db.js";

const args = {};
for (let i = 2; i < process.argv.length; i++) {
  if (process.argv[i].startsWith("--")) {
    const key = process.argv[i].slice(2);
    args[key] =
      process.argv[i + 1] && !process.argv[i + 1].startsWith("--")
        ? process.argv[++i]
        : true;
  }
}
const DRY_RUN = Boolean(args["dry-run"]);

/*
A chunk is "noise" when it is dominated by boilerplate rather than
educational content. Patterns target section headings and licence text
common in WHO/clinical PDFs. A chunk must match a heading pattern AND
be mostly non-prose (short lines / dotted TOC leaders) OR match a
licence pattern outright.
*/
const LICENCE_RE =
  /(creative commons|all rights reserved|licensed under|licence:|license:|©\s*\d{4}|copyright\s+©|published by|isbn\s*[:\d-])/i;

const TOC_HEADING_RE =
  /^\s*(contents|table of contents|foreword|preface|acknowledg(e)?ments|abbreviations|list of (figures|tables|boxes))\b/im;

const REFERENCES_HEADING_RE =
  /^\s*(references|bibliography|further reading|selected readings|endnotes)\b/im;

// TOC entries look like "Chapter 3 .......... 45" — many dot leaders
const TOC_DOT_LEADER_RE = /\.{4,}|…{2,}|\.{2,}\s*\d+\s*$/;

const isNoiseChunk = (content) => {
  if (LICENCE_RE.test(content)) return true;

  const hasTocHeading = TOC_HEADING_RE.test(content);
  const hasRefHeading = REFERENCES_HEADING_RE.test(content);
  if (!hasTocHeading && !hasRefHeading) return false;

  // Heading alone isn't enough — a real section may mention "Contents"
  // once. Require the chunk to look like a list: several lines, mostly
  // short, or containing dot leaders / page-number tails.
  const lines = content.split("\n").map((l) => l.trim()).filter(Boolean);
  if (lines.length < 3) return false;
  const shortLines = lines.filter((l) => l.length < 80).length;
  const dotLeaderLines = lines.filter((l) => TOC_DOT_LEADER_RE.test(l)).length;

  return dotLeaderLines >= 2 || shortLines / lines.length > 0.8;
};

const main = async () => {
  await connectDB();
  console.log(`MongoDB connected${DRY_RUN ? " (DRY RUN)" : ""}`);

  const filter = {};
  if (args.document) filter.documentId = args.document;

  const chunks = await AIKnowledgeChunk.find(filter)
    .select("document documentId content")
    .lean();

  console.log(`Scanning ${chunks.length} chunks…`);

  const noiseIds = [];
  const affectedDocs = new Map(); // docId -> count

  for (const c of chunks) {
    if (isNoiseChunk(c.content)) {
      noiseIds.push(c._id);
      const key = String(c.document);
      affectedDocs.set(key, (affectedDocs.get(key) || 0) + 1);
      if (DRY_RUN) {
        console.log(`  [${c.documentId}] would delete chunk ${c._id}:`);
        console.log(
          `    ${c.content.slice(0, 120).replace(/\n/g, " ")}…`,
        );
      }
    }
  }

  console.log(
    `\n${DRY_RUN ? "Would delete" : "Deleting"} ${noiseIds.length} chunks across ${affectedDocs.size} documents`,
  );

  if (!DRY_RUN && noiseIds.length > 0) {
    await AIKnowledgeChunk.deleteMany({ _id: { $in: noiseIds } });

    // Recalculate chunkCount per affected document
    for (const [docObjectId] of affectedDocs) {
      const remaining = await AIKnowledgeChunk.countDocuments({
        document: docObjectId,
      });
      await AIKnowledgeDocument.updateOne(
        { _id: docObjectId },
        { $set: { chunkCount: remaining } },
      );
    }
    console.log("chunkCount recalculated for affected documents");
  }

  await mongoose.disconnect();
};

main().catch((err) => {
  console.error("Cleanup failed:", err);
  process.exit(1);
});
