// scripts/main-smell.ts
import path from "node:path";
import { existsSync } from "node:fs";
import OpenAI from "openai";

import { getChangedFiles, getFileDiffU0 } from "./diff-linenos";
import { analyzeWithOpenAI } from "./analyze-batch";
import { attachLocations } from "./attach-locations";
import type { Decision, FileDecision } from "./types";

function chunk<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

async function main() {
  const model = process.env.LLM_MODEL || "gpt-4o-mini";
  const maxOutputTokens = Number(process.env.MAX_OUTPUT_TOKENS || 800);
  const batchSize = Number(process.env.BATCH_SIZE || 3);

  const base =
    process.argv.includes("--base")
      ? process.argv[process.argv.indexOf("--base") + 1]
      : process.env.BASE_REF;

  const files = getChangedFiles(base);
  if (!files.length) {
    console.log("No relevant changed files. Skipping smell check.");
    process.exit(0);
  }

  const goFiles = files.filter(f => f.endsWith(".go"));

  const fileDiffs = goFiles.map((file) => {
    const abs = path.resolve(process.cwd(), file);
    // file may not exist if deleted/renamed; diff is still valid
    const diff = getFileDiffU0(file, base);
    return { name: file, diff: diff ?? "" };
  }).filter(f => f.diff && f.diff.trim().length > 0);

  if (!fileDiffs.length) {
    console.log("No diffs to analyze. Skipping smell check.");
    process.exit(0);
  }

  const apiKey = process.env.OPENAI_API_KEY;
  const client = new OpenAI({ apiKey });
  const batches = chunk(fileDiffs, batchSize);
  const allDecisions: FileDecision[] = [];

  for (const [i, batch] of batches.entries()) {
    console.log(`Analyzing batch ${i + 1}/${batches.length} (${batch.length} file(s))...`);
    try {
      const res = await analyzeWithOpenAI(client, batch, model, maxOutputTokens);
      // Attach line numbers for each file's reasons
      const withLocations = attachLocations(res.files, base);

      // Print and collect
      for (const r of withLocations) {
        // console.log("R:", r)
        if (r.decision === "block" && r.reasons.length > 0) {
          console.error(`❌ ${r.file} → BLOCK (confidence=${r.confidence.toFixed(2)})`);
          for (const reason of r.reasons) {
            console.error(`   - ${reason.location} → ${reason.text}`);
            if (reason.arguments) console.error(`     ${reason.arguments}`);
          }
        } else {
          console.log(`✅ ${r.file} → allow`);
        }
      }
      allDecisions.push(...withLocations);

    } catch (err: any) {
      console.error(`LLM batch error: ${err?.message ?? err}. Allowing this batch.`);
      for (const f of batch) {
        const fallback: FileDecision = { file: f.name, decision: "allow", reasons: [], confidence: 0.0 };
        console.log(`✅ ${fallback.file} → allow (fallback)`);
        allDecisions.push(fallback);
      }
    }
  }

  const blocked = allDecisions.filter(d => d.decision === "block");
  if (blocked.length) {
    console.error("\nPre-commit blocked by smell check:\n");
    for (const b of blocked) {
      console.error(`• ${b.file} (confidence=${b.confidence.toFixed(2)})`);
      for (const r of b.reasons) {
        console.error(`   - ${r.location} → ${r.text}`);
        if (r.arguments) console.error(`     ${r.arguments}`);
      }
    }
    process.exit(1);
  }

  console.log("\nAll files passed smell check.");
}

main().catch((err) => {
  console.error("Smell check encountered an unexpected error:", err?.message ?? err);
  // Fail-open locally; consider fail-closed in CI.
  process.exit(0);
});
