import { timingSafeEqual } from "node:crypto";
import type { PrismaClient, User } from "@prisma/client";
import type { RequestHandler } from "express";
import { HttpError } from "../errors.js";
import { SESSION_COOKIE, findValidSession, sha256 } from "./session.js";

declare module "express-serve-static-core" {
  interface Request {
    auth?: { user: User; sessionId: string; csrfTokenHash: string; token: string };
  }
}

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/** Attaches req.auth when a valid session cookie is present. Never rejects. */
export const loadSession =
  (prisma: PrismaClient): RequestHandler =>
  async (req, _res, next) => {
    try {
      const token = req.cookies?.[SESSION_COOKIE];
      if (typeof token === "string" && token.length > 0) {
        const session = await findValidSession(prisma, token);
        if (session) {
          req.auth = {
            user: session.user,
            sessionId: session.id,
            csrfTokenHash: session.csrfTokenHash,
            token,
          };
        }
      }
      next();
    } catch (err) {
      next(err);
    }
  };

export const requireAuth: RequestHandler = (req, _res, next) => {
  if (!req.auth) return next(new HttpError(401, "UNAUTHENTICATED", "Authentication required"));
  next();
};

/** State-changing requests from an authenticated session must carry the matching CSRF token. */
export const requireCsrf: RequestHandler = (req, _res, next) => {
  if (!req.auth) return next(new HttpError(401, "UNAUTHENTICATED", "Authentication required"));
  if (SAFE_METHODS.has(req.method)) return next();
  const header = req.get("x-csrf-token");
  if (!header) return next(new HttpError(403, "CSRF_INVALID", "Missing CSRF token"));
  const a = Buffer.from(sha256(header));
  const b = Buffer.from(req.auth.csrfTokenHash);
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return next(new HttpError(403, "CSRF_INVALID", "Invalid CSRF token"));
  }
  next();
};

export const requireAdmin: RequestHandler = (req, _res, next) => {
  if (req.auth?.user.role !== "ADMIN") {
    return next(new HttpError(403, "FORBIDDEN", "Administrator access required"));
  }
  next();
};
