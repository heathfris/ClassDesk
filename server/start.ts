import cloudbase from "@cloudbase/js-sdk";
import { fileURLToPath } from "node:url";

import type { CloudBaseDatabase } from "./database";
import { createHttpServer } from "./node-http";
import type { StorageBucket } from "./storage";

const env = process.env.CLOUDBASE_ENV_ID;
if (!env) throw new Error("CLOUDBASE_ENV_ID is required");

const app = cloudbase.init({ env });
const db = app.rdb() as unknown as CloudBaseDatabase;
const storage = app.storage.from("classdesk-submissions") as unknown as StorageBucket;
createHttpServer(db, storage, env, fileURLToPath(new URL("./public", import.meta.url)))
  .listen(Number(process.env.PORT ?? 9000));
