import { createApp } from "./app.js";
import { config } from "./config.js";
import { prisma } from "./db.js";

createApp({ prisma }).listen(config.PORT, () => {
  console.log(`API listening on port ${config.PORT}`);
});
