// scripts/analyze-batch.ts
import OpenAI from "openai";
import type { BatchedResult, FileDecision, Decision } from "./types";

function approxTokensFromChars(charCount: number) {
  return Math.ceil(charCount / 4);
}

function truncateMiddle(text: string, maxTokens: number) {
  const approxMaxChars = maxTokens * 4;
  if (text.length <= approxMaxChars) return text;
  const keep = Math.floor(approxMaxChars / 2);
  return text.slice(0, keep) + "\n...\n/* [truncated for length] */\n...\n" + text.slice(-keep);
}

/**
 * Batch analyze multiple file diffs in ONE API call to avoid RPM limits.
 *
 * @param client OpenAI client
 * @param files  [{ name, diff }]
 * @param model  e.g. "gpt-4o-mini"
 * @param maxOutputTokens cap model response size (e.g., 800)
 * @returns { files: [{ file, decision, reasons, confidence }] }
 */
export async function analyzeWithOpenAI(
  client: OpenAI,
  files: Array<{ name: string; diff: string }>,
  model: string,
  maxOutputTokens: number
): Promise<BatchedResult> {
  const maxInputTokensTotal = Number(process.env.MAX_INPUT_TOKENS_TOTAL || 80_000);
  const maxInputTokensPerFile = Number(process.env.MAX_INPUT_TOKENS_PER_FILE || 20_000);

  const prepared = files.map(f => {
    const est = approxTokensFromChars(f.diff.length);
    const trimmed = truncateMiddle(f.diff, Math.min(est, maxInputTokensPerFile));
    return { name: f.name, diff: trimmed, estTokens: approxTokensFromChars(trimmed.length) };
  });

  let totalTokens = prepared.reduce((s, f) => s + f.estTokens, 0);
  if (totalTokens > maxInputTokensTotal) {
    const sortedIdx = prepared.map((_, i) => i).sort((a, b) => prepared[b].estTokens - prepared[a].estTokens);
    for (const i of sortedIdx) {
      if (totalTokens <= maxInputTokensTotal) break;
      const p = prepared[i];
      const target = Math.max(Math.floor(p.estTokens * 0.6), 2000);
      p.diff = truncateMiddle(p.diff, target);
      p.estTokens = approxTokensFromChars(p.diff.length);
      totalTokens = prepared.reduce((s, f) => s + f.estTokens, 0);
    }
  }

  const system = `You are a strict code-smell pre-commit reviewer.
You will receive multiple file diffs in JSON. Each diff is a unified diff generated with -U0.
Return ONLY clean JSON (no prose) with this exact schema:

{
  "files": [
    {
      "file": "<filename>",
      "decision": "allow" | "block",
      "reasons": [
        { "text": "<offending line>", "arguments": "<recommendation with better example>" }
      ],
      "confidence": <number between 0 and 1>
    }
  ]
}

Block for: 
leftover debugging (console.log, debugger), 
TODO/FIXME left behind, 
commented-out large blocks, 
testing / playground mentioned where the filename is not *_test.go
obvious secrets/keys, 
accidental prints/loggers in prod code,
logCtx must match (replace "/" with ".") with the <filepath>.<structName>.<functionName>,
glaring performance hazards, 
dangerous patterns (eval, insecure crypto).
If unsure, prefer "allow". 
If git only show removed bad lines ignore it, but
Keep reasons concise but actionable. Always include at least one reason when blocking.
`.trim();

  const userPayload = {
    files: prepared.map(f => ({
      file: f.name,
      diff: [
        `FILE: ${f.name}`,
        ``,
        `DIFF (unified=0):`,
        "```diff",
        f.diff,
        "```",
      ].join("\n")
    }))
  };

  const resp = await client.responses.create({
    model,
    input: [
      { role: "system", content: system },
      { role: "user", content: JSON.stringify(userPayload) },
    ],
    temperature: 0,
    max_output_tokens: maxOutputTokens,
  });

  let text = (resp as any).output_text?.trim() || "";
  if (text.startsWith("```")) {
    text = text.replace(/^```[a-z]*\n?/i, "").replace(/\n?```$/, "").trim();
  }

  try {
    const parsed = JSON.parse(text) as BatchedResult;
    if (!parsed || !Array.isArray(parsed.files)) {
      return { files: files.map(f => ({ file: f.name, decision: "allow", reasons: [], confidence: 0.5 })) };
    }

    // normalize defensively
    const normalized: BatchedResult = {
      files: parsed.files.map(f => ({
        file: f.file ?? "<unknown>",
        decision: (f.decision === "block" ? "block" : "allow") as Decision,
        reasons: Array.isArray(f.reasons) ? f.reasons.map(r => ({
          location: r.location ?? "",
          text: r.text ?? "",
          arguments: r.arguments ?? ""
        })) : [],
        confidence: typeof f.confidence === "number" ? Math.max(0, Math.min(1, f.confidence)) : 0.5
      }))
    };

    return normalized;
  } catch {
    return { files: files.map(f => ({ file: f.name, decision: "allow", reasons: [], confidence: 0.5 })) };
  }
}
