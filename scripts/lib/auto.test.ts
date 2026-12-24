// npm run auto: order of the steps and stopping at the first failure. No step is really run.

import assert from "node:assert/strict";
import { test } from "node:test";
import { AUTO_STEPS, runSteps } from "./auto.ts";
import { isCi } from "./ci.ts";

test("qualify, then scan:voice, then the exports", () => {
  assert.deepEqual(AUTO_STEPS.map((s) => s.name), ["qualify", "scan:voice", "export:vc", "export:voice", "export:fit"]);
});

test("all steps run when each succeeds", async () => {
  const result = await runSteps(AUTO_STEPS, async () => 0);
  assert.deepEqual(result, { ok: true, ran: AUTO_STEPS.map((s) => s.name) });
});

test("stops at the first failure; later steps do not run", async () => {
  const ran: string[] = [];
  const result = await runSteps(AUTO_STEPS, async (step) => {
    ran.push(step.name);
    return step.name === "scan:voice" ? 3 : 0;
  });
  assert.deepEqual(result, { ok: false, ran: ["qualify", "scan:voice"], failed: "scan:voice", exitCode: 3 });
  assert.deepEqual(ran, ["qualify", "scan:voice"]);
});

test("CI mode is on only for CI=true or 1", () => {
  assert.equal(isCi({ CI: "true" }), true);
  assert.equal(isCi({ CI: "1" }), true);
  assert.equal(isCi({ CI: "false" }), false);
  assert.equal(isCi({}), false);
});
