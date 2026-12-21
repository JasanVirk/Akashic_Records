import { createServer } from "node:http";
import { handle } from "./handler.js";

// Local only: bound to 127.0.0.1 so the test site is never reachable from the network.
const port = Number(process.env.DUMMY_READER_PORT ?? 4100);
createServer(handle).listen(port, "127.0.0.1", () => {
  console.log(`Dummy reading site: http://localhost:${port}/  (scenarios: see the home page)`);
});
