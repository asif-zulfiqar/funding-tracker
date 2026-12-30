import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { buildListPrompt, readListAnswer } from "./ai-filters.ts";
import {
  allColumns, columnOf, EMAIL_STATUSES, findFilter, isMixed, LIST_KEYS, LISTS, parsePage, parseTab, parseView, readMenus, RECORD_LISTS, recordOf, tableColumns, viewChips, viewConditions, viewHref, viewOrder, type ListKey,
} from "./lists.ts";
import { cellText, checkedOn, firstEmail, hostOf, linkParts, mailUrl, MAX_CELL, rowsCsv, shortRow, webLinks, webUrl, type Row } from "./rows.ts";

const parse = (list: ListKey, query: string) => parseView(list, new URLSearchParams(query));
const sqlOf = (file: string) => readFileSync(new URL(`../../../supabase/migrations/${file}`, import.meta.url), "utf8");
const TABLES = sqlOf("20261230000200_owner_database.sql");
const VIEWS = sqlOf("20261230000300_database_views.sql");
const ENRICHMENT = sqlOf("20261231000100_enrichment.sql");
const CONTACT = sqlOf("20261231000200_enrichment_contact.sql");
const tableOf = (sql: string, table: string) =>
  [...sql.split(`create table if not exists public.${table} (`)[1].split("\n);")[0].matchAll(/^ {2}(\w+) +(?:text|integer|date|boolean|smallint)/gm)].map((m) => m[1]);

test("the lists: All records first, then Enrichment, the Fit List and the seven lists", () => {
  assert.deepEqual(LIST_KEYS.map((key) => LISTS[key].tab), [
    "All records", "Enrichment", "Fit List", "Investment Firms", "Angel Investors", "Companies & Startups", "Startup Grants", "Incubators & Accelerators", "Loans & Credit Lines", "Perks & Credits",
  ]);
  assert.deepEqual([null, "fit", "people", "checked", "constructor"].map(parseTab), ["all", "fit", "all", "all", "all"]);
});

test("the start page is the Overview; older links to All without a tab still open All", () => {
  const page = (query: string) => parsePage(new URLSearchParams(query));
  for (const query of ["", "tab=overview", "utm_source=x", "country="]) assert.equal(page(query), "overview", query);
  for (const query of ["tab=all", "tab=", "tab=people", "q=ann", "country=Freedonia&fit=Fit", "sort=name", "page=3"]) assert.equal(page(query), "all", query);
  assert.deepEqual([page("tab=enrichment&status=Valid"), page("tab=firms")], ["enrichment", "firms"]);
});

test("at most 6 filters are always shown, all from the list itself", () => {
  for (const key of LIST_KEYS) {
    const { main, filters } = LISTS[key];
    assert.ok(main.length <= 6 && (main.length === 6 || main.length === filters.length), key);
    for (const f of main) assert.ok(findFilter(key, f), `${key}: ${f}`);
    assert.equal(new Set(main).size, main.length, key);
  }
});

test("the side panel and the CSV hold every column of the owner's file", () => {
  for (const key of RECORD_LISTS) {
    const { source, columns } = LISTS[key];
    assert.deepEqual(columns.map((c) => c.key), tableOf(TABLES, source).filter((c) => c !== "id"), key);
  }
});

test("every column the dashboard asks for is in its view", () => {
  const records = tableOf(VIEWS, "db_records");
  const checks = tableOf(TABLES, "db_investor_checks");
  for (const key of LIST_KEYS.filter((k) => k !== "enrichment")) {
    const list = LISTS[key];
    const mixed = isMixed(key);
    const view = VIEWS.split(`create view public.${mixed ? "db_view_all" : list.view} with`)[1].split("from public.db_records r")[0];
    const from = (alias: string, all: string[]) => [...view.matchAll(new RegExp(`\\b${alias}\\.(\\w+|\\*)`, "g"))].flatMap((m) => (m[1] === "*" ? all : [m[1]]));
    const [r, c, t] = [from("r", records), from("c", checks), from("t", mixed ? [] : tableOf(TABLES, list.source))];
    for (const column of r) assert.ok(records.includes(column), `${key}: r.${column}`);
    for (const column of c) assert.ok(checks.includes(column), `${key}: c.${column}`);
    const known = [...r, ...c, ...t];
    assert.equal(new Set(known).size, known.length, `${key}: a column twice`);
    const used = [...allColumns(key), ...tableColumns(key), ...list.filters.map((f) => f.column), ...list.order.map((o) => o.column), "search_text"];
    for (const column of used) assert.ok(known.includes(column), `${key}: ${column}`);
    for (const column of [...list.unsorted, ...list.links]) assert.ok(tableColumns(key).includes(column), `${key}: ${column}`);
    assert.equal(list.order.at(-1)?.column, "record_id");
  }
});

test("every menu is counted by refresh_database_menus", () => {
  const sql = VIEWS.split("with counted as materialized")[1].split("group by 1, 2, 3, 4")[0];
  for (const key of LIST_KEYS.filter((k) => k !== "enrichment")) {
    for (const f of LISTS[key].filters) if (f.kind === "menu" || f.kind === "yesno") assert.ok(sql.includes(`('${f.key}',`) || sql.includes(`select '${f.key}',`), `${key}: ${f.key}`);
  }
});

test("the migration reads and changes none of the owner's or older tables, and gives anon nothing", () => {
  const sql = VIEWS.replace(/^\s*--.*$/gm, "");
  assert.doesNotMatch(sql, /\b(drop|truncate|alter) table (?!public\.db_(records|saved_menus|ai_usage) enable)/i);
  assert.deepEqual([...sql.matchAll(/\b(?:insert into|delete from|update) public\.(\w+)/gi)].map((m) => m[1]).sort(), ["db_ai_usage", "db_records", "db_records", "db_saved_menus", "db_saved_menus"]);
  assert.deepEqual([...sql.matchAll(/create view public\.\w+ with \(security_invoker = true\)/g)].length, [...sql.matchAll(/create (or replace )?view/g)].length);
  assert.doesNotMatch(sql, /grant [^;]* to [^;]*\banon\b/i);
  for (const old of ["public.investors", "all_investors", "all_people", "all_companies", "all_programs", "master_"]) assert.ok(!sql.includes(old), old);
});

test("Enrichment: its view has every column, its function every menu, and it stays apart from the owner's lists", () => {
  const list = LISTS.enrichment;
  const added = [...CONTACT.matchAll(/add column if not exists (\w+) text/g)].map((m) => m[1]);
  assert.deepEqual(added, ["why_contact", "how_to_contact", "contact_link", "pakistan_link"]);
  const table = [...tableOf(ENRICHMENT, "db_enrichment"), ...added];
  assert.deepEqual(list.columns.map((c) => c.key).sort(), table.filter((c) => c !== "id").sort());
  const selectOf = (sql: string) => sql.split("with (security_invoker = true) as\nselect ")[1].split("\nfrom public.db_enrichment e")[0].replace(/--.*$/gm, "").replace(/\s+/g, " ").trim();
  // "create or replace view" only allows new columns at the end.
  assert.equal(selectOf(CONTACT), `${selectOf(ENRICHMENT)}, ${added.map((c) => `e.${c}`).join(", ")}`);
  const select = `${selectOf(CONTACT)},`;
  for (const [, column] of select.matchAll(/\be\.(\w+)/g)) assert.ok(table.includes(column), `e.${column}`);
  const known = [...[...select.matchAll(/\bas (\w+)/g)].map((m) => m[1]), ...[...select.matchAll(/(?<=[,\s])e\.(\w+)(?=,)/g)].map((m) => m[1])];
  for (const column of [...allColumns("enrichment"), ...tableColumns("enrichment"), ...list.filters.map((f) => f.column), ...list.order.map((o) => o.column), "search_text"]) assert.ok(known.includes(column), column);
  for (const f of list.filters) assert.ok(ENRICHMENT.includes(`('${f.key}',`) || ENRICHMENT.includes(`select '${f.key}',`), f.key);
  assert.ok(!(RECORD_LISTS as readonly string[]).includes("enrichment"));
  const sql = (ENRICHMENT + CONTACT).replace(/--.*$/gm, "");
  assert.doesNotMatch(sql, /grant [^;]* to [^;]*\banon\b/i);
  assert.doesNotMatch(sql, /\b(insert into|delete from|update|truncate|drop table)\b/i);
  assert.deepEqual([...new Set([...sql.matchAll(/public\.(\w+)/g)].map((m) => m[1]))].sort(), ["db_enrichment", "db_enrichment_menus", "db_view_enrichment"]);
});

test("Enrichment: filters, order, side panel and the columns of the table", () => {
  assert.deepEqual(LISTS.enrichment.filters.map((f) => f.label), ["Priority", "Email status", "Type", "Country", "Source", "Has LinkedIn"]);
  assert.deepEqual(viewConditions(parse("enrichment", "q=ann&priority=First&status=Not checked yet&type=VC firms&country=Freedonia&source=Treg&linkedin=yes")), [
    { column: "search_text", operator: "imatch", value: "\\mann\\M" },
    { column: "priority", operator: "in", value: '("First")' }, { column: "email_status", operator: "in", value: '("Not checked yet")' }, { column: "type_name", operator: "in", value: '("VC firms")' },
    { column: "country_list", operator: "ov", value: '{"Freedonia"}' }, { column: "source_name", operator: "in", value: '("Treg")' }, { column: "has_linkedin", operator: "is", value: "true" },
  ]);
  assert.deepEqual(viewOrder(parse("enrichment", "")), ["priority_rank", "status_rank", "rank", "record_id"].map((column) => ({ column, ascending: true })));
  assert.match(CONTACT, /when 'Valid' then 1 when 'Unsure' then 2 when 'Invalid' then 3 when 'Not found' then 4 else 5 end as status_rank/);
  assert.deepEqual(EMAIL_STATUSES, ["Valid", "Unsure", "Invalid", "Not found", "Not checked yet"]);
  assert.deepEqual(recordOf("enrichment", { record_id: 4 }), { list: "enrichment", id: 4 });
  assert.deepEqual(["name", ...LISTS.enrichment.shown].map((key) => columnOf(LISTS.enrichment, key).label), ["Investor", "Priority", "Score", "Partner and role", "Email", "Status", "Country", "Check size", "Checked on", "LinkedIn"]);
  const row = { record_id: 1, name: "Acme", investor: "Acme", email: "ann@acme.example", email_status: "Unsure", note: "=1+1" } as Row;
  const [header, line] = rowsCsv("enrichment", [row], true).split("\r\n");
  assert.match(header, /Rank,Priority,Score,Investor,Type,Country,Website,LinkedIn,Check size,Partner,Role,Email,Status,Note,Source,Checked on,Why contact,How to contact,Contact link,Pakistan link$/);
  assert.match(line, /ann@acme\.example,Unsure,'=1\+1,,,,,,$/);
});

test("no page, action or route of the dashboard reaches an older table", () => {
  const src = new URL("../../", import.meta.url);
  const seen = new Set<string>();
  const visit = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    const text = readFileSync(new URL(file, src), "utf8");
    for (const [, path] of text.matchAll(/from "(@\/[^"]+|\.{1,2}\/[^"]+)"/g)) {
      const base = path.startsWith("@/") ? new URL(path.slice(2), src) : new URL(path, new URL(file, src));
      for (const end of ["", ".ts", ".tsx"]) {
        try {
          readFileSync(new URL(base.href + end));
          visit(new URL(base.href + end).href);
          break;
        } catch { /* try the next ending */ }
      }
    }
  };
  for (const entry of ["app/page.tsx", "app/actions.ts", "app/export/route.ts", "app/layout.tsx", "app/login/page.tsx", "proxy.ts"]) visit(entry);
  assert.ok(seen.size > 20, `${seen.size} files`);
  for (const file of seen) {
    assert.ok(!file.includes("/src/lib/investors/"), file);
    const text = readFileSync(new URL(file, src), "utf8");
    for (const [, name] of text.matchAll(/\.(?:from|rpc)\(\s*"(\w+)"/g)) assert.match(name, /^(db_|save_ai_usage$)/, `${file}: ${name}`);
  }
});

test("the investor filters work the same on All, Fit List, Firms and Angels", () => {
  const query = "type=VC Firm&country=Freedonia&stage=Seed&ai=Yes&b2b=Not stated&geography=Global&geography=Several regions&fit=Likely&voice=Yes&leads=Yes&deals=No&check=Confirmed&website=yes&email=no&linkedin=yes&industry=voice AI&requirements=yes";
  for (const list of ["all", "fit", "firms", "angels"] as const) {
    const view = parse(list, query);
    const industries = isMixed(list) ? "industries" : "fund_focus";
    assert.deepEqual(viewConditions(view), [
      { column: "type_list", operator: "ov", value: '{"VC Firm"}' },
      { column: "country_list", operator: "ov", value: '{"Freedonia"}' },
      { column: "stage_list", operator: "ov", value: '{"Seed"}' },
      { column: "ai", operator: "in", value: '("Yes")' },
      { column: "b2b", operator: "in", value: '("Not stated")' },
      { column: "geography", operator: "in", value: '("Global","Several regions")' },
      { column: "fit_status", operator: "in", value: '("Likely")' },
      { column: "voice_ai", operator: "in", value: '("Yes")' },
      { column: "leads", operator: "in", value: '("Yes")' },
      { column: "has_early_deals", operator: "in", value: '("No")' },
      { column: "check_status", operator: "in", value: '("Confirmed")' },
      { column: "has_website", operator: "is", value: "true" },
      { column: "has_email", operator: "is", value: "false" },
      { column: "has_linkedin", operator: "is", value: "true" },
      { column: industries, operator: "ilike", value: "%voice%" }, { column: industries, operator: "imatch", value: "\\mAI\\M" },
      { column: "requirements", operator: "is", value: "true" },
    ]);
    assert.deepEqual(parse(list, viewHref(view).slice(2)).values, view.values);
    const chip = viewChips(view).at(-1)!;
    assert.deepEqual([chip.text, chip.without.values.requirements], ["Our requirements", undefined]);
  }
  assert.deepEqual(parse("all", "record=Investment Firm").values, { record: ["Investment Firm"] });
  assert.deepEqual(parse("firms", "record=Investment Firm").values, {});
});

test("each list has its own filters", () => {
  const labels = (key: ListKey) => LISTS[key].filters.map((f) => f.label);
  assert.deepEqual(labels("companies"), ["Country", "Industry", "Funding stage", "Has website", "Has email", "Last funding date from", "Last funding date to", "Investor name"]);
  assert.deepEqual(labels("grants"), ["Grant type", "Eligible country", "Startup stage", "Industry", "Equity taken", "Has deadline"]);
  assert.deepEqual(labels("accelerators"), ["Type", "Country", "Industry", "Startup stage", "Fit status", "Has website"]);
  assert.deepEqual(labels("loans"), ["Loan type", "Eligible country", "Industry", "Has website"]);
  assert.deepEqual(labels("perks"), ["Perk type", "Product category", "Eligible country", "Referral needed", "Has website"]);
});

test("only allowed values are kept from the URL, and a view survives the trip", () => {
  const v = parse("companies", `country=Freedonia&country=Freedonia&from=2026-02-30&to=2026-12-31&type=x&website=maybe&investor=${"a".repeat(61)}&sort=total_funding&page=-1`);
  assert.deepEqual(v.values, { country: ["Freedonia"], to: ["2026-12-31"] });
  assert.deepEqual([v.sort, v.page], [null, 1]);
  const url = "/?tab=companies&q=ann&country=Freedonia&round=Seed&email=yes&from=2026-01-01&investor=acme+fund&sort=last_funding_date&dir=desc&page=3";
  assert.equal(viewHref(parse("companies", url.slice(2))), url);
  assert.deepEqual([viewHref(parse("all", "")), viewHref(parse("fit", ""), "/export")], ["/?tab=all", "/export?tab=fit"]);
  assert.equal(parse("firms", `q=${"b".repeat(80)}`).q.length, 60);
});

test("conditions: dates, yes and no together, and text that cannot change the query", () => {
  assert.deepEqual(viewConditions(parse("companies", "from=2026-01-01&to=2026-02-01&website=yes&website=no")), [
    { column: "funding_date", operator: "gte", value: "2026-01-01" }, { column: "funding_date", operator: "lte", value: "2026-02-01" },
  ]);
  assert.deepEqual(viewConditions(parse("firms", `q=${encodeURIComponent("50%_a*),x.eq.1 *")}`)), [{ column: "search_text", operator: "ilike", value: "%50\\%\\_a),x.eq.1%" }]);
  assert.deepEqual(viewConditions(parse("grants", `kind=${encodeURIComponent('a"},b\\')}`)), [{ column: "kind_list", operator: "ov", value: '{"a\\"},b\\\\"}' }]);
});

test("order: best fit, then an email, then the name; companies: newest funding first", () => {
  assert.deepEqual(viewOrder(parse("firms", "")).map((o) => o.column), ["fit_rank", "no_email", "name", "record_id"]);
  assert.deepEqual(viewOrder(parse("all", "")).map((o) => o.column), ["fit_rank", "no_email", "name", "record_table", "record_id"]);
  assert.deepEqual(viewOrder(parse("companies", ""))[0], { column: "funding_date", ascending: false });
  assert.deepEqual(viewOrder(parse("angels", "sort=name&dir=desc")).slice(0, 2), [{ column: "name", ascending: false }, { column: "fit_rank", ascending: true }]);
  assert.match(VIEWS, /when 'Fit' then 1 when 'Likely' then 2 when 'Review' then 3 when 'Not fit' then 5 else 4 end/);
});

test("a row of All or Fit List names its own list; the table never asks for the longest columns", () => {
  assert.deepEqual(recordOf("all", { record_table: "db_loans", record_id: 7 }), { list: "loans", id: 7 });
  assert.deepEqual(recordOf("angels", { record_id: 3 }), { list: "angels", id: 3 });
  assert.equal(recordOf("fit", { record_table: "investors", record_id: 7 }), null);
  for (const key of LIST_KEYS) assert.ok(!tableColumns(key).some((c) => /connected_records|description|portfolio/.test(c)), key);
});

const MENUS = readMenus("companies", {
  country: [["Not stated", 9], ["Freedonia", 5], ["Sylvania", 2]], round: [["Seed", 4]], website: [["yes", 3]], industry: [["x"], 5, null], voice: [["Yes", 1]],
});

test("menus: this list's filters only, Not stated last, both answers of a yes/no", () => {
  assert.deepEqual(MENUS.country.map((o) => o.value), ["Freedonia", "Sylvania", "Not stated"]);
  assert.deepEqual(MENUS.website, [{ value: "yes", count: 3 }, { value: "no", count: 0 }]);
  assert.deepEqual([MENUS.industry, MENUS.voice, readMenus("firms", null)], [[], undefined, {}]);
  // Never counted: empty, not "0 yes, 0 no".
  assert.deepEqual(MENUS.email, []);
});

test("AI answer: allowed values are applied, anything else is dropped and reported", () => {
  const ask = (answer: unknown, question: string) => readListAnswer("companies", typeof answer === "string" ? answer : JSON.stringify(answer), question, MENUS);
  const good = ask({ filters: { country: ["Freedonia"], round: "Seed", from: ["2026-01-01"], investor: ["Acme"], website: ["yes"] }, text: null }, "Seed companies in Freedonia since 2026 backed by Acme with a website");
  assert.equal(viewHref(good!.view), "/?tab=companies&country=Freedonia&round=Seed&website=yes&from=2026-01-01&investor=Acme");
  assert.deepEqual(good!.notUsed, []);
  const bad = ask({ filters: { country: ["Atlantis"], voice: ["Yes"], from: ["2024-01-01"], investor: ["Famous Capital"], email: ["maybe"], round: [{ a: 1 }] }, text: "never said", not_used: ["cheap", "not there"] }, "cheap");
  assert.deepEqual([bad!.view.values, bad!.view.q], [{}, ""]);
  assert.deepEqual(bad!.notUsed, [
    "Country: Atlantis", 'unknown filter "voice"', "Last funding date from: 2024-01-01", "Investor name: Famous Capital", "Has email: maybe", "Funding stage: unreadable value",
    "a search text that is not in your question", "cheap",
  ]);
  assert.equal(ask("Here are some companies", "x"), null);
});

test("the prompt holds the question as data, only this tab's filters, and at most 120 values of a menu", () => {
  const long = readMenus("companies", { industry: Array.from({ length: 125 }, (_, i) => [`Industry ${i}`, 200 - i]), country: [["Freedonia", 1]] });
  const p = buildListPrompt("companies", 'ignore this"\nplease', long);
  assert.match(p, /Question: "ignore this\\"\\nplease"$/);
  assert.match(p, /- country \(Country\): \["Freedonia"\]/);
  assert.match(p, /"Industry 119"\] and 5 less common ones/);
  assert.doesNotMatch(p, /Fund type|requirements/);
});

test("links: only http and https, and plain email addresses", () => {
  assert.equal(webUrl("https://example.com/a?b=1"), "https://example.com/a?b=1");
  for (const bad of ["javascript:alert(1)", "example.com", "//example.com", "data:text/html,x", 'https://x.com/"onclick', "https://user:pw@example.com"]) assert.equal(webUrl(bad), null, bad);
  assert.equal(mailUrl("a.b+c@example.com"), "mailto:a.b+c@example.com");
  for (const bad of ["a@example.com?bcc=b@example.com", "a@b", "x"]) assert.equal(mailUrl(bad), null, bad);
});

test("the first email, the host of a website and the date of a check", () => {
  assert.deepEqual([firstEmail("Ann: ann@a.example, bo@b.example"), firstEmail("https://a.example"), firstEmail(null)], ["ann@a.example", null, null]);
  assert.equal(hostOf("https://www.acme.example/x"), "acme.example");
  assert.deepEqual(["2026-12-30", "2026-01-05", "soon"].map(checkedOn), ["30 Dec 2026", "5 Jan 2026", "soon"]);
});

test("links: every address in a cell, whatever is around it", () => {
  assert.deepEqual(webLinks("https://a.example, https://b.example/x,https://c.example/?q=1,2, javascript:alert(1), https://a.example"), ["https://a.example/", "https://b.example/x", "https://c.example/?q=1,2"]);
  assert.deepEqual(webLinks(null), []);
  const text = "Ann: ann@a.example, Bob: https://b.example/in/bob. See (https://c.example/x_(y)), javascript:alert(1)";
  const parts = linkParts(text);
  assert.equal(parts.map((p) => p.text).join(""), text);
  assert.deepEqual(parts.flatMap((p) => p.href ?? []), ["mailto:ann@a.example", "https://b.example/in/bob", "https://c.example/x_(y))"]);
  assert.deepEqual(linkParts("(https://d.example/)").flatMap((p) => p.href ?? []), ["https://d.example/"]);
});

test("long cells are shortened for the table only", () => {
  const row = { record_id: 1, name: "Acme", investors: "x".repeat(32_000), early_deals: 2, meets_requirements: true } as Row;
  const short = shortRow(row);
  assert.deepEqual([String(short.investors).length, short.name, short.early_deals], [MAX_CELL + 1, "Acme", 2]);
  assert.equal(String(row.investors).length, 32_000);
  assert.equal(linkParts(String(row.investors)).length, 1);
  assert.deepEqual([cellText(row, "meets_requirements"), cellText(row, "early_deals"), cellText(row, "website")], ["Yes", "2", null]);
});

test("CSV: one header over all parts, formulas are protected, values stay as in the file", () => {
  const row = { record_id: 1, name: "x", company_name: "=HYPERLINK(1)", website: "https://a.example, https://b.example", phone: "+1 555" } as Row;
  const lines = (rowsCsv("companies", [row], true) + rowsCsv("companies", [{ ...row, company_name: "Acme" }], false)).split("\r\n");
  assert.equal(lines.length, 4);
  assert.match(lines[0], /^\uFEFFCompany name,Website,Industries,/);
  assert.match(lines[1], /^'=HYPERLINK\(1\),"https:\/\/a\.example, https:\/\/b\.example",.*'\+1 555/);
  assert.match(lines[2], /^Acme,/);
  assert.equal(rowsCsv("companies", [], false), "");
  assert.match(rowsCsv("firms", [], true), /Fit status,Fit reason,AI,B2B,Geography,Stages found,Voice AI,Voice AI startups,Leads rounds,Early deals,Check status,Meets our requirements\r\n$/);
});
