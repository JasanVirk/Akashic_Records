import { createHash, createHmac, randomBytes } from "node:crypto";
import type { PrismaClient, Session, User } from "@prisma/client";
import { config } from "../config.js";

export const SESSION_COOKIE = "akashic_session";

export const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
const newToken = () => randomBytes(32).toString("base64url");

/** CSRF token bound to the session: HMAC(secret, sessionToken). Recoverable by /me, never stored raw. */
export const deriveCsrfToken = (sessionToken: string) =>
  createHmac("sha256", config.SESSION_SECRET).update(sessionToken).digest("base64url");

export interface IssuedSession {
  token: string; // goes in the cookie only; never stored raw
  csrfToken: string; // returned to the client, sent back in X-CSRF-Token
  expiresAt: Date;
}

/** Creates a brand-new session. Only hashes are persisted. */
export async function createSession(prisma: PrismaClient, userId: string): Promise<IssuedSession> {
  const token = newToken();
  const csrfToken = deriveCsrfToken(token);
  const expiresAt = new Date(Date.now() + config.SESSION_TTL_DAYS * 24 * 60 * 60 * 1000);
  await prisma.session.create({
    data: { userId, tokenHash: sha256(token), csrfTokenHash: sha256(csrfToken), expiresAt },
  });
  return { token, csrfToken, expiresAt };
}

/**
 * Rotation: invalidate the session presented with the request (if any) and issue a new one,
 * inside one transaction. Called on login so a pre-login session id can never be reused.
 */
export async function rotateSession(
  prisma: PrismaClient,
  userId: string,
  oldToken: string | undefined,
): Promise<IssuedSession> {
  const token = newToken();
  const csrfToken = deriveCsrfToken(token);
  const expiresAt = new Date(Date.now() + config.SESSION_TTL_DAYS * 24 * 60 * 60 * 1000);
  await prisma.$transaction([
    ...(oldToken ? [prisma.session.deleteMany({ where: { tokenHash: sha256(oldToken) } })] : []),
    prisma.session.create({
      data: { userId, tokenHash: sha256(token), csrfTokenHash: sha256(csrfToken), expiresAt },
    }),
  ]);
  return { token, csrfToken, expiresAt };
}

export async function destroySession(prisma: PrismaClient, token: string): Promise<void> {
  await prisma.session.deleteMany({ where: { tokenHash: sha256(token) } });
}

export type SessionWithUser = Session & { user: User };

/** Returns the live session for a raw cookie token, or null (also deletes it if expired). */
export async function findValidSession(
  prisma: PrismaClient,
  token: string,
): Promise<SessionWithUser | null> {
  const session = await prisma.session.findUnique({
    where: { tokenHash: sha256(token) },
    include: { user: true },
  });
  if (!session) return null;
  if (session.expiresAt.getTime() <= Date.now()) {
    await prisma.session.deleteMany({ where: { id: session.id } });
    return null;
  }
  return session;
}
