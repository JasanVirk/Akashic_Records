import { createHash } from "node:crypto";

export const EMBEDDING_DIMENSIONS = 384;

export interface Embedder {
  /** Stored with every embedding so a model change is detected and everything is re-embedded. */
  readonly model: string;
  embed(texts: string[]): Promise<number[][]>;
}

export const LOCAL_MODEL = "Xenova/all-MiniLM-L6-v2";

/**
 * Local sentence-embedding model (384 dimensions), run inside this process.
 * Nothing leaves the machine and there is no per-call cost. The model files are downloaded once
 * on first use and cached; the library is imported lazily so the API starts without it.
 */
export class TransformersEmbedder implements Embedder {
  readonly model = LOCAL_MODEL;
  private extractor: Promise<(t: string[], o: object) => Promise<{ tolist(): number[][] }>> | null =
    null;

  private load() {
    this.extractor ??= import("@huggingface/transformers").then(
      (m) =>
        m.pipeline("feature-extraction", LOCAL_MODEL) as unknown as Promise<
          (t: string[], o: object) => Promise<{ tolist(): number[][] }>
        >,
    );
    return this.extractor;
  }

  async embed(texts: string[]): Promise<number[][]> {
    const extractor = await this.load().catch((err: unknown) => {
      this.extractor = null; // allow a later retry (e.g. after the network comes back)
      throw err;
    });
    const out = await extractor(texts, { pooling: "mean", normalize: true });
    return out.tolist();
  }
}

/**
 * Deterministic bag-of-words embedder for TESTS and offline checks. Words that appear in both a
 * query and a document push their vectors together, which is enough to exercise ranking, filters
 * and fusion. It is NOT a semantic model and says nothing about real-world search quality.
 */
export class HashingEmbedder implements Embedder {
  readonly model = "test-hashing-384";

  async embed(texts: string[]): Promise<number[][]> {
    return texts.map((t) => {
      const v = new Array<number>(EMBEDDING_DIMENSIONS).fill(0);
      for (const w of t.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []) {
        const h = createHash("md5").update(w).digest();
        v[h.readUInt16BE(0) % EMBEDDING_DIMENSIONS]! += 1;
      }
      const norm = Math.hypot(...v) || 1;
      return v.map((x) => x / norm);
    });
  }
}

export const toVectorLiteral = (v: number[]) => `[${v.join(",")}]`;
