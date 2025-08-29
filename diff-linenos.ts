// scripts/diff-linenos.ts
import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

export type AddedLine = { file: string; line: number; text: string };

export function getChangedFiles(base?: string): string[] {
  const cmd = base
    ? `git diff --name-only ${base}...HEAD --diff-filter=ACMRT`
    : `git diff --staged --name-only --diff-filter=ACMRT`;
  return sh(cmd).trim().split("\n").filter(Boolean);
}

export function getFileDiffU0(file: string, base?: string): string {
  const safe = file.replace(/"/g, '\\"');
  const cmd = base
    ? `git diff --unified=0 --no-color ${base}...HEAD -- "${safe}"`
    : `git diff --staged --unified=0 --no-color -- "${safe}"`;
  return sh(cmd).split('\n').filter((x) => !x.startsWith('-')).join('\n');
}

// Parse -U0 unified diff → added lines with new-file line numbers
export function addedLinesWithNumbers(diff: string, fallbackFile = ""): AddedLine[] {
  const out: AddedLine[] = [];
  let file = fallbackFile;
  let oldLine = 0, newLine = 0;

  for (const raw of diff.split("\n")) {
    const line = raw.replace(/\r$/, "");

    if (line.startsWith("+++ ")) {
      const m = /^(\+\+\+)\s+(?:[ab]\/)?(.+)$/.exec(line);
      if (m && m[2] !== "/dev/null") file = m[2];
      continue;
    }

    if (line.startsWith("@@")) {
      const m = /@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
      if (m) {
        oldLine = parseInt(m[1], 10);
        newLine = parseInt(m[3], 10);
      }
      continue;
    }

    if (
      line.startsWith("diff --git ") ||
      line.startsWith("--- ") ||
      line.startsWith("index ") ||
      line.startsWith("rename from ") ||
      line.startsWith("rename to ") ||
      line.startsWith("new file mode ") ||
      line.startsWith("deleted file mode ")
    ) continue;

    if (line.startsWith("+")) {
      out.push({ file, line: newLine, text: line.slice(1) });
      newLine++;
      continue;
    }
    if (line.startsWith("-")) {
      oldLine++;
      continue;
    }
    if (line.startsWith(" ")) {
      oldLine++; newLine++;
      continue;
    }
  }
  return out;
}

function sh(cmd: string): string {
  return execSync(cmd, { encoding: "utf8", maxBuffer: 10_000_000 });
}

// -------- mapping helpers

function normalizeForMatch(s: string) {
  return s.replace(/\r/g, "")
          .replace(/[\t ]+/g, " ")
          .replace(/[; ]+$/g, "")
          .trim();
}

export function buildAddedIndex(added: AddedLine[]) {
  const map = new Map<string, number[]>();
  for (const a of added) {
    const key = normalizeForMatch(a.text);
    if (!key) continue;
    const arr = map.get(key) ?? [];
    arr.push(a.line);
    map.set(key, arr);
  }
  return map;
}

export function findLineForReasonText(
  filePath: string,
  reasonText: string,
  addedIdx: Map<string, number[]>,
  added: AddedLine[]
): number | null {
  const key = normalizeForMatch(reasonText);

  const fromIdx = addedIdx.get(key);
  if (fromIdx && fromIdx.length) return fromIdx[0];

  for (const a of added) {
    if (!a.text) continue;
    const at = normalizeForMatch(a.text);
    if (at.includes(key) || key.includes(at)) return a.line;
  }

  // Fallback: search current file contents
  try {
    const abs = path.resolve(process.cwd(), filePath);
    const content = fs.readFileSync(abs, "utf8").replace(/\r/g, "");
    const lines = content.split("\n");

    for (let i = 0; i < lines.length; i++) {
      if (normalizeForMatch(lines[i]) === key) return i + 1;
    }

    const esc = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(esc);
    for (let i = 0; i < lines.length; i++) {
      if (re.test(lines[i])) return i + 1;
    }
  } catch {
    // ignore
  }

  return null;
}
