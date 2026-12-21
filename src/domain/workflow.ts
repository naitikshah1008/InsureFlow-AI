/**
 * Submission lifecycle as an explicit state machine.
 *
 * Every status change goes through `canTransition`, and the database
 * update is conditional on the current status (compare-and-set), so a
 * double-clicked "Approve" or a retried job can never issue two quotes.
 */

export const STATUSES = [
  "received",
  "processing",
  "needs_review",
  "quoted",
  "declined",
  "error",
] as const;
export type Status = (typeof STATUSES)[number];

export const STATUS_LABELS: Record<Status, string> = {
  received: "Received",
  processing: "Processing",
  needs_review: "Needs review",
  quoted: "Quoted",
  declined: "Declined",
  error: "Error",
};

const TRANSITIONS: Record<Status, readonly Status[]> = {
  received: ["processing"],
  processing: ["needs_review", "quoted", "declined", "error"],
  needs_review: ["quoted", "declined"],
  error: ["processing"],
  quoted: [],
  declined: [],
};

export function canTransition(from: Status, to: Status): boolean {
  return TRANSITIONS[from].includes(to);
}

export class InvalidTransitionError extends Error {
  constructor(
    public from: Status,
    public to: Status,
  ) {
    super(`Cannot move a submission from "${from}" to "${to}"`);
  }
}

export function assertTransition(from: Status, to: Status) {
  if (!canTransition(from, to)) throw new InvalidTransitionError(from, to);
}

export const isTerminal = (s: Status) => TRANSITIONS[s].length === 0;
