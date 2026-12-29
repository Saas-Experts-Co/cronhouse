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
  assert.ok("analyze-failure" in ((main.subCommands?.run as { subCommands?: object })?.subCommands ?? {}));
  assert.ok("logs" in ((main.subCommands?.run as { subCommands?: object })?.subCommands ?? {}));
  assert.ok("duplicate" in ((main.subCommands?.task as { subCommands?: object })?.subCommands ?? {}));
  assert.ok("move-next" in ((main.subCommands?.task as { subCommands?: object })?.subCommands ?? {}));
  assert.ok("split" in ((main.subCommands?.proposal as { subCommands?: object })?.subCommands ?? {}));
  assert.ok("suggest-task" in ((main.subCommands?.chat as { subCommands?: object })?.subCommands ?? {}));
  assert.ok(!("test" in (main.subCommands ?? {})));
});

test("loadBody reads a JSON file", async () => {
  const file = path.join(os.tmpdir(), `cronhouse-body-${Date.now()}.json`);
  await writeFile(file, `{"title":"From file"}\n`, "utf8");
  const body = await loadBody(file);
  assert.equal(body?.title, "From file");
});
