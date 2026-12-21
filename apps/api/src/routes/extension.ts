import { LibraryStatus, type PrismaClient } from "@prisma/client";
import { parseChapterLabel } from "@akashic/shared";
import { Router, type RequestHandler } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { requireAuth, requireCsrf } from "../auth/middleware.js";
import { HttpError } from "../errors.js";
import { libraryInclude, presentLibraryEntry } from "./library.js";
import {
  createConnectionCode,
  deviceStatus,
  exchangeCode,
  findDevice,
  type DeviceWithUser,
} from "../extension/tokens.js";
import { decideProgress } from "../extension/progress.js";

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

// Reading sites the extension is allowed to link titles from. A real site is added here only after
// it has been assessed and approved by the owner.
export const SUPPORTED_SOURCES = ["dummy-reader"] as const;
const source = z.enum(SUPPORTED_SOURCES);
const sourceTitleKey = z.string().trim().min(1).max(200);

const searchQuery = z.object({ q: z.string().trim().min(2).max(100) });
const linkLookup = z.object({ source: source.optional(), key: sourceTitleKey.optional() });
const linkSchema = z
  .object({ source, sourceTitleKey, titleId: z.string().uuid() })
  .strict();

const progressSchema = z
  .object({
    source,
    sourceTitleKey,
    chapterLabel: z.string().max(200),
    // The user's explicit OK for a risky change, tied to the progress they were shown.
    confirm: z.object({ current: z.string().max(100).nullable() }).strict().optional(),
  })
  .strict();
const manualProgressSchema = z.object({ progress: z.string().max(200) }).strict();
const addSchema = z
  .object({ titleId: z.string().uuid(), status: z.nativeEnum(LibraryStatus) })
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
  deviceRateLimitMax?: number;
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

  // Everything below is token-scoped: the user is always the device's owner, never a request value.
  const device = [limiter(opts.deviceRateLimitMax ?? 120), requireDevice(prisma)];

  router.get("/me", ...device, (req, res) => {
    const d = req.device!;
    res.json({
      user: { displayName: d.user.displayName },
      device: { id: d.id, label: d.label },
    });
  });

  // Continue Reading, the same list the website shows.
  router.get("/continue", ...device, async (req, res, next) => {
    try {
      const rows = await prisma.userLibraryEntry.findMany({
        where: { userId: req.device!.userId, status: "READING" },
        orderBy: [{ lastProgressUpdatedAt: { sort: "desc", nulls: "last" } }, { updatedAt: "desc" }],
        take: 10,
        include: libraryInclude,
      });
      res.json({ results: rows.map(presentLibraryEntry) });
    } catch (err) {
      next(err);
    }
  });

  // Name search used to suggest which catalogue title a site title is. Suggestions only.
  router.get("/titles/search", ...device, async (req, res, next) => {
    try {
      // Escape LIKE wildcards so the search is literal text ("%%" must not match everything).
      const q = searchQuery.parse(req.query).q.replace(/[\\%_]/g, "\\$&");
      const rows = await prisma.title.findMany({
        where: {
          OR: [
            { mainTitle: { contains: q, mode: "insensitive" } },
            { originalTitle: { contains: q, mode: "insensitive" } },
            { alternativeTitles: { some: { name: { contains: q, mode: "insensitive" } } } },
          ],
        },
        orderBy: [{ mainTitle: "asc" }, { id: "asc" }],
        take: 10,
        select: {
          id: true,
          mainTitle: true,
          formatType: true,
          coverReference: true,
          libraryEntries: { where: { userId: req.device!.userId }, select: { id: true } },
        },
      });
      res.json({
        results: rows.map((t) => ({
          id: t.id,
          mainTitle: t.mainTitle,
          formatType: t.formatType,
          inLibrary: t.libraryEntries.length > 0,
        })),
      });
    } catch (err) {
      next(err);
    }
  });

  // ---- title links: (reading site, site's title key) -> catalogue title, per user ----
  const linkSelect = {
    id: true,
    source: true,
    sourceTitleKey: true,
    title: { select: { id: true, mainTitle: true } },
  } as const;
  const presentLink = async (
    userId: string,
    l: {
      id: string;
      source: string;
      sourceTitleKey: string;
      title: { id: string; mainTitle: string };
    },
  ) => ({
    id: l.id,
    source: l.source,
    sourceTitleKey: l.sourceTitleKey,
    title: l.title,
    inLibrary:
      (await prisma.userLibraryEntry.count({ where: { userId, titleId: l.title.id } })) > 0,
  });

  // Look up one link, or list all of the user's links when no key is given.
  router.get("/links", ...device, async (req, res, next) => {
    try {
      const userId = req.device!.userId;
      const q = linkLookup.parse(req.query);
      if (q.source && q.key) {
        const l = await prisma.extensionTitleLink.findUnique({
          where: { userId_source_sourceTitleKey: { userId, source: q.source, sourceTitleKey: q.key } },
          select: linkSelect,
        });
        return void res.json({ link: l ? await presentLink(userId, l) : null });
      }
      const rows = await prisma.extensionTitleLink.findMany({
        where: { userId },
        orderBy: { createdAt: "desc" },
        take: 200,
        select: linkSelect,
      });
      res.json({ results: await Promise.all(rows.map((l) => presentLink(userId, l))) });
    } catch (err) {
      next(err);
    }
  });

  // Called only when the user confirms in the popup. Replaces an existing link for the same key.
  router.put("/links", ...device, async (req, res, next) => {
    try {
      const userId = req.device!.userId;
      const body = linkSchema.parse(req.body);
      if (!(await prisma.title.findUnique({ where: { id: body.titleId }, select: { id: true } }))) {
        throw new HttpError(404, "TITLE_NOT_FOUND", "Title not found");
      }
      const link = await prisma.extensionTitleLink.upsert({
        where: {
          userId_source_sourceTitleKey: {
            userId,
            source: body.source,
            sourceTitleKey: body.sourceTitleKey,
          },
        },
        create: { userId, ...body },
        update: { titleId: body.titleId },
        select: linkSelect,
      });
      res.json({ link: await presentLink(userId, link) });
    } catch (err) {
      next(err);
    }
  });

  // ---- reading progress ----
  // The extension reports what the page shows; the backend decides (see extension/progress.ts).
  // Nothing is linked or added here: an unknown title answers NEEDS_LINK, a title that is not in
  // the library answers NEEDS_ADD, and a risky change answers NEEDS_CONFIRMATION. Only a second,
  // explicit request carrying `confirm` applies a risky change.
  router.post("/progress", ...device, async (req, res, next) => {
    try {
      const userId = req.device!.userId;
      const body = progressSchema.parse(req.body);
      let incoming: { label: string; sortValue: number | null };
      try {
        incoming = parseChapterLabel(body.chapterLabel);
      } catch {
        throw new HttpError(400, "INVALID_CHAPTER", "The chapter label is not usable");
      }

      for (let attempt = 0; attempt < 3; attempt++) {
        const link = await prisma.extensionTitleLink.findUnique({
          where: {
            userId_source_sourceTitleKey: {
              userId,
              source: body.source,
              sourceTitleKey: body.sourceTitleKey,
            },
          },
          select: { title: { select: { id: true, mainTitle: true } } },
        });
        if (!link) return void res.json({ result: "NEEDS_LINK", incoming: incoming.label });
        const title = link.title;

        const entry = await prisma.userLibraryEntry.findUnique({
          where: { userId_titleId: { userId, titleId: title.id } },
          include: libraryInclude,
        });
        if (!entry) return void res.json({ result: "NEEDS_ADD", title, incoming: incoming.label });

        const current = entry.lastReadChapterLabel;
        const decision = decideProgress(
          { label: current, sort: entry.lastReadChapterSortValue?.toNumber() ?? null },
          { label: incoming.label, sort: incoming.sortValue },
        );
        if (decision.kind === "NO_CHANGE") {
          return void res.json({
            result: "NO_CHANGE",
            title,
            current,
            incoming: incoming.label,
            entry: presentLibraryEntry(entry),
          });
        }
        // Confirmation only counts if it refers to the progress the user was shown. If the
        // recorded progress changed since (for example on the website), ask again.
        if (decision.kind === "CONFIRM" && body.confirm?.current !== current) {
          return void res.json({
            result: "NEEDS_CONFIRMATION",
            reason: decision.reason,
            title,
            current,
            incoming: incoming.label,
          });
        }

        // Apply only if nobody changed the entry in the meantime.
        const now = new Date();
        const { count } = await prisma.userLibraryEntry.updateMany({
          where: { userId, titleId: title.id, lastReadChapterLabel: current },
          data: {
            lastReadChapterLabel: incoming.label,
            lastReadChapterSortValue: incoming.sortValue,
            lastProgressUpdatedAt: now,
          },
        });
        if (count === 0) continue;
        const updated = await prisma.userLibraryEntry.findUniqueOrThrow({
          where: { userId_titleId: { userId, titleId: title.id } },
          include: libraryInclude,
        });
        return void res.json({
          result: "APPLIED",
          title,
          current,
          incoming: incoming.label,
          entry: presentLibraryEntry(updated),
        });
      }
      throw new HttpError(409, "CONFLICT", "Your progress changed while updating. Please try again.");
    } catch (err) {
      next(err);
    }
  });

  // Adds a title to the library, only when the user chooses to in the popup. No progress is set.
  router.post("/library", ...device, async (req, res, next) => {
    try {
      const userId = req.device!.userId;
      const body = addSchema.parse(req.body);
      if (!(await prisma.title.findUnique({ where: { id: body.titleId }, select: { id: true } }))) {
        throw new HttpError(404, "TITLE_NOT_FOUND", "Title not found");
      }
      const now = new Date();
      const entry = await prisma.userLibraryEntry
        .create({
          data: {
            userId,
            titleId: body.titleId,
            status: body.status,
            startedAt: body.status === "READING" || body.status === "COMPLETED" ? now : null,
            completedAt: body.status === "COMPLETED" ? now : null,
          },
          include: libraryInclude,
        })
        .catch((e: { code?: string }) => {
          if (e.code === "P2002") {
            throw new HttpError(409, "ALREADY_IN_LIBRARY", "Title is already in your library");
          }
          throw e;
        });
      res.status(201).json({ entry: presentLibraryEntry(entry) });
    } catch (err) {
      next(err);
    }
  });

  // Manual progress fallback: the user typed a chapter in the popup. This is an explicit action,
  // so it behaves like the website's own progress update (any label, backwards allowed). It only
  // touches an entry the token's user already has, and never changes the status.
  router.patch("/library/:titleId", ...device, async (req, res, next) => {
    try {
      const userId = req.device!.userId;
      const titleId = z.string().uuid().safeParse(req.params.titleId);
      if (!titleId.success) throw new HttpError(404, "NOT_FOUND", "Library entry not found");
      const body = manualProgressSchema.parse(req.body);
      let parsed: { label: string; sortValue: number | null };
      try {
        parsed = parseChapterLabel(body.progress);
      } catch {
        throw new HttpError(400, "INVALID_CHAPTER", "The chapter label is not usable");
      }
      const { count } = await prisma.userLibraryEntry.updateMany({
        where: { userId, titleId: titleId.data },
        data: {
          lastReadChapterLabel: parsed.label,
          lastReadChapterSortValue: parsed.sortValue,
          lastProgressUpdatedAt: new Date(),
        },
      });
      if (count === 0) throw new HttpError(404, "NOT_FOUND", "Library entry not found");
      const entry = await prisma.userLibraryEntry.findUniqueOrThrow({
        where: { userId_titleId: { userId, titleId: titleId.data } },
        include: libraryInclude,
      });
      res.json({ entry: presentLibraryEntry(entry) });
    } catch (err) {
      next(err);
    }
  });

  // The popup's optional "switch to Reading" prompt, sent only when the user clicks it. This is the
  // single status change the extension can make: Plan to read -> Reading, on the user's own entry.
  router.post("/library/:titleId/start-reading", ...device, async (req, res, next) => {
    try {
      const userId = req.device!.userId;
      const titleId = z.string().uuid().safeParse(req.params.titleId);
      if (!titleId.success) throw new HttpError(404, "NOT_FOUND", "Library entry not found");
      const entry = await prisma.userLibraryEntry.findUnique({
        where: { userId_titleId: { userId, titleId: titleId.data } },
        select: { status: true, startedAt: true },
      });
      if (!entry) throw new HttpError(404, "NOT_FOUND", "Library entry not found");
      if (entry.status !== "READING") {
        if (entry.status !== "PLAN_TO_READ") {
          throw new HttpError(409, "STATUS_CHANGED", "This title's status is no longer Plan to read.");
        }
        const { count } = await prisma.userLibraryEntry.updateMany({
          where: { userId, titleId: titleId.data, status: "PLAN_TO_READ" },
          data: { status: "READING", startedAt: entry.startedAt ?? new Date() },
        });
        if (count === 0) throw new HttpError(409, "STATUS_CHANGED", "This title's status is no longer Plan to read.");
      }
      const updated = await prisma.userLibraryEntry.findUniqueOrThrow({
        where: { userId_titleId: { userId, titleId: titleId.data } },
        include: libraryInclude,
      });
      res.json({ entry: presentLibraryEntry(updated) });
    } catch (err) {
      next(err);
    }
  });

  // "Disconnect" in the popup: the device revokes its own token.
  router.post("/disconnect", ...device, async (req, res, next) => {
    try {
      await prisma.deviceToken.update({
        where: { id: req.device!.id },
        data: { revokedAt: new Date() },
      });
      res.status(204).end();
    } catch (err) {
      next(err);
    }
  });

  router.delete("/links/:id", ...device, async (req, res, next) => {
    try {
      const id = z.string().uuid().safeParse(req.params.id);
      if (!id.success) throw new HttpError(404, "NOT_FOUND", "Link not found");
      const { count } = await prisma.extensionTitleLink.deleteMany({
        where: { id: id.data, userId: req.device!.userId },
      });
      if (count === 0) throw new HttpError(404, "NOT_FOUND", "Link not found");
      res.status(204).end();
    } catch (err) {
      next(err);
    }
  });

  return router;
}
