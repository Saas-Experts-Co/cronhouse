import assert from "node:assert/strict";
import { test } from "node:test";
import { main } from "./index.js";
import { loadBody } from "./body.js";
import { writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

test("cli exposes init and task subcommands", () => {
  assert.ok(main.subCommands);
  assert.ok("init" in (main.subCommands ?? {}));
  assert.ok("task" in (main.subCommands ?? {}));
  assert.ok("daemon" in (main.subCommands ?? {}));
  assert.ok("proposal" in (main.subCommands ?? {}));
  assert.ok(!("test" in (main.subCommands ?? {})));
});

test("loadBody reads a JSON file", async () => {
  const file = path.join(os.tmpdir(), `cronhouse-body-${Date.now()}.json`);
  await writeFile(file, `{"title":"From file"}\n`, "utf8");
  const body = await loadBody(file);
  assert.equal(body?.title, "From file");
});
