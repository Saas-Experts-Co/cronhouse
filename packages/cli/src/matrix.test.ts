import assert from "node:assert/strict";
import { before, describe, it } from "node:test";
import { AUTH_ROUTES, LOCAL_ONLY, ROUTES } from "@cronhouse/proxy";
import { sh, TEMP_ROOT } from "./scenarios/exec.js";
import { GROUPS } from "./scenarios/matrix/index.js";
import { PG_URL, World } from "./scenarios/matrix/world.js";
import { BIN } from "./scenarios/world.js";

const only = process.env.MATRIX_ONLY?.split(",");
const chosen = GROUPS.filter((g) => (!only || only.includes(g.name)) && (!PG_URL || g.postgres));

/** Every command a person can find by reading --help, all the way down. */
async function leaves(prefix: string[] = []): Promise<string[]> {
  const out = await sh({ home: TEMP_ROOT, codexFound: false, vaultStub: "", bin: BIN }, [...prefix, "--help"], { json: false });
  assert.equal(out.code, 0, out.stderr);
  const [, listed] = out.stdout.replace(/\x1b\[[0-9;]*m/g, "").split(/^COMMANDS$/m);
  if (!listed) return [prefix.join(" ")];
  const names = [...listed.matchAll(/^ +([a-z][a-z-]*)(?: |$)/gm)].map((m) => m[1]!);
  assert.ok(names.length, `no commands listed under ${prefix.join(" ")}`);
  return (await Promise.all(names.map((name) => leaves([...prefix, name])))).flat();
}

describe("inventory", () => {
  let all: string[] = [];
  before(async () => {
    all = (await leaves()).sort();
  });
  const covered = (pass: "native" | "proxy") => new Set(GROUPS.filter((g) => g.passes.includes(pass)).flatMap((g) => g.leaves));

  it("covers every command", () => {
    const seen = new Set([...covered("native"), ...covered("proxy")]);
    assert.deepEqual(all.filter((leaf) => !seen.has(leaf)), [], "commands with no matrix case");
    assert.deepEqual([...seen].filter((leaf) => !all.includes(leaf)), [], "cases for commands that do not exist");
  });

  it("gives every command a route or lists it as local only", () => {
    const routed = new Set<string | null>([...ROUTES, ...AUTH_ROUTES].map((r) => r.cli));
    assert.deepEqual(all.filter((leaf) => !routed.has(leaf) && !LOCAL_ONLY.includes(leaf)), []);
    assert.deepEqual([...routed].filter((leaf) => leaf && !all.includes(leaf)), []);
    assert.deepEqual(LOCAL_ONLY.filter((leaf) => routed.has(leaf) || !all.includes(leaf)), []);
  });

  it("runs every routed command through the proxy", () => {
    const seen = covered("proxy");
    assert.deepEqual([...new Set(ROUTES.map((r) => r.cli))].filter((leaf) => !seen.has(leaf)), []);
  });

  it("calls every route that has no command directly", () => {
    const direct = new Set(GROUPS.flatMap((g) => g.routes ?? []));
    const needed = AUTH_ROUTES.filter((r) => !r.cli).map((r) => `${r.method} ${r.path}`);
    assert.deepEqual(needed.filter((r) => !direct.has(r)), []);
  });
});

describe("matrix", { concurrency: Number(process.env.MATRIX_JOBS ?? 4) }, () => {
  for (const group of chosen) {
    for (const pass of group.passes) {
      it(`${group.name} (${pass})`, { timeout: 600_000 }, async () => {
        const world = await World.open(pass, group.open);
        try {
          await group.run(world);
          assert.deepEqual(group.leaves.filter((leaf) => !world.invoked.has(leaf)), [], "declared commands that never ran");
          assert.deepEqual((group.routes ?? []).filter((r) => !world.fetched.has(r)), [], "declared routes never called");
        } catch (error) {
          if (world.ctx.daemon) console.error(`daemon output:\n${world.ctx.daemon.output()}`);
          throw error;
        } finally {
          await world.close();
        }
      });
    }
  }
});
