export * from "./chapter.js";

export const LIBRARY_STATUSES = [
  "READING",
  "COMPLETED",
  "PLAN_TO_READ",
  "ON_HOLD",
  "DROPPED",
] as const;
export type LibraryStatus = (typeof LIBRARY_STATUSES)[number];
