import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.OPENLEARN_CONFIG_DIR = mkdtempSync(join(tmpdir(), "openlearn-config-"));
