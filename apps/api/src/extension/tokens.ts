import { randomBytes, randomInt } from "node:crypto";
import type { DeviceToken, PrismaClient, User } from "@prisma/client";
import { sha256 } from "../auth/session.js";
import { HttpError } from "../errors.js";

// Extension authentication: a one-time connection code (created on the website while logged in)
// is exchanged for a revocable device token. Only hashes are stored.

export const CODE_TTL_MS = 10 * 60 * 1000;
export const TOKEN_IDLE_DAYS = 90;
export const MAX_ACTIVE_CODES = 5;
export const MAX_ACTIVE_DEVICES = 10;
const LAST_USED_REFRESH_MS = 10 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

// No 0/O/1/I/L: the code is typed or pasted by a person.
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const CODE_LENGTH = 12;

export const TOKEN_PREFIX = "akd_";

export function normalizeCode(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function newCode(): string {
  let out = "";
  for (let i = 0; i < CODE_LENGTH; i++) out += ALPHABET[randomInt(ALPHABET.length)];
  return out;
}

export const formatCode = (code: string) => code.match(/.{1,4}/g)!.join("-");

export async function createConnectionCode(prisma: PrismaClient, userId: string) {
  const now = new Date();
  // Housekeeping: drop this user's expired or used codes.
  await prisma.extensionConnectionCode.deleteMany({
    where: { userId, OR: [{ expiresAt: { lte: now } }, { usedAt: { not: null } }] },
  });
  const active = await prisma.extensionConnectionCode.count({ where: { userId } });
  if (active >= MAX_ACTIVE_CODES) {
    throw new HttpError(
      429,
      "TOO_MANY_CODES",
      "You already have several unused codes. Use one, or wait for them to expire.",
    );
  }
  const code = newCode();
  const expiresAt = new Date(now.getTime() + CODE_TTL_MS);
  await prisma.extensionConnectionCode.create({
    data: { userId, codeHash: sha256(code), expiresAt },
  });
  return { code: formatCode(code), expiresAt };
}

/** Consumes a code (once) and issues a device token. The raw token is returned only here. */
export async function exchangeCode(prisma: PrismaClient, rawCode: string, label: string) {
  const code = normalizeCode(rawCode);
  const invalid = new HttpError(400, "INVALID_CODE", "This code is invalid, expired or already used");
  if (code.length !== CODE_LENGTH) throw invalid;

  const token = TOKEN_PREFIX + randomBytes(32).toString("base64url");
  await prisma.$transaction(async (tx) => {
    const now = new Date();
    const row = await tx.extensionConnectionCode.findUnique({ where: { codeHash: sha256(code) } });
    if (!row || row.usedAt || row.expiresAt <= now) throw invalid;
    // Claim atomically so two simultaneous exchanges cannot both succeed.
    const claimed = await tx.extensionConnectionCode.updateMany({
      where: { id: row.id, usedAt: null },
      data: { usedAt: now },
    });
    if (claimed.count !== 1) throw invalid;

    const cutoff = new Date(now.getTime() - TOKEN_IDLE_DAYS * DAY_MS);
    const devices = await tx.deviceToken.count({
      where: { userId: row.userId, revokedAt: null, lastUsedAt: { gt: cutoff } },
    });
    if (devices >= MAX_ACTIVE_DEVICES) {
      throw new HttpError(
        409,
        "DEVICE_LIMIT",
        "Too many connected extensions. Remove one on the website first.",
      );
    }
    await tx.deviceToken.create({
      data: { userId: row.userId, tokenHash: sha256(token), label },
    });
  });
  return { token, expiresAfterIdleDays: TOKEN_IDLE_DAYS };
}

export type DeviceWithUser = DeviceToken & { user: User };

/** The live device for a raw bearer token, or null (revoked, idle for 90 days, or unknown). */
export async function findDevice(
  prisma: PrismaClient,
  token: string,
): Promise<DeviceWithUser | null> {
  if (!token.startsWith(TOKEN_PREFIX)) return null;
  const device = await prisma.deviceToken.findUnique({
    where: { tokenHash: sha256(token) },
    include: { user: true },
  });
  if (!device || device.revokedAt) return null;
  const now = Date.now();
  if (device.lastUsedAt.getTime() <= now - TOKEN_IDLE_DAYS * DAY_MS) return null;
  if (now - device.lastUsedAt.getTime() > LAST_USED_REFRESH_MS) {
    await prisma.deviceToken.update({ where: { id: device.id }, data: { lastUsedAt: new Date() } });
  }
  return device;
}

export function deviceStatus(d: DeviceToken, now = Date.now()): "ACTIVE" | "REVOKED" | "EXPIRED" {
  if (d.revokedAt) return "REVOKED";
  return d.lastUsedAt.getTime() <= now - TOKEN_IDLE_DAYS * DAY_MS ? "EXPIRED" : "ACTIVE";
}
