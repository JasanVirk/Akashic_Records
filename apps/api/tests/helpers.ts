import { PrismaClient } from "@prisma/client";
import request from "supertest";
import { createApp, type AppOptions } from "../src/app.js";

export const prisma = new PrismaClient();

export function makeApp(opts: Partial<AppOptions> = {}) {
  return createApp({ prisma, authRateLimitMax: 1000, ...opts });
}

export async function resetDb() {
  // Cascades to sessions and (later) library entries.
  await prisma.user.deleteMany();
}

export function cookieOf(res: request.Response): string | undefined {
  const raw = res.headers["set-cookie"] as unknown as string[] | undefined;
  return raw?.find((c) => c.startsWith("akashic_session="))?.split(";")[0];
}

export function tokenOf(cookie: string): string {
  return cookie.split("=")[1] ?? "";
}

export async function registerUser(
  app: ReturnType<typeof makeApp>,
  email: string,
  displayName = "Tester",
  password = "correct-horse-battery",
) {
  const res = await request(app).post("/api/auth/register").send({ email, password, displayName });
  return { res, cookie: cookieOf(res)!, csrf: res.body.csrfToken as string };
}
