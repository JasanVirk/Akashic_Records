// Decision rules for a reading-progress event from the extension (docs/extension-design.md,
// section 6). Pure on purpose: the route applies the decision, this only makes it.

/** Forward moves of more than this many chapters need the user's confirmation. */
export const JUMP_THRESHOLD = 5;

export type ConfirmReason = "JUMP" | "BACKWARD" | "NOT_COMPARABLE";

export type Decision =
  | { kind: "NO_CHANGE" }
  | { kind: "APPLY" }
  | { kind: "CONFIRM"; reason: ConfirmReason };

export interface Position {
  /** The label exactly as recorded or reported. null = nothing recorded yet. */
  label: string | null;
  /** Numeric value when the label is safely numeric, otherwise null. */
  sort: number | null;
}

export function decideProgress(
  current: Position,
  incoming: { label: string; sort: number | null },
  threshold = JUMP_THRESHOLD,
): Decision {
  if (current.label !== null) {
    // Refreshes and duplicate events change nothing.
    if (current.label === incoming.label) return { kind: "NO_CHANGE" };
    if (current.sort !== null && incoming.sort !== null && current.sort === incoming.sort) {
      return { kind: "NO_CHANGE" };
    }
    // A label that cannot be compared reliably is never guessed.
    if (current.sort === null || incoming.sort === null) {
      return { kind: "CONFIRM", reason: "NOT_COMPARABLE" };
    }
    const diff = incoming.sort - current.sort;
    if (diff < 0) return { kind: "CONFIRM", reason: "BACKWARD" };
    if (diff > threshold) return { kind: "CONFIRM", reason: "JUMP" };
    return { kind: "APPLY" };
  }
  // Nothing recorded yet: the first event counts as a move from the start.
  if (incoming.sort === null) return { kind: "CONFIRM", reason: "NOT_COMPARABLE" };
  if (incoming.sort > threshold) return { kind: "CONFIRM", reason: "JUMP" };
  return { kind: "APPLY" };
}
