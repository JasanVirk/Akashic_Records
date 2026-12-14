import type { PrismaClient, User } from "@prisma/client";
import { Prisma } from "@prisma/client";
import { Router, type Response } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { config } from "../config.js";
import { HttpError } from "../errors.js";
import { requireAuth, requireCsrf } from "../auth/middleware.js";
import { DUMMY_HASH_PROMISE, hashPassword, verifyPassword } from "../auth/password.js";
import {
  SESSION_COOKIE,
  deriveCsrfToken,
  destroySession,
  rotateSession,
  type IssuedSession,
} from "../auth/session.js";

const credentials = z
  .object({
    email: z.string().trim().toLowerCase().email().max(254),
    password: z.string().min(10, "Password must be at least 10 characters").max(200),
  })
  .strict();

const registerSchema = credentials.extend({
  displayName: z.string().trim().min(1).max(50),
});

/** Public shape of a user. Never includes passwordHash. */
export function publicUser(user: User) {
  return {
    id: user.id,
    email: user.email,
    displayName: user.displayName,
    role: user.role,
    libraryVisibility: user.libraryVisibility,
    createdAt: user.createdAt,
  };
}

function setSessionCookie(res: Response, session: IssuedSession) {
  res.cookie(SESSION_COOKIE, session.token, {
    httpOnly: true,
    secure: config.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    expires: session.expiresAt,
  });
}

export interface AuthRouteOptions {
  /** Max auth attempts per window per IP. Overridable for tests. */
  authRateLimitMax?: number;
}

export function authRouter(prisma: PrismaClient, opts: AuthRouteOptions = {}) {
  const router = Router();
  const limiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: opts.authRateLimitMax ?? 20,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    handler: (_req, _res, next) =>
      next(new HttpError(429, "RATE_LIMITED", "Too many attempts, try again later")),
  });

  router.post("/register", limiter, async (req, res, next) => {
    try {
      const body = registerSchema.parse(req.body);
      const passwordHash = await hashPassword(body.password);
      let user: User;
      try {
        // role and libraryVisibility are never taken from input: USER + PRIVATE defaults.
        user = await prisma.user.create({
          data: { email: body.email, passwordHash, displayName: body.displayName },
        });
      } catch (err) {
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
          throw new HttpError(409, "EMAIL_TAKEN", "An account with this email already exists");
        }
        throw err;
      }
      const session = await rotateSession(prisma, user.id, req.cookies?.[SESSION_COOKIE]);
      setSessionCookie(res, session);
      res.status(201).json({ user: publicUser(user), csrfToken: session.csrfToken });
    } catch (err) {
      next(err);
    }
  });

  router.post("/login", limiter, async (req, res, next) => {
    try {
      const body = credentials.parse(req.body);
      const user = await prisma.user.findUnique({ where: { email: body.email } });
      // Always run a hash verification so timing doesn't reveal whether the email exists.
      const ok = await verifyPassword(
        user?.passwordHash ?? (await DUMMY_HASH_PROMISE),
        body.password,
      );
      if (!user || !ok) {
        throw new HttpError(401, "INVALID_CREDENTIALS", "Invalid email or password");
      }
      // Session rotation: any session presented with this request is destroyed, a new one issued.
      const session = await rotateSession(prisma, user.id, req.cookies?.[SESSION_COOKIE]);
      setSessionCookie(res, session);
      res.json({ user: publicUser(user), csrfToken: session.csrfToken });
    } catch (err) {
      next(err);
    }
  });

  router.post("/logout", requireAuth, requireCsrf, async (req, res, next) => {
    try {
      // Server-side invalidation: the session row is deleted, the old cookie is dead immediately.
      await destroySession(prisma, req.auth!.token);
      res.clearCookie(SESSION_COOKIE, { path: "/" });
      res.status(204).end();
    } catch (err) {
      next(err);
    }
  });

  // Current user + CSRF token (derived from the session, so a reloaded SPA can recover it).
  router.get("/me", requireAuth, (req, res) => {
    const { user, token } = req.auth!;
    res.json({ user: publicUser(user), csrfToken: deriveCsrfToken(token) });
  });

  return router;
}
