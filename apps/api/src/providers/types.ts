import type { FormatType, Provider, PublicationStatus } from "@prisma/client";

/** Provider-independent shape. Adapters translate provider responses into this; nothing else leaks. */
export interface ProviderTitle {
  provider: Provider;
  externalId: string;
  externalUrl?: string;
  mainTitle: string;
  originalTitle?: string;
  altTitles: { name: string; language?: string }[];
  synopsis?: string;
  originLanguage?: string;
  formatType: FormatType;
  publicationStatus: PublicationStatus;
  publicationStartDate?: Date;
  publicationEndDate?: Date;
  genres: string[];
  themes: string[];
  creators: { name: string; role: "AUTHOR" | "ARTIST" | "OTHER" }[];
  /** Provider reference only (not a hotlink URL). Display policy is an open owner decision. */
  coverReference?: string;
  score?: { value: number; count?: number };
  reportedChapterCount?: number;
  reportedStatus?: string;
  retrievedAt: Date;
}

export interface ProviderAdapter {
  readonly provider: Provider;
  searchTitles(query: string, opts?: { limit?: number }): Promise<ProviderTitle[]>;
  getTitle(externalId: string): Promise<ProviderTitle>;
}
