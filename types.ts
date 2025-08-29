// scripts/types.ts
export type Decision = "allow" | "block";

export type SmellReason = {
  // We'll fill this after the model returns by computing line numbers ourselves.
  location: string;   // "<file>:<line>" (ignored by the model, computed by us)
  text: string;       // offending line content
  arguments: string;  // recommendation with a better example
};

export type FileDecision = {
  file: string;
  decision: Decision;
  reasons: SmellReason[];
  confidence: number; // 0..1
};

export type BatchedResult = {
  files: FileDecision[];
};
