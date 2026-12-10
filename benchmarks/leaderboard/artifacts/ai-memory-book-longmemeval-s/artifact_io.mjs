// Packaging-only file safety and input validation; metric formulas remain upstream.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import zlib from "node:zlib";
import {fileURLToPath} from "node:url";

export const ROOT = path.dirname(fileURLToPath(import.meta.url));
export function requireCondition(condition, message) {
  if (!condition) throw new Error(message);
}
function present(name) {
  try { fs.lstatSync(name); return true; }
  catch (error) { if (error.code === "ENOENT") return false; throw error; }
}
export function canonical(name) {
  let current = path.resolve(name);
  const rest = [];
  while (!present(current)) {
    const parent = path.dirname(current);
    requireCondition(parent !== current, `Cannot resolve path: ${name}`);
    rest.unshift(path.basename(current)); current = parent;
  }
  return path.join(fs.realpathSync(current), ...rest);
}
export function outputPath(name, inputs = []) {
  const output = canonical(name);
  for (const input of inputs) {
    const source = fs.realpathSync(input);
    requireCondition(output !== source, "Output aliases an input file");
    if (present(name)) {
      const a = fs.statSync(name), b = fs.statSync(source);
      requireCondition(a.dev !== b.dev || a.ino !== b.ino, "Output aliases an input file");
    }
  }
  requireCondition(output !== ROOT && !output.startsWith(ROOT + path.sep), "Output must be outside the reference artifact directory");
  requireCondition(!present(name), `Output already exists: ${name}`);
  return output;
}
export function atomicJson(name, value, inputs = []) {
  const output = outputPath(name, inputs);
  const data = JSON.stringify(value, (_key, item) => {
    requireCondition(typeof item !== "number" || Number.isFinite(item), "Refusing non-finite JSON number");
    return item;
  }, 2) + "\n";
  fs.mkdirSync(path.dirname(output), {recursive:true});
  const temporary = path.join(path.dirname(output), `.${path.basename(output)}.${crypto.randomUUID()}.tmp`);
  try {
    const descriptor = fs.openSync(temporary, "wx");
    try { fs.writeFileSync(descriptor, data); fs.fsyncSync(descriptor); }
    finally { fs.closeSync(descriptor); }
    fs.linkSync(temporary, output); // Atomic publication without overwrite.
  } finally {
    if (present(temporary)) fs.unlinkSync(temporary);
  }
}
export function readRows(name) {
  requireCondition(name.endsWith(".jsonl.gz"), "Input must end in .jsonl.gz");
  const content = zlib.gunzipSync(fs.readFileSync(name)).toString("utf8").trim();
  requireCondition(content.length > 0, "Input contains no question records");
  const rows = content.split("\n").map(JSON.parse);
  const names = Object.keys(rows[0].retrievedIds ?? {});
  requireCondition(names.length > 0, "Input has no retrieval methods");
  const seen = new Set();
  for (const row of rows) {
    requireCondition(typeof row.questionId === "string" && row.questionId.length > 0 && !seen.has(row.questionId), "Question IDs must be nonempty and unique");
    seen.add(row.questionId);
    requireCondition(typeof row.category === "string", "Question category must be text");
    requireCondition(Array.isArray(row.relevantIds) && row.relevantIds.length > 0 && row.relevantIds.every(x => typeof x === "string" && x.length > 0), "Every original LongMemEval question requires nonempty evidence IDs");
    requireCondition(JSON.stringify(Object.keys(row.retrievedIds ?? {}).sort()) === JSON.stringify([...names].sort()), "Retrieval method sets differ across questions");
    for (const name of names) {
      const ids = row.retrievedIds[name];
      requireCondition(Array.isArray(ids) && ids.length <= 20 && ids.every(x => typeof x === "string" && x.length > 0) && new Set(ids).size === ids.length, "Returned IDs must be distinct strings with depth at most20");
    }
  }
  return rows;
}
