import assert from "node:assert/strict";
import { test } from "node:test";
import { buildTasks, buildTestTasks, filterTasks, lookbackPeriod, parseCountries, parseOnly } from "./tasks.ts";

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

test("task list: 8 countries x (3 VC + 4 others + 4 month slices x 2 categories) + 2 global", () => {
  const tasks = buildTasks(today);
  assert.equal(tasks.length, 8 * (3 + 4 + 4 * 2) + 2);
  assert.equal(new Set(tasks.map((t) => t.key)).size, tasks.length);
});

test("tasks run in country order PK, AE, QA, SA, then US, GB, CA, AU; global last", () => {
  const tasks = buildTasks(today);
  const countryOrder = [...new Set(tasks.map((t) => t.country ?? "global"))];
  assert.deepEqual(countryOrder, ["PK", "AE", "QA", "SA", "US", "GB", "CA", "AU", "global"]);
  assert.deepEqual(tasks.slice(-2).map((t) => t.key), ["grants:global", "credits:global"]);
});

test("inside a country: 3 VC firm searches first, then angels, accelerators, directories, grants, startups last", () => {
  const pk = buildTasks(today).filter((t) => t.country === "PK");
  assert.deepEqual(pk.slice(0, 7).map((t) => t.key), [
    "vc_firms:PK:based",
    "vc_firms:PK:ai_seed",
    "vc_firms:PK:association",
    "angels:PK",
    "accelerators:PK",
    "directories:PK",
    "grants:PK",
  ]);
  assert.ok(pk.slice(7).every((t) => t.kind === "startups"));
  assert.equal(pk[7].key, "startups:PK:voice_ai:2026-12");
});

test("filters: --only and --countries", () => {
  const all = buildTasks(today);
  const vc = filterTasks(all, { only: ["vc_firms"], countries: ["PK", "AE", "QA", "SA"] });
  assert.equal(vc.length, 12);
  assert.deepEqual([...new Set(vc.map((t) => t.country))], ["PK", "AE", "QA", "SA"]);
  assert.ok(vc.every((t) => t.kind === "vc_firms"));

  // A country list leaves out global tasks.
  assert.deepEqual(filterTasks(all, { only: ["grants"], countries: ["GB"] }).map((t) => t.key), ["grants:GB"]);
  // Without a country list, global tasks stay.
  assert.deepEqual(filterTasks(all, { only: ["credits"], countries: null }).map((t) => t.key), ["credits:global"]);
  assert.equal(filterTasks(all, { only: null, countries: null }).length, all.length);
});

test("parseOnly and parseCountries accept lists and reject unknown values", () => {
  assert.deepEqual(parseOnly("vc_firms, Angels,vc_firms"), ["vc_firms", "angels"]);
  assert.deepEqual(parseCountries("pk,AE, qa,SA"), ["PK", "AE", "QA", "SA"]);
  assert.throws(() => parseOnly("vc"), /unknown task kind "vc".*vc_firms/);
  assert.throws(() => parseOnly(""), /--only/);
  assert.throws(() => parseCountries("PK,XX"), /unknown country code "XX".*PK/);
  assert.throws(() => parseCountries(","), /--countries/);
});

// Same order as the full run: Pakistan before UAE, global last.
test("--test runs Pakistan VC firms, the UAE startup tasks for the latest month and startup credits", () => {
  assert.deepEqual(buildTestTasks(today).map((t) => t.key), [
    "vc_firms:PK:based",
    "startups:AE:voice_ai:2026-12",
    "startups:AE:ai:2026-12",
    "credits:global",
  ]);
});
