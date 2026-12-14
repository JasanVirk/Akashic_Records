import argon2 from "argon2";

// argon2id with library defaults (OWASP-aligned: memory-hard).
export function hashPassword(password: string): Promise<string> {
  return argon2.hash(password, { type: argon2.argon2id });
}

export async function verifyPassword(hash: string, password: string): Promise<boolean> {
  try {
    return await argon2.verify(hash, password);
  } catch {
    return false;
  }
}

// Verified against on unknown emails so login timing doesn't reveal account existence.
export const DUMMY_HASH_PROMISE = hashPassword("dummy-password-for-timing-only");
