import type { PrismaClient } from "@prisma/client";
import { Router } from "express";
import { z } from "zod";
import { requireAuth, requireCsrf } from "../auth/middleware.js";
import { publicUser } from "./auth.js";

// .strict(): unknown keys (id, userId, role, email, passwordHash...) are rejected, not ignored.
const updateSchema = z
  .object({
    displayName: z.string().trim().min(1).max(50).optional(),
    libraryVisibility: z.enum(["PRIVATE", "PUBLIC"]).optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, "Provide at least one field to update");

export function usersRouter(prisma: PrismaClient) {
  const router = Router();

  router.get("/me", requireAuth, (req, res) => {
    res.json({ user: publicUser(req.auth!.user) });
  });

  // Identity always comes from the session, never from the URL or body.
  router.patch("/me", requireAuth, requireCsrf, async (req, res, next) => {
    try {
      const data = updateSchema.parse(req.body);
      const user = await prisma.user.update({ where: { id: req.auth!.user.id }, data });
      res.json({ user: publicUser(user) });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
