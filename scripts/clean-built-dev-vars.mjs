import { rmSync } from "node:fs";

rmSync("dist/classdesk/.dev.vars", { force: true });
