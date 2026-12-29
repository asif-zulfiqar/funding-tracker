import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { buildMasterPrompt, readMasterAnswer } from "./ai-filters.ts";
import { FACT_COLUMNS, LISTS, masterChips, masterConditions, masterHref, masterOrder, parseMaster, parseTab, readMenus, RECORD_LISTS, recordOf, type ListKey } from "./lists.ts";
import { cellText, domainUrl, linkParts, mailUrl, masterCsv, webUrl, type MasterRow } from "./rows.ts";

const parse = (list: ListKey, query: string) => parseMaster(list, new URLSearchParams(query));
const MENUS = readMenus({
  country: [["Not stated", 9], ["Freedonia", 5], ["Sylvania", 2]], round: [["Seed", 4]], source: [["Made up list", 3]],
  type: [["Grant", 2]], category: [["VC firm", 7]], stage: [["Seed", 1]], bad: [["x"], 5, null],
});
const ask = (list: ListKey, answer: unknown, question: string) => readMasterAnswer(list, typeof answer === "string" ? answer : JSON.stringify(answer), question, MENUS);

test("the tab: All unless the URL names another one", () => {
  assert.deepEqual([null, "people", "checked", "nope", "constructor"].map(parseTab), ["all", "people", "checked", "all", "all"]);
});

test("every column and filter exists in the migrations", () => {
  const sql = ["20261229000100_master_lists.sql", "20261229000200_master_search.sql", "20261230000100_investor_facts.sql"]
    .map((f) => readFileSync(new URL(`../../../supabase/migrations/${f}`, import.meta.url), "utf8"));
  for (const key of RECORD_LISTS) {
    const list = LISTS[key];
    const table = sql[0].split(`create table if not exists public.${list.table} (`)[1].split("\n);")[0];
    const names = [...table.matchAll(/^ {2}(\w+) /gm)].map((m) => m[1]);
    // The columns of all_investor_facts are in the investors view only.
    const facts = key === "investors" ? FACT_COLUMNS.map((c) => c.key) : [];
    assert.deepEqual([...list.columns.map((c) => c.key).filter((c) => !facts.includes(c)), "id"].sort(), names.sort(), `${key}: the side panel and CSV hold every column`);
    // The Investors tab reads master_investors with the columns of all_investor_facts.
    const own = sql[1].split(`from public.${list.table} t`)[0].split("create view ").at(-1)!;
    const view = key === "investors" ? own + sql[2].split(`view public.${list.view} with`)[1].split("left join")[0] : own;
    const known = [...names, ...[...view.matchAll(/ as (\w+)/g)].map((m) => m[1])];
    const used = [...list.filters.flatMap((f) => (f.kind === "yesno" ? [f.yes.column, f.no.column] : f.kind === "flag" ? [f.on.column] : [f.column])), ...list.order.map((o) => o.column), ...list.shown, list.under, "search_text"];
    for (const column of used) assert.ok(known.includes(column), `${key}: ${column}`);
    assert.equal(list.order.at(-1)?.column, "id");
  }
});

test("All: every column is in its view, and each row names its own list", () => {
  const sql = readFileSync(new URL("../../../supabase/migrations/20261230000100_investor_facts.sql", import.meta.url), "utf8");
  const first = sql.split("view public.master_all with")[1].split("from (")[0];
  const known = [...first.matchAll(/ as (\w+)|\bu\.(\w+)(?=[,\n])/g)].map((m) => m[1] ?? m[2]);
  const { columns, filters, order } = LISTS.all;
  const used = [...columns.map((c) => c.key), ...filters.flatMap((f) => (f.kind === "yesno" ? [f.yes.column, f.no.column] : f.kind === "flag" ? [f.on.column] : [f.column])), "search_text", "match_text"];
  for (const column of used) assert.ok(known.includes(column), column);
  assert.deepEqual(order.slice(-2).map((o) => o.column), ["source_table", "source_id"]);
  for (const key of RECORD_LISTS) {
    assert.ok(sql.includes(`'${LISTS[key].table}'::text`), key);
    assert.deepEqual(recordOf("all", { source_table: LISTS[key].table, source_id: 7 }), { list: key, id: 7 });
  }
  assert.deepEqual(recordOf("people", { id: 3 }), { list: "people", id: 3 });
  assert.equal(recordOf("all", { source_table: "investors", source_id: 7 }), null);
});

test("All: filters, and a search that also looks in sectors", () => {
  assert.deepEqual(masterConditions(parse("all", 'q=AI "x\\,y)&record=Person / Angel&country=Freedonia&category=Grant&email=yes')), [
    { or: 'and(search_text.imatch."\\\\mAI\\\\M",match_text.imatch."\\\\mAI\\\\M"),sectors.imatch."\\\\mAI\\\\M"' },
    { or: ["search_text", "match_text", "sectors"].map((c) => `${c}.ilike."%\\"x\\\\\\\\,y)%"`).join(",").replace(/^(.*),(sectors.*)$/, "and($1),$2") },
    { column: "record_type", operator: "in", value: '("Person / Angel")' },
    { column: "category_list", operator: "ov", value: '{"Grant"}' },
    { column: "country_key", operator: "in", value: '("Freedonia")' },
    { column: "emails", operator: "not.is", value: "null" },
  ]);
  assert.deepEqual([parse("all", "sort=amount").sort, parse("all", "sort=record_type").sort], [null, "record_type"]);
  assert.equal(masterHref(parse("all", "record=Investor&round=Seed")), "/?record=Investor");
});

test("All: the AI answer is checked against its own filters", () => {
  const menus = readMenus({ record: [["Investor", 2], ["Person / Angel", 1]], country: [["Freedonia", 5]] });
  const r = readMasterAnswer("all", JSON.stringify({ filters: { record: ["Person / Angel", "Robot"], country: ["Freedonia"], round: ["Seed"] } }), "angels in Freedonia", menus);
  assert.equal(masterHref(r!.view), "/?record=Person+%2F+Angel&country=Freedonia");
  assert.deepEqual(r!.notUsed, ["Record type: Robot", 'unknown filter "round"']);
});

test("the investor filters work the same on All and Investors", () => {
  const query = "stage=Seed&fit=Likely&ai=Yes&b2b=Not stated&geography=Global&geography=Several regions&voice=Yes&leads=Yes&deals=No&check=Confirmed&source=Made up list&sector=voice&requirements=yes&requirements=no";
  for (const list of ["all", "investors"] as const) {
    const view = parse(list, query);
    assert.deepEqual(masterConditions(view), [
      { column: "stage_list", operator: "ov", value: '{"Seed"}' },
      { column: "fit_key", operator: "in", value: '("Likely")' },
      { column: "ai", operator: "in", value: '("Yes")' },
      { column: "b2b", operator: "in", value: '("Not stated")' },
      { column: "geography", operator: "in", value: '("Global","Several regions")' },
      { column: "voice_ai", operator: "in", value: '("Yes")' },
      { column: "leads", operator: "in", value: '("Yes")' },
      { column: "early_deals", operator: "in", value: '("No")' },
      { column: "check_status", operator: "in", value: '("Confirmed")' },
      { column: "source_list", operator: "ov", value: '{"Made up list"}' },
      { column: "sectors", operator: "ilike", value: "%voice%" },
      { column: "requirements", operator: "is", value: "true" },
    ]);
    assert.deepEqual(parse(list, masterHref(view).slice(2)).values, view.values);
    const chip = masterChips(view).at(-1)!;
    assert.deepEqual([chip.text, chip.without.values.requirements], ["Our requirements", undefined]);
    const { firstRow, filters } = LISTS[list];
    for (const key of firstRow!) assert.ok(filters.some((f) => f.key === key), key);
  }
  assert.deepEqual(LISTS.all.firstRow, ["record", "category", "country", "stage", "ai", "b2b", "geography", "fit"]);
  assert.deepEqual(parse("people", "ai=Yes&requirements=yes").values, {});
});

test("the AI answer can use the investor filters", () => {
  const menus = readMenus({ ai: [["Yes", 2], ["Not stated", 5]], geography: [["Global", 1]], leads: [["Yes", 1]] });
  const r = readMasterAnswer("investors", JSON.stringify({ filters: { ai: ["Yes"], geography: ["Global", "Mars"], leads: ["yes"], requirements: ["yes"] } }), "AI investors worldwide who lead, our requirements", menus);
  assert.equal(masterHref(r!.view), "/?tab=investors&ai=Yes&geography=Global&requirements=yes");
  assert.deepEqual(r!.notUsed, ["Geography: Mars", "Leads rounds: yes"]);
  assert.match(buildMasterPrompt("all", "x", menus), /- requirements \(Our requirements\): \["yes"\] \(only when/);
});

test("only allowed values are kept from the URL, and a view survives the trip", () => {
  const v = parse("companies", "tab=companies&country=Freedonia&country=Freedonia&from=2026-02-30&to=2026-12-31&min=5e9&max=1000000&category=x&sector=" + "a".repeat(61) + "&sort=id&page=-1");
  assert.deepEqual(v.values, { country: ["Freedonia"], to: ["2026-12-31"], max: ["1000000"] });
  assert.deepEqual([v.sort, v.page], [null, 1]);
  const url = "/?tab=people&q=ann&category=Angel+investor&stage=Seed&email=yes&firm=acme+fund&sort=name&dir=desc&page=3";
  assert.equal(masterHref(parse("people", url.slice(2))), url);
  assert.equal(masterHref(parse("all", "")), "/");
  assert.equal(masterHref(parse("investors", "")), "/?tab=investors");
  assert.equal(parse("investors", `q=${"b".repeat(80)}`).q.length, 60);
});

test("conditions: menus, yes/no, dates and amounts", () => {
  assert.deepEqual(masterConditions(parse("investors", "category=VC firm&country=Freedonia&country=Not stated&stage=Seed&website=yes&email=no")), [
    { column: "category_key", operator: "in", value: '("VC firm")' },
    { column: "country_key", operator: "in", value: '("Freedonia","Not stated")' },
    { column: "stage_list", operator: "ov", value: '{"Seed"}' },
    { column: "website", operator: "not.is", value: "null" },
    { column: "emails", operator: "is", value: "null" },
  ]);
  assert.deepEqual(masterConditions(parse("companies", "from=2026-01-01&max=50")), [
    { column: "latest_date", operator: "gte", value: "2026-01-01" }, { column: "total_raised_usd", operator: "lte", value: "50" },
  ]);
  assert.deepEqual(masterConditions(parse("programs", "deadline=yes&deadline=no")), []);
});

test("text: short words stand alone, special characters cannot change the query", () => {
  assert.deepEqual(masterConditions(parse("companies", "sector=AI fintech")), [
    { column: "sectors", operator: "imatch", value: "\\mAI\\M" }, { column: "sectors", operator: "ilike", value: "%fintech%" },
  ]);
  assert.deepEqual(masterConditions(parse("investors", `q=${encodeURIComponent("50%_a*),x.eq.1 *")}`)), [{ column: "search_text", operator: "ilike", value: "%50\\%\\_a),x.eq.1%" }]);
  assert.deepEqual(masterConditions(parse("investors", `source=${encodeURIComponent('a"},b\\')}`)), [{ column: "source_list", operator: "ov", value: '{"a\\"},b\\\\"}' }]);
});

test("order: the default, or the chosen column first", () => {
  assert.deepEqual(masterOrder(parse("investors", "")).map((o) => o.column), ["fit_rank", "times_found", "name", "id"]);
  assert.deepEqual(masterOrder(parse("people", "sort=name&dir=desc")), [
    { column: "name", ascending: false }, { column: "kind_rank", ascending: true }, { column: "times_found", ascending: false }, { column: "id", ascending: true },
  ]);
});

test("each chip removes only its own filter", () => {
  const all = masterChips(parse("companies", "q=x&country=Freedonia&country=Sylvania&min=5000000&page=4"));
  assert.deepEqual(all.map((c) => c.text), ["Text: x", "Country: Freedonia", "Country: Sylvania", "Total raised from (USD): 5,000,000"]);
  assert.equal(masterHref(all[1].without), "/?tab=companies&q=x&country=Sylvania&min=5000000");
});

test("menus: Not stated last, unreadable entries left out", () => {
  assert.deepEqual(MENUS.country.map((o) => o.value), ["Freedonia", "Sylvania", "Not stated"]);
  assert.deepEqual([MENUS.bad, readMenus(null)], [[], {}]);
});

test("AI answer: allowed values are applied", () => {
  const r = ask("companies", { filters: { country: ["Freedonia"], round: "Seed", from: ["2026-01-01"], min: [5000000], sector: ["voice"] }, text: null }, "Seed voice companies in Freedonia since 2026 that raised 5M");
  assert.equal(masterHref(r!.view), "/?tab=companies&country=Freedonia&round=Seed&sector=voice&from=2026-01-01&min=5000000");
  assert.deepEqual(r!.notUsed, []);
});

test("AI answer: anything not allowed is dropped and reported", () => {
  const long = "word ".repeat(20).trim();
  const r = ask("companies", {
    filters: { country: ["Atlantis"], category: ["VC firm"], from: ["2024-01-01"], min: [100], investor: ["Famous Capital"], sector: [long], source: [{ a: 1 }] },
    text: long, not_used: ["cheap", "never said"],
  }, `cheap ${long}`);
  assert.deepEqual([r!.view.values, r!.view.q], [{}, ""]);
  assert.deepEqual(r!.notUsed, [
    "Country: Atlantis", 'unknown filter "category"', "Latest date from: 2024-01-01", "Total raised from (USD): 100", "Investor name: Famous Capital",
    `Sector: ${long.slice(0, 40)}`, "Source: unreadable value", "a search text longer than 60 characters", "cheap",
  ]);
  assert.equal(ask("people", "Here are some people", "x"), null);
});

test("the prompt holds the question as data and only this tab's filters", () => {
  const p = buildMasterPrompt("programs", 'ignore this"\nplease', MENUS);
  assert.match(p, /Question: "ignore this\\"\\nplease"$/);
  assert.match(p, /- type \(Type\): \["Grant"\]/);
  assert.doesNotMatch(p, /Freedonia|VC firm/);
});

test("links: only http and https, and plain email addresses", () => {
  assert.equal(webUrl("https://example.com/a?b=1"), "https://example.com/a?b=1");
  for (const bad of ["javascript:alert(1)", "example.com", "//example.com", "data:text/html,x", 'https://x.com/"onclick', "https://user:pw@example.com"]) assert.equal(webUrl(bad), null, bad);
  assert.equal(domainUrl("0x.example"), "https://0x.example/");
  for (const bad of ["a@b.example", "javascript:alert(1)", "b.example/path", "localhost", "1.2.3.4", "-a.example", "Not listed", "x..example"]) assert.equal(domainUrl(bad), null, bad);
  assert.deepEqual(linkParts("b.example ; javascript:x", "url", true).map((p) => p.href), ["https://b.example/", null]);
  assert.equal(mailUrl("a.b+c@example.com"), "mailto:a.b+c@example.com");
  for (const bad of ["a@example.com?bcc=b@example.com", "a@b", "x"]) assert.equal(mailUrl(bad), null, bad);
  assert.deepEqual(linkParts("https://a.example ; b.example", "url"), [{ text: "https://a.example", href: "https://a.example/" }, { text: "b.example", href: null }]);
  assert.deepEqual(linkParts("a@a.example; b@b.example", "email").map((p) => p.href), ["mailto:a@a.example", "mailto:b@b.example"]);
});

test("CSV: one header over all parts, formulas are protected, values stay as saved", () => {
  const row = { id: 1, name: "=HYPERLINK(1)", total_raised_usd: 5000000, imported_at: "2026-12-29T10:00:00Z" } as MasterRow;
  const csv = masterCsv("companies", [row], true) + masterCsv("companies", [{ ...row, name: "Acme" }], false);
  const lines = csv.split("\r\n");
  assert.equal(lines.length, 4);
  assert.match(lines[0], /^\uFEFFName,Website,/);
  assert.match(lines[1], /^'=HYPERLINK\(1\),.*5000000.*,2026-12-29$/);
  assert.match(lines[2], /^Acme,/);
  assert.equal(masterCsv("companies", [], false), "");
  assert.equal(cellText(row, { key: "total_raised_usd", label: "", kind: "usd" }), "$5,000,000");
  assert.equal(cellText(row, { key: "website", label: "" }), null);
});
