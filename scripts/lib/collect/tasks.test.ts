import assert from "node:assert/strict";
import { test } from "node:test";
import { buildTasks, buildTestTasks, lookbackPeriod } from "./tasks.ts";

const today = new Date("2026-12-24T10:00:00Z");

test("lookback starts exactly 3 months before today and is split by calendar month", () => {
  const lb = lookbackPeriod(today);
  assert.equal(lb.from, "2026-09-24");
  assert.equal(lb.to, "2026-12-24");
  assert.deepEqual(lb.months.map((m) => `${m.month} ${m.from}..${m.to}`), [
    "2026-12 2026-12-01..2026-12-24",
    "2026-11 2026-11-01..2026-11-30",
    "2026-10 2026-10-01..2026-10-31",
    "2026-09 2026-09-24..2026-09-30",
  ]);
});

test("lookback start for month ends and year boundaries", () => {
  assert.equal(lookbackPeriod(new Date("2026-12-31T12:00:00Z")).from, "2026-09-30");
  assert.equal(lookbackPeriod(new Date("2026-05-31T12:00:00Z")).from, "2026-02-28");
  assert.equal(lookbackPeriod(new Date("2027-01-15T00:00:00Z")).from, "2026-10-15");
  assert.equal(lookbackPeriod(new Date("2026-12-01T00:00:00Z")).months.at(-1)?.from, "2026-09-01");
});

test("task keys stay the same from one day to the next, so a run can resume", () => {
  const keys = (d: string) => new Set(buildTasks(new Date(d)).map((t) => t.key));
  const day1 = keys("2026-12-24T10:00:00Z");
  const day2 = keys("2026-12-25T10:00:00Z");
  assert.deepEqual([...day2].filter((k) => !day1.has(k)), []);
});

test("task list: 8 countries x (4 month slices x 2 categories + 5 others) + 2 global", () => {
  const tasks = buildTasks(today);
  assert.equal(tasks.length, 8 * (4 * 2 + 5) + 2);
  assert.equal(new Set(tasks.map((t) => t.key)).size, tasks.length);
});

test("tasks run in country order, Pakistan first, global last", () => {
  const tasks = buildTasks(today);
  const countryOrder = [...new Set(tasks.map((t) => t.country ?? "global"))];
  assert.deepEqual(countryOrder, ["PK", "AE", "SA", "QA", "US", "GB", "CA", "AU", "global"]);
  assert.equal(tasks[0].key, "startups:PK:voice_ai:2026-12");
  assert.equal(tasks[1].key, "startups:PK:ai:2026-12");
  assert.deepEqual(tasks.slice(-2).map((t) => t.key), ["grants:global", "credits:global"]);
});

// Same order as the full run: Pakistan before UAE, global last.
test("--test runs the UAE startup tasks for the latest month, Pakistan VC firms and startup credits", () => {
  assert.deepEqual(buildTestTasks(today).map((t) => t.key), [
    "vc_firms:PK",
    "startups:AE:voice_ai:2026-12",
    "startups:AE:ai:2026-12",
    "credits:global",
  ]);
});
