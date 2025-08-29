// scripts/attach-locations.ts
import type { FileDecision, SmellReason } from "./types";
import { addedLinesWithNumbers, buildAddedIndex, findLineForReasonText, getFileDiffU0 } from "./diff-linenos";

export function attachLocations(
  fileDecisions: FileDecision[],
  base?: string
): FileDecision[] {
  return fileDecisions.map(fd => {
    try {
      const diff = getFileDiffU0(fd.file, base);
      const added = addedLinesWithNumbers(diff, fd.file);
      const idx = buildAddedIndex(added);

      const reasons: SmellReason[] = fd.reasons.map(r => {
        const line = findLineForReasonText(fd.file, r.text, idx, added);
        const location = line ? `${fd.file}:${line}` : `${fd.file}:?`;
        return { ...r, location, line };
      });

      return { ...fd, reasons };
    } catch {
      const reasons = fd.reasons.map(r => ({ ...r, location: `${fd.file}:?` }));
      return { ...fd, reasons };
    }
  });
}
