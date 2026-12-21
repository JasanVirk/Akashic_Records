import type { PrismaClient } from "@prisma/client";
import { Router, type RequestHandler } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { requireAuth, requireCsrf } from "../auth/middleware.js";
import { HttpError } from "../errors.js";
import {
  createConnectionCode,
  deviceStatus,
  exchangeCode,
  findDevice,
  type DeviceWithUser,
} from "../extension/tokens.js";

// Extension connection and device management.
//
//  - Website (cookie session + CSRF): create a connection code, list devices, revoke a device.
//  - Extension (bearer device token): /connect to exchange a code, then token-scoped routes.
// A device token is accepted ONLY by routes that use requireDevice. It never authenticates the
// website's routes (those read the session cookie), admin routes, or account settings. A cookie
// session is never accepted by requireDevice.

declare module "express-serve-static-core" {
  interface Request {
    device?: DeviceWithUser;
  }
}

export const requireDevice =
  (prisma: PrismaClient): RequestHandler =>
  async (req, _res, next) => {
    try {
      const header = req.get("authorization") ?? "";
      const match = /^Bearer (\S+)$/.exec(header);
      const device = match ? await findDevice(prisma, match[1]!) : null;
      if (!device) {
        return next(new HttpError(401, "TOKEN_INVALID", "This extension is not connected"));
      }
      req.device = device;
      next();
    } catch (err) {
      next(err);
    }
  };

const connectSchema = z
  .object({
    code: z.string().min(1).max(40),
    label: z.string().trim().min(1).max(60).default("Browser extension"),
  })
  .strict();

const limiter = (limit: number) =>
  rateLimit({
    windowMs: 60_000,
    limit,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: { code: "RATE_LIMITED", message: "Too many attempts. Please wait." } },
  });

export interface ExtensionRouteOptions {
  connectRateLimitMax?: number;
}

export function extensionRouter(prisma: PrismaClient, opts: ExtensionRouteOptions = {}) {
  const router = Router();

  // ---- website side (cookie session) ----
  router.post("/connection-codes", requireAuth, requireCsrf, async (req, res, next) => {
    try {
      const out = await createConnectionCode(prisma, req.auth!.user.id);
      res.setHeader("Cache-Control", "no-store");
      res.status(201).json(out);
    } catch (err) {
      next(err);
    }
  });

  router.get("/devices", requireAuth, async (req, res, next) => {
    try {
      const rows = await prisma.deviceToken.findMany({
        where: { userId: req.auth!.user.id },
        orderBy: { createdAt: "desc" },
      });
      res.json({
        results: rows.map((d) => ({
          id: d.id,
          label: d.label,
          createdAt: d.createdAt,
          lastUsedAt: d.lastUsedAt,
          status: deviceStatus(d),
        })),
      });
    } catch (err) {
      next(err);
    }
  });

  router.delete("/devices/:id", requireAuth, requireCsrf, async (req, res, next) => {
    try {
      const id = z.string().uuid().safeParse(req.params.id);
      if (!id.success) throw new HttpError(404, "NOT_FOUND", "Device not found");
      const { count } = await prisma.deviceToken.updateMany({
        where: { id: id.data, userId: req.auth!.user.id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      if (count === 0) throw new HttpError(404, "NOT_FOUND", "Device not found");
      res.status(204).end();
    } catch (err) {
      next(err);
    }
  });

  // ---- extension side ----
  // Public on purpose: the one-time code is the credential. Strictly rate limited.
  router.post("/connect", limiter(opts.connectRateLimitMax ?? 10), async (req, res, next) => {
    try {
      const body = connectSchema.parse(req.body);
      const out = await exchangeCode(prisma, body.code, body.label);
      res.setHeader("Cache-Control", "no-store");
      res.status(201).json(out);
    } catch (err) {
      next(err);
    }
  });

  router.get("/me", limiter(120), requireDevice(prisma), (req, res) => {
    const d = req.device!;
    res.json({
      user: { displayName: d.user.displayName },
      device: { id: d.id, label: d.label },
    });
  });

  return router;
}
