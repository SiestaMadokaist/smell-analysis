// scripts/attach-locations.ts
import type { Decision, FileDecision, SmellReason } from "./types";
import { addedLinesWithNumbers, buildAddedIndex, findLineForReasonText, getFileDiffU0 } from "./diff-linenos";

export function attachLocations(
  fileDecisions: FileDecision[],
  base?: string
): FileDecision[] {
  const decide = (prev: Decision, reasons: SmellReason[]): Decision => {
    if (prev === 'block') {
      return reasons.length > 0 ? 'block' : 'allow';
    }
    return prev;
  };
  return fileDecisions.map(fd => {
    try {
      const diff = getFileDiffU0(fd.file, base);
      const added = addedLinesWithNumbers(diff, fd.file);
      const idx = buildAddedIndex(added);

      const reasons: SmellReason[] = fd.reasons.map(r => {
        const line = findLineForReasonText(fd.file, r.text, idx, added);
        const location = line ? `${fd.file}:${line}` : `${fd.file}:?`;
        return { ...r, location, line };
      }).filter((x) => x.line !== null);
      return { ...fd, reasons, decision: decide(fd.decision, reasons) };
    } catch {
      const reasons = fd.reasons.map(r => ({ ...r, location: `${fd.file}:?` }));
      return { ...fd, reasons };
    }
  });
}
