// The four master lists on the dashboard, and "All", which joins them: their columns, filters and default order, reading the
// filters from the URL and writing them back, and the database conditions they become. Pure, so
// it can be tested. The views are in supabase/migrations/20261229000200_master_search.sql,
// 20261229000300_master_all.sql and 20261230000100_investor_facts.sql.

export const NOT_STATED = "Not stated";
export const PAGE_SIZE = 50;
/** Longest free text, in the search box and in every free-text filter. */
export const MAX_TEXT = 60;
const MAX_VALUES = 60;
const MAX_MENU_VALUE = 200;
const MAX_AMOUNT = 1e15;

export type RecordList = "investors" | "people" | "companies" | "programs";
export type ListKey = "all" | RecordList;
/** "checked" is the AI-checked page (src/lib/investors). */
export type Tab = ListKey | "checked";
export const RECORD_LISTS: readonly RecordList[] = ["investors", "people", "companies", "programs"];
export const LIST_KEYS: readonly ListKey[] = ["all", ...RECORD_LISTS];

export function parseTab(value: string | null): Tab {
  return value === "checked" || LIST_KEYS.includes(value as ListKey) ? (value as Tab) : "all";
}

/**
 * menu: values from the data, with counts; list = the column holds an array.
 * yesno: "yes" and "no" are PostgREST conditions. text: words to find.
 * date and amount: one end of a range. flag: on or left out; the only value is "yes".
 * hint: what the filter means, for "Ask with AI".
 */
export type Filter = { key: string; label: string; hint?: string } & (
  | { kind: "menu"; column: string; list?: true }
  | { kind: "yesno"; yes: ColumnCondition; no: ColumnCondition }
  | { kind: "flag"; on: ColumnCondition }
  | { kind: "text"; column: string }
  | { kind: "date" | "amount"; column: string; operator: "gte" | "lte" }
);

export type ColumnKind = "text" | "url" | "email" | "usd" | "number";
export interface Column {
  key: string;
  label: string;
  kind?: ColumnKind;
  /** url: a plain domain name, saved without https://, is a link too. */
  bare?: true;
}

export interface Order {
  column: string;
  desc?: true;
}

export interface List {
  tab: string;
  /** "12 investors match" */
  one: string;
  many: string;
  table: string;
  view: string;
  searches: string;
  aiExample: string;
  filters: readonly Filter[];
  /** Filter keys of the first row; the rest go in a second row. Without it: one row, typed filters above. */
  firstRow?: readonly string[];
  /** Every column of the table, in the order of the side panel and the CSV. */
  columns: readonly Column[];
  /** Columns shown in the table after the name; all of them can be sorted, except unsorted. */
  shown: readonly string[];
  unsorted?: readonly string[];
  /** The search box looks in match_text and sectors; search_text only makes that quick. */
  searchesSectors?: true;
  /** Shown in small text under the name. */
  under: string;
  order: readonly Order[];
}

/** One condition: a single column filter, or a PostgREST "or" list. All must hold. */
export type ColumnCondition = { column: string; operator: string; value: string };
export type Condition = ColumnCondition | { or: string };

const filled = (key: string, label: string, column: string): Filter => ({
  key, label, kind: "yesno",
  yes: { column, operator: "not.is", value: "null" },
  no: { column, operator: "is", value: "null" },
});
const CATEGORY: Filter = { key: "category", label: "Category", kind: "menu", column: "category_key" };
const COUNTRY: Filter = { key: "country", label: "Country", kind: "menu", column: "country_key" };
const STAGE: Filter = { key: "stage", label: "Stage", kind: "menu", column: "stage_list", list: true };
const SOURCE: Filter = { key: "source", label: "Source", kind: "menu", column: "source_list", list: true };
const SECTOR: Filter = { key: "sector", label: "Sector", kind: "text", column: "sectors" };
const FIT: Filter = { key: "fit", label: "Fit status", kind: "menu", column: "fit_key" };
const WEBSITE = filled("website", "Has website", "website");
/** Known only for investors that match one in the investors table (all_investor_facts); "Not stated" for all others. */
const FACTS: readonly Filter[] = [
  { key: "ai", label: "AI", kind: "menu", column: "ai", hint: "Yes = the investor backs AI startups" },
  { key: "b2b", label: "B2B", kind: "menu", column: "b2b", hint: "Yes = the investor backs B2B startups" },
  { key: "geography", label: "Geography", kind: "menu", column: "geography", hint: "where the investor invests: Global = worldwide; not where it is based" },
  { key: "voice", label: "Voice AI", kind: "menu", column: "voice_ai", hint: "Yes = backed or focuses on voice AI" },
  { key: "leads", label: "Leads rounds", kind: "menu", column: "leads" },
  { key: "deals", label: "Has early deals", kind: "menu", column: "early_deals" },
  { key: "check", label: "Check status", kind: "menu", column: "check_status", hint: "whether the investor's record was confirmed" },
];
const REQUIREMENTS: Filter = {
  key: "requirements", label: "Our requirements", kind: "flag", on: { column: "requirements", operator: "is", value: "true" },
  hint: "only when the question says \"our requirements\"",
};
const FIRST_ROW = ["category", "country", "stage", "ai", "b2b", "geography", "fit"];
const EMAIL = filled("email", "Has email", "emails");

const c = (key: string, label: string, kind?: ColumnKind): Column => (kind ? { key, label, kind } : { key, label });
const NAME = c("name", "Name");
/** The columns of FACTS. master_investor_list and master_all have them; all_investors does not. */
export const FACT_COLUMNS: readonly Column[] = [
  c("ai", "AI"), c("b2b", "B2B"), c("geography", "Geography"), c("voice_ai", "Voice AI"), c("leads", "Leads rounds (AI-checked tab)"),
  c("early_deals", "Has early deals"), c("check_status", "Check status"),
];
const END: Column[] = [c("notes", "Notes"), c("sources", "Sources"), c("times_found", "Times found", "number"), c("imported_at", "Imported")];
const MOST_FOUND: Order[] = [{ column: "times_found", desc: true }, { column: "name" }, { column: "id" }];

export const LISTS: Record<ListKey, List> = {
  all: {
    tab: "All", one: "record matches", many: "records match", table: "master_all", view: "master_all",
    searches: "Search name, firm or provider, website, email or sector",
    aiExample: "seed investors in the United Kingdom that back AI and B2B, with an email",
    filters: [
      { key: "record", label: "Record type", kind: "menu", column: "record_type" }, { ...CATEGORY, column: "category_list", list: true }, COUNTRY,
      { ...STAGE, hint: "for a funded company: its latest round" }, FIT, ...FACTS, SOURCE, WEBSITE, EMAIL, SECTOR, REQUIREMENTS,
    ],
    firstRow: ["record", ...FIRST_ROW],
    columns: [
      c("record_type", "Record type"), NAME, c("category", "Category"), c("firm", "Firm or provider"), { ...c("website", "Website", "url"), bare: true }, c("emails", "Emails", "email"),
      c("linkedin", "LinkedIn", "url"), c("country", "Country"), c("stage", "Stage or latest round"), c("sectors", "Sectors"), c("amount", "Check size, funding or offer"),
      c("fit_status", "Fit status"), ...FACT_COLUMNS, c("sources", "Sources"), c("times_found", "Times found", "number"), c("source_table", "Source table"), c("source_id", "Source id"),
    ],
    // The amounts are texts of different kinds: an order would mean nothing.
    shown: ["record_type", "category", "firm", "country", "stage", "ai", "b2b", "geography", "sectors", "amount", "fit_status", "times_found"], unsorted: ["amount"], under: "emails", searchesSectors: true,
    order: [{ column: "times_found", desc: true }, { column: "name" }, { column: "source_table" }, { column: "source_id" }],
  },
  investors: {
    tab: "Investors", one: "investor matches", many: "investors match", table: "all_investors", view: "master_investor_list",
    searches: "Search name, other names, website, contact person or email",
    aiExample: "pre-seed VC firms that back AI and B2B worldwide and lead rounds",
    filters: [CATEGORY, COUNTRY, STAGE, FIT, ...FACTS, SOURCE, WEBSITE, EMAIL, SECTOR, REQUIREMENTS],
    firstRow: FIRST_ROW,
    columns: [
      NAME, c("other_names", "Other names"), c("category", "Category"), c("other_categories", "Other categories"), c("fit_status", "Fit status"), c("fit_reason", "Fit reason"), ...FACT_COLUMNS,
      c("website", "Website", "url"), c("other_websites", "Other websites", "url"), c("linkedin", "LinkedIn", "url"), c("twitter", "Twitter", "url"), c("apply_link", "Apply link", "url"),
      c("emails", "Emails", "email"), c("contact_people", "Contact people"), c("country", "Country"), c("location", "Location"), c("stages", "Stages"), c("sectors", "Sectors"),
      c("check_size", "Check size"), c("invests_in", "Invests in"), c("leads_rounds", "Leads rounds"), c("accepts_pakistan", "Accepts Pakistan"), c("description", "Description"),
      c("portfolio", "Portfolio"), c("fund_raises", "Fund raises"), c("co_investors", "Co-investors"), c("deals_count", "Deals", "number"), c("last_deal", "Last deal"), c("founded", "Founded"), ...END,
    ],
    shown: ["category", "country", "stages", "ai", "b2b", "geography", "sectors", "check_size", "deals_count", "fit_status", "times_found"], under: "contact_people",
    order: [{ column: "fit_rank" }, ...MOST_FOUND],
  },
  people: {
    tab: "People & Angels", one: "person matches", many: "people match", table: "all_people", view: "master_people",
    searches: "Search name, role, firm or email",
    aiExample: "angel investors in the United Kingdom with LinkedIn, seed stage",
    filters: [CATEGORY, COUNTRY, STAGE, filled("linkedin", "Has LinkedIn", "linkedin"), EMAIL, SOURCE, { key: "firm", label: "Firm", kind: "text", column: "firm_text" }],
    columns: [
      NAME, c("category", "Category"), c("role", "Role"), c("firm", "Firm"), c("other_firms", "Other firms"), c("fit_status", "Fit status"),
      c("linkedin", "LinkedIn", "url"), c("twitter", "Twitter", "url"), c("website", "Website", "url"), c("emails", "Emails", "email"), c("country", "Country"), c("location", "Location"),
      c("stages", "Stages"), c("sectors", "Sectors"), c("check_size", "Check size"), c("invests_in", "Invests in"), c("leads_rounds", "Leads rounds"),
      c("portfolio", "Portfolio"), c("description", "Description"), ...END,
    ],
    shown: ["category", "firm", "country", "stages", "sectors", "check_size", "times_found"], under: "role",
    order: [{ column: "kind_rank" }, ...MOST_FOUND],
  },
  companies: {
    tab: "Funded Companies", one: "company matches", many: "companies match", table: "all_companies", view: "master_companies",
    searches: "Search name, website, city or email",
    aiExample: "seed companies in India funded in 2026, backed by Accel",
    filters: [
      COUNTRY, { key: "round", label: "Latest round", kind: "menu", column: "round_key" }, SOURCE, SECTOR, { key: "investor", label: "Investor name", kind: "text", column: "investors" },
      { key: "from", label: "Latest date from", kind: "date", column: "latest_date", operator: "gte" }, { key: "to", label: "Latest date to", kind: "date", column: "latest_date", operator: "lte" },
      { key: "min", label: "Total raised from (USD)", kind: "amount", column: "total_raised_usd", operator: "gte" }, { key: "max", label: "Total raised to (USD)", kind: "amount", column: "total_raised_usd", operator: "lte" },
    ],
    columns: [
      NAME, c("website", "Website", "url"), c("linkedin", "LinkedIn", "url"), c("twitter", "Twitter", "url"), c("emails", "Emails", "email"), c("country", "Country"), c("city", "City"),
      c("sectors", "Sectors"), c("founded", "Founded"), c("latest_round", "Latest round"), c("latest_date", "Latest date"), c("latest_amount_usd", "Latest amount (USD)", "usd"),
      c("total_raised_usd", "Total raised (USD)", "usd"), c("rounds_count", "Rounds", "number"), c("all_rounds", "All rounds"), c("investors", "Investors"),
      c("description", "Description"), c("proof_link", "Proof link", "url"), ...END.slice(1),
    ],
    shown: ["country", "sectors", "latest_round", "latest_date", "latest_amount_usd", "total_raised_usd", "investors"], under: "city",
    order: [{ column: "latest_date", desc: true }, { column: "name" }, { column: "id" }],
  },
  programs: {
    tab: "Grants & Credits", one: "program matches", many: "programs match", table: "all_programs", view: "master_programs",
    searches: "Search name, provider, offer or who can apply",
    aiExample: "grants available in Pakistan with a deadline",
    filters: [
      { key: "type", label: "Type", kind: "menu", column: "type_list", list: true },
      {
        key: "deadline", label: "Has deadline", kind: "yesno",
        yes: { column: "has_deadline", operator: "is", value: "true" }, no: { column: "has_deadline", operator: "is", value: "false" },
      },
      SOURCE, { key: "where", label: "Where available", kind: "text", column: "where_available" },
    ],
    columns: [
      NAME, c("provider", "Provider"), c("type", "Type"), c("offer", "Offer"), c("value_usd", "Value (USD)"), c("who_can_apply", "Who can apply"), c("where_available", "Where available"),
      c("deadline", "Deadline"), c("equity_taken", "Equity taken"), { ...c("link", "Link", "url"), bare: true }, ...END,
    ],
    shown: ["type", "offer", "value_usd", "where_available", "deadline", "equity_taken"], under: "provider",
    order: [{ column: "type" }, { column: "name" }, { column: "id" }],
  },
};

export const canSort = (list: List, column: string): boolean => column === "name" || (list.shown.includes(column) && !list.unsorted?.includes(column));

/** The list and id a row comes from: its own list, or on "All" the one it names. */
export function recordOf(list: ListKey, row: Record<string, unknown>): { list: RecordList; id: number } | null {
  if (list !== "all") return { list, id: Number(row.id) };
  const own = RECORD_LISTS.find((key) => LISTS[key].table === row.source_table);
  return own ? { list: own, id: Number(row.source_id) } : null;
}

/** The columns whose web links are shown in the table. */
export const linkColumns = (list: List): Column[] => list.columns.filter((col) => col.kind === "url" && col.key !== "other_websites");

export interface MasterView {
  list: ListKey;
  q: string;
  /** Filter key -> values. Only a menu or yes/no can have several. */
  values: Record<string, string[]>;
  sort: string | null;
  desc: boolean;
  page: number;
}

export const emptyView = (list: ListKey): MasterView => ({ list, q: "", values: {}, sort: null, desc: false, page: 1 });
/** Filters that are typed: free text, dates and amounts. */
export const isTyped = (f: Filter): boolean => f.kind === "text" || f.kind === "date" || f.kind === "amount";
export const isMulti = (f: Filter): boolean => f.kind === "menu" || f.kind === "yesno";
export const findFilter = (list: ListKey, key: string): Filter | undefined => LISTS[list].filters.find((f) => f.key === key);

const collapse = (text: string): string => text.replace(/\s+/g, " ").trim();

export function isDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}

/** The value in its clean form, or null when this filter does not allow it. Menu values are data: any short text. */
export function cleanValue(f: Filter, value: string): string | null {
  const v = f.kind === "menu" ? value : collapse(value);
  if (v.trim() === "" || v.includes("\0")) return null;
  if (f.kind === "menu") return v.length <= MAX_MENU_VALUE ? v : null;
  if (f.kind === "yesno") return v === "yes" || v === "no" ? v : null;
  if (f.kind === "flag") return v === "yes" ? v : null;
  if (f.kind === "date") return isDate(v) ? v : null;
  if (f.kind === "amount") return /^\d{1,16}(\.\d{1,2})?$/.test(v) && Number(v) <= MAX_AMOUNT ? String(Number(v)) : null;
  return v.length <= MAX_TEXT ? v : null;
}

export function parseMaster(list: ListKey, params: URLSearchParams): MasterView {
  const view = emptyView(list);
  view.q = collapse((params.get("q") ?? "").replaceAll("\0", "")).slice(0, MAX_TEXT).trim();
  for (const f of LISTS[list].filters) {
    const values = [...new Set(params.getAll(f.key).flatMap((v) => cleanValue(f, v) ?? []))].slice(0, isMulti(f) ? MAX_VALUES : 1);
    if (values.length > 0) view.values[f.key] = values;
  }
  const sort = params.get("sort");
  if (sort !== null && canSort(LISTS[list], sort)) {
    view.sort = sort;
    view.desc = params.get("dir") === "desc";
  }
  const page = Number(params.get("page"));
  if (Number.isInteger(page) && page > 1 && page <= 10_000) view.page = page;
  return view;
}

export function masterHref(view: MasterView, path = "/"): string {
  const params = new URLSearchParams();
  if (view.list !== "all") params.set("tab", view.list);
  if (view.q) params.set("q", view.q);
  for (const f of LISTS[view.list].filters) for (const v of view.values[f.key] ?? []) params.append(f.key, v);
  if (view.sort) {
    params.set("sort", view.sort);
    if (view.desc) params.set("dir", "desc");
  }
  if (view.page > 1) params.set("page", String(view.page));
  const query = params.toString();
  return query ? `${path}?${query}` : path;
}

export function withValues(view: MasterView, key: string, values: string[]): MasterView {
  const next = { ...view.values };
  if (values.length > 0) next[key] = values;
  else delete next[key];
  return { ...view, values: next, page: 1 };
}

export const hasFilters = (view: MasterView): boolean => view.q !== "" || Object.keys(view.values).length > 0;

const quoted = (values: readonly string[]): string => values.map((v) => `"${v.replace(/[\\"]/g, "\\$&")}"`).join(",");

/**
 * Every word must be in the column. A word of up to 3 letters or digits must stand alone, so
 * that "AI" does not find "retail"; a longer one may be part of a word ("tech" finds "fintech").
 */
function wordMatches(text: string): { operator: string; value: string }[] {
  return text.split(" ").flatMap((word) => {
    if (/^[a-z0-9]{1,3}$/i.test(word)) return [{ operator: "imatch", value: `\\m${word}\\M` }];
    // PostgREST reads * as %: a * the user typed matches nothing special.
    const safe = word.replace(/[\\%_]/g, "\\$&").replace(/\*/g, "");
    return safe ? [{ operator: "ilike", value: `%${safe}%` }] : [];
  });
}

const textConditions = (column: string, text: string): Condition[] => wordMatches(text).map((m) => ({ column, ...m }));

/** "All": each word in match_text or in sectors. search_text has an index and holds all of match_text. */
const sectorSearch = (text: string): Condition[] =>
  wordMatches(text).map(({ operator, value }) => {
    const is = `${operator}.${quoted([value])}`;
    return { or: `and(search_text.${is},match_text.${is}),sectors.${is}` };
  });

/** All must hold. Values were checked by cleanValue; menu values are quoted here. */
export function masterConditions(view: MasterView): Condition[] {
  const out = LISTS[view.list].searchesSectors ? sectorSearch(view.q) : textConditions("search_text", view.q);
  for (const f of LISTS[view.list].filters) {
    const values = view.values[f.key] ?? [];
    if (values.length === 0) continue;
    if (f.kind === "menu") out.push(f.list ? { column: f.column, operator: "ov", value: `{${quoted(values)}}` } : { column: f.column, operator: "in", value: `(${quoted(values)})` });
    else if (f.kind === "flag") out.push(f.on);
    else if (f.kind === "text") out.push(...textConditions(f.column, values[0]));
    else if (f.kind === "yesno") {
      // Yes and no together leave nothing out.
      if (values.length === 1) out.push(values[0] === "yes" ? f.yes : f.no);
    } else out.push({ column: f.column, operator: f.operator, value: values[0] });
  }
  return out;
}

/** The chosen column first, then the default order. Always ends with id, so pages never overlap. */
export function masterOrder(view: MasterView): { column: string; ascending: boolean }[] {
  const { order } = LISTS[view.list];
  const chosen = view.sort ? [{ column: view.sort, ascending: !view.desc }] : [];
  return [...chosen, ...order.filter((o) => o.column !== view.sort).map((o) => ({ column: o.column, ascending: !o.desc }))];
}

export interface Chip {
  key: string;
  text: string;
  /** The view without this filter. */
  without: MasterView;
}

export function masterChips(view: MasterView): Chip[] {
  const out: Chip[] = view.q ? [{ key: "q", text: `Text: ${view.q}`, without: { ...view, q: "", page: 1 } }] : [];
  for (const f of LISTS[view.list].filters) {
    for (const v of view.values[f.key] ?? []) {
      const shown = f.kind === "yesno" ? (v === "yes" ? "Yes" : "No") : f.kind === "amount" ? Number(v).toLocaleString("en-US") : v;
      out.push({ key: `${f.key}:${v}`, text: f.kind === "flag" ? f.label : `${f.label}: ${shown}`, without: withValues(view, f.key, view.values[f.key].filter((x) => x !== v)) });
    }
  }
  return out;
}

/** Menu values with their number of rows, as the database function master_menus returns them. */
export type Menus = Record<string, { value: string; count: number }[]>;

/** Reads the function's answer: {"country": [["United States", 4993], ...]}. "Not stated" goes last. */
export function readMenus(data: unknown): Menus {
  const out: Menus = {};
  if (typeof data !== "object" || data === null) return out;
  for (const [key, choices] of Object.entries(data)) {
    const read = (Array.isArray(choices) ? choices : []).flatMap((x: unknown) =>
      Array.isArray(x) && typeof x[0] === "string" && typeof x[1] === "number" ? [{ value: x[0], count: x[1] }] : [],
    );
    out[key] = [...read.filter((o) => o.value !== NOT_STATED), ...read.filter((o) => o.value === NOT_STATED)];
  }
  return out;
}
