import cors from "cors";
import express from "express";
import helmet from "helmet";
import { config } from "./config.js";

export function createApp() {
  const app = express();
  app.disable("x-powered-by");
  app.use(helmet());
  // Explicit origin (never wildcard) because cookie sessions use credentials.
  app.use(cors({ origin: config.WEB_ORIGIN, credentials: true }));
  app.use(express.json({ limit: "100kb" }));

  app.get("/api/health", (_req, res) => {
    res.json({ status: "ok" });
  });

  app.use((_req, res) => {
    res.status(404).json({ error: { code: "NOT_FOUND", message: "Route not found" } });
  });

  return app;
}
