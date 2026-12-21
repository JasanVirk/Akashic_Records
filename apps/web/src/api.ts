// Thin API client. The CSRF token lives in memory only (recoverable from /api/auth/me).
let csrfToken: string | null = null;

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public data: unknown = undefined,
  ) {
    super(message);
  }
}

export function setCsrf(token: string | null) {
  csrfToken = token;
}

export async function api<T>(
  path: string,
  init: { method?: string; body?: unknown } = {},
): Promise<T> {
  const method = init.method ?? "GET";
  const headers: Record<string, string> = {};
  if (init.body !== undefined) headers["Content-Type"] = "application/json";
  if (method !== "GET" && csrfToken) headers["X-CSRF-Token"] = csrfToken;
  const res = await fetch(`/api${path}`, {
    method,
    headers,
    credentials: "include",
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  const data = (await res.json().catch(() => ({}))) as {
    error?: { code?: string; message?: string };
  };
  if (!res.ok) {
    throw new ApiError(
      res.status,
      data.error?.code ?? "ERROR",
      data.error?.message ?? "Request failed",
      data,
    );
  }
  return data as T;
}

export interface User {
  id: string;
  email: string;
  displayName: string;
  role: string;
}

export interface TitleCard {
  id: string;
  mainTitle: string;
  formatType: string;
  publicationStatus: string;
  genres: string[];
  coverUrl: string | null;
}

export interface TitleList {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  results: TitleCard[];
}

export interface TitleDetail {
  id: string;
  mainTitle: string;
  originalTitle: string | null;
  synopsis: string | null;
  storyDescription: string | null;
  formatType: string;
  publicationStatus: string;
  coverUrl: string | null;
  coverSource: string | null;
  alternativeTitles: { name: string; language: string | null }[];
  creators: { name: string; role: string }[];
  genres: string[];
  subgenres: { name: string; genre: string }[];
  themes: string[];
  providerScores: {
    provider: string;
    source: string;
    score: number | null;
    scoreCount: number | null;
    reportedChapterCount: number | null;
    retrievedAt: string;
  }[];
  chapterAvailability: {
    source: string;
    language: string;
    indexedChapterCount: number | null;
    latestIndexedChapterLabel: string | null;
    retrievedAt: string;
  }[];
  sources: { source: string; url: string | null; lastSyncedAt: string | null }[];
}

export const LIBRARY_STATUSES = [
  "READING",
  "PLAN_TO_READ",
  "ON_HOLD",
  "COMPLETED",
  "DROPPED",
] as const;
export type LibraryStatus = (typeof LIBRARY_STATUSES)[number];
export const STATUS_LABEL: Record<LibraryStatus, string> = {
  READING: "Reading",
  PLAN_TO_READ: "Plan to read",
  ON_HOLD: "On hold",
  COMPLETED: "Completed",
  DROPPED: "Dropped",
};

export interface LibraryEntry {
  titleId: string;
  mainTitle: string;
  formatType: string;
  publicationStatus: string;
  coverUrl: string | null;
  status: LibraryStatus;
  lastReadChapterLabel: string | null;
  lastReadChapterSortValue: number | null;
  isFavourite: boolean;
}

export interface LibraryList {
  page: number;
  total: number;
  totalPages: number;
  results: LibraryEntry[];
}

export interface Recommendation {
  id: string;
  mainTitle: string;
  formatType: string;
  publicationStatus: string;
  coverUrl: string | null;
  matchedTags: string[];
  reasons: string[];
}

export interface LibraryStats {
  total: number;
  byStatus: Record<string, number>;
  byFormat: Record<string, number>;
  favourites: number;
  withProgress: number;
  topGenres: { name: string; count: number }[];
}

export interface Suggestion {
  id: string;
  type: "MISSING_TITLE" | "METADATA_CORRECTION";
  titleId: string | null;
  suggestedData: Record<string, unknown>;
  reason: string | null;
  reviewStatus: "PENDING" | "APPROVED" | "REJECTED";
  decisionReason: string | null;
  createdAt: string;
}

export interface AdminSuggestion extends Suggestion {
  submittedBy: { id: string; displayName: string };
  title: { id: string; mainTitle: string } | null;
}

export const CORRECTABLE_FIELDS = [
  ["mainTitle", "Main title"],
  ["originalTitle", "Original title"],
  ["synopsis", "Synopsis"],
  ["formatType", "Format"],
  ["publicationStatus", "Publication status"],
] as const;

export interface StoryFilters {
  genres: string[];
  subgenres: { name: string; genre: string }[];
  themes: string[];
  formats: string[];
  statuses: string[];
}

export interface StoryResult {
  id: string;
  mainTitle: string;
  formatType: string;
  publicationStatus: string;
  coverUrl: string | null;
  genres: string[];
  confidence: "STRONG" | "POSSIBLE" | "WEAK";
  similarity: number | null;
  limitedData: boolean;
  explanation: string[];
}

export interface StorySearchResponse {
  mode: "HYBRID" | "KEYWORD_ONLY" | "FILTERS_ONLY";
  results: StoryResult[];
  coverage: { searchable: number; total: number };
  notice: string | null;
}

export interface ProviderResult {
  externalId: string;
  externalUrl?: string;
  mainTitle: string;
  altTitles: { name: string; language?: string }[];
  synopsis?: string;
  formatType: string;
  publicationStatus: string;
  genres: string[];
  themes: string[];
  creators: { name: string; role: string }[];
  existingTitleId: string | null;
}

export type ImportOutcome =
  | { status: "CREATED" | "UPDATED"; titleId: string }
  | { status: "AMBIGUOUS"; candidates: { id: string; mainTitle: string }[] };

export interface ReindexResult {
  representations: { scanned: number; changed: number; withoutRepresentation: number };
  embedded: number;
  pendingEmbeddings: number | null;
  note: string | null;
}
