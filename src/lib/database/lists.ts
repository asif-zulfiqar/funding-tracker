// The ten lists of the dashboard: the owner's seven lists, "All records", which joins them, the "Fit
// List" (Fit and Likely only) and "Enrichment" (contact checks, a table of its own). Their columns, filters and default order, reading the filters from
// the URL and writing them back, and the database conditions they become. Pure, so it can be
// tested. The views are in supabase/migrations/20261230000300_database_views.sql, that of
// "Enrichment" in 20261231000200_enrichment_contact.sql.

export const NOT_STATED = "Not stated";
export const PAGE_SIZE = 50;
/** Longest free text, in the search box and in every free-text filter. */
export const MAX_TEXT = 60;
const MAX_VALUES = 60;
const MAX_MENU_VALUE = 200;

/** One of the owner's lists: one table. */
export type RecordList = "firms" | "angels" | "companies" | "grants" | "accelerators" | "loans" | "perks";
/** "all" and "fit" hold records of several lists; each row names its own table. */
export type ListKey = "all" | "fit" | OpenList;
/** Lists whose records open in the side panel. The investors of "enrichment" are in the other lists too, so it is not one of RECORD_LISTS. */
export type OpenList = "enrichment" | RecordList;
export const RECORD_LISTS: readonly RecordList[] = ["firms", "angels", "companies", "grants", "accelerators", "loans", "perks"];
export const OPEN_LISTS: readonly OpenList[] = ["enrichment", ...RECORD_LISTS];
export const LIST_KEYS: readonly ListKey[] = ["all", "enrichment", "fit", ...RECORD_LISTS];

export function parseTab(value: string | null): ListKey {
  return LIST_KEYS.includes(value as ListKey) ? (value as ListKey) : "all";
}

/** The start page, or one of the lists. */
export type PageKey = "overview" | ListKey;

export const pageTitle = (page: PageKey): string => (page === "overview" ? "Overview" : LISTS[page].tab);

/** "/" is the Overview. Older links to "All" name no tab, only its filters, order or page: they still open it. */
export function parsePage(params: URLSearchParams): PageKey {
  const tab = params.get("tab");
  if (tab !== null) return tab === "overview" ? tab : parseTab(tab);
  const old = parseView("all", params);
  return hasFilters(old) || old.sort !== null || old.page > 1 ? "all" : "overview";
}

/** In the order of the status bar. */
export const EMAIL_STATUSES = ["Valid", "Unsure", "Invalid", "Not found", "Not checked yet"] as const;

/**
 * menu: values from the data, with counts; list = the column holds an array.
 * yesno: a true or false column. flag: on or left out; the only value is "yes".
 * text: words to find. date: one end of a range. hint: what the filter means, for "Ask with AI".
 */
export type Filter = { key: string; label: string; column: string; hint?: string } & (
  | { kind: "menu"; list?: true }
  | { kind: "yesno" | "flag" | "text" }
  | { kind: "date"; operator: "gte" | "lte" }
);

export interface Column {
  key: string;
  label: string;
}

export interface Order {
  column: string;
  desc?: true;
}

export interface List {
  tab: string;
  /** The header of the first column; "Name" when left out. */
  nameLabel?: string;
  /** "12 firms match" */
  one: string;
  many: string;
  view: string;
  /** The name refresh_database_menus() and db_tab_counts() use: the table, or "all" and "fit". */
  source: string;
  searches: string;
  aiExample: string;
  filters: readonly Filter[];
  /** Keys of the most used filters, at most 6: always shown, in this order. The others are behind "More filters". */
  main: readonly string[];
  /** Every column of the owner's list, in the order of the side panel and the CSV. */
  columns: readonly Column[];
  /** Our findings about investors, after the owner's columns. */
  findings: readonly Column[];
  /** Columns shown in the table after the name; all of them can be sorted, except unsorted. */
  shown: readonly string[];
  /** Shorter column headers for the table only; the side panel and the CSV keep the full label. */
  heads?: Readonly<Record<string, string>>;
  /** Texts such as "$100K - $5M": an order would mean nothing. */
  unsorted: readonly string[];
  /** Columns whose web links are shown in the table, in one column "Links". */
  links: readonly string[];
  /** Shown columns whose web and email addresses are links in their own cell. */
  linked?: readonly string[];
  order: readonly Order[];
}

/** One condition on a column. All must hold. */
export type Condition = { column: string; operator: string; value: string };

const SPELLED: Record<string, string> = { linkedin: "LinkedIn", partner_and_role: "Partner and role", number_of_exits_or_ipos: "Number of exits or IPOs", connected_records_continued: "Connected records (continued)" };
const label = (key: string): string => SPELLED[key] ?? key[0].toUpperCase() + key.slice(1).replaceAll("_", " ");
/** Column names of the database, separated by spaces; the label is the name in words. */
const columns = (keys: string): Column[] => keys.trim().split(/\s+/).map((key) => ({ key, label: label(key) }));

const menu = (key: string, text: string, column: string, hint?: string): Filter => ({ key, label: text, kind: "menu", column, ...(hint ? { hint } : {}) });
const listMenu = (key: string, text: string, column: string, hint?: string): Filter => ({ ...menu(key, text, column, hint), kind: "menu", list: true });
const yesNo = (key: string, text: string): Filter => ({ key, label: text, kind: "yesno", column: `has_${key}` });

const COUNTRY = listMenu("country", "Country", "country_list", "where it is based");
const ELIGIBLE = listMenu("eligible", "Eligible country", "eligible_list", "the country of the startup that wants to apply");
const INDUSTRY = listMenu("industry", "Industry", "industry_list");
const WEBSITE = yesNo("website", "Has website");
const EMAIL = yesNo("email", "Has email");
const FIT = menu("fit", "Fit status", "fit_status");

const REQUIREMENTS: Filter = { key: "requirements", label: "Our requirements", kind: "flag", column: "requirements", hint: 'only when the question says "our requirements"' };
/** From db_investor_checks; "Not stated" for a record without a row there. */
const investorFilters = (industryColumn: string): Filter[] => [
  listMenu("type", "Fund type", "type_list"),
  COUNTRY,
  listMenu("stage", "Stage", "stage_list", "the stages it backs"),
  menu("ai", "AI", "ai", "Yes = the investor backs AI startups"),
  menu("b2b", "B2B", "b2b", "Yes = the investor backs B2B startups"),
  menu("geography", "Geography", "geography", "where the investor invests: Global = worldwide; not where it is based"),
  FIT,
  menu("voice", "Voice AI", "voice_ai", "Yes = backed or focuses on voice AI"),
  menu("leads", "Leads rounds", "leads"),
  menu("deals", "Early deals", "has_early_deals"),
  menu("check", "Check status", "check_status", "whether the investor's record was confirmed"),
  WEBSITE, EMAIL, yesNo("linkedin", "Has LinkedIn"),
  { key: "industry", label: "Industry text", kind: "text", column: industryColumn },
  REQUIREMENTS,
];

const FINDINGS: readonly Column[] = [
  { key: "fit_status", label: "Fit status" }, { key: "fit_reason", label: "Fit reason" }, { key: "ai", label: "AI" }, { key: "b2b", label: "B2B" }, { key: "geography", label: "Geography" },
  { key: "stages_found", label: "Stages found" }, { key: "voice_ai", label: "Voice AI" }, { key: "voice_ai_startups", label: "Voice AI startups" }, { key: "leads_rounds", label: "Leads rounds" },
  { key: "early_deals", label: "Early deals" }, { key: "check_status", label: "Check status" }, { key: "meets_requirements", label: "Meets our requirements" },
];

const INVESTOR_MAIN = ["requirements", "type", "country", "stage", "ai", "b2b"];
const INVESTOR_HEADS = { fund_stage: "Stage", fit_status: "Fit" };

/** Fit, Likely, Review, none, Not fit; then records with an email; then the name. */
const BEST_FIRST: readonly Order[] = [{ column: "fit_rank" }, { column: "no_email" }, { column: "name" }, { column: "record_id" }];
const MIXED: Pick<List, "columns" | "findings" | "unsorted" | "links" | "order"> = {
  columns: [
    { key: "record_type", label: "Record type" }, { key: "name", label: "Name" }, { key: "provider", label: "Firm or provider" }, { key: "type", label: "Type" }, { key: "country", label: "Country" },
    { key: "stage", label: "Stage" }, { key: "industries", label: "Industries" }, { key: "amount", label: "Check size, funding or offer" }, { key: "website", label: "Website" },
    { key: "linkedin", label: "LinkedIn" }, { key: "emails", label: "Emails" }, { key: "record_table", label: "List" }, { key: "record_id", label: "Record id" },
  ],
  findings: FINDINGS,
  unsorted: ["amount"],
  links: ["website", "linkedin"],
  order: [{ column: "fit_rank" }, { column: "no_email" }, { column: "name" }, { column: "record_table" }, { column: "record_id" }],
};
const INVESTOR_LINKS = ["website", "linkedin", "application_link"];
const OFFER_LINKS = ["website", "application_link"];

export const LISTS: Record<ListKey, List> = {
  all: {
    tab: "All records", one: "record matches", many: "records match", view: "db_view_all", source: "all",
    searches: "Name, provider, website, person, email, place or industry",
    aiExample: "seed investors in the United Kingdom that back AI and B2B, with an email",
    filters: [{ key: "record", label: "Record type", kind: "menu", column: "record_type" }, ...investorFilters("industries")],
    main: ["requirements", "record", "type", "country", "stage", "fit"],
    ...MIXED,
    shown: ["record_type", "type", "country", "stage", "ai", "b2b", "geography", "industries", "amount", "fit_status"],
  },
  enrichment: {
    tab: "Enrichment", nameLabel: "Investor", one: "investor matches", many: "investors match", view: "db_view_enrichment", source: "db_enrichment",
    searches: "Investor, partner or email",
    aiExample: "first priority investors in Pakistan with a valid email",
    filters: [
      menu("priority", "Priority", "priority"),
      menu("status", "Email status", "email_status", "Valid = the email was checked and works; Unsure = the check could not confirm it; Not checked yet = nobody checked it"),
      menu("type", "Type", "type_name"), COUNTRY, menu("source", "Source", "source_name", "where the email comes from"), yesNo("linkedin", "Has LinkedIn"),
    ],
    main: ["priority", "status", "type", "country", "source", "linkedin"],
    columns: [
      ...columns("rank priority score investor type country website linkedin check_size partner role email"),
      { key: "email_status", label: "Status" }, { key: "note", label: "Note" }, { key: "source", label: "Source" }, { key: "checked_at", label: "Checked on" },
      ...columns("why_contact how_to_contact contact_link pakistan_link"),
    ],
    findings: [],
    shown: ["priority", "score", "partner_and_role", "email", "email_status", "country", "check_size", "checked_at", "linkedin"], unsorted: ["linkedin", "check_size"],
    heads: { partner_and_role: "Partner" }, links: [], linked: ["email", "linkedin"],
    order: [{ column: "priority_rank" }, { column: "status_rank" }, { column: "rank" }, { column: "record_id" }],
  },
  fit: {
    tab: "Fit List", one: "investor matches", many: "investors match", view: "db_view_fit", source: "fit",
    searches: "Name, website, person, email, place or industry",
    aiExample: "fit investors in the United States that lead rounds, with an email",
    filters: investorFilters("industries"),
    main: ["requirements", "type", "country", "stage", "b2b", "geography"],
    ...MIXED,
    shown: ["fit_status", "type", "country", "stage", "b2b", "geography", "voice_ai", "industries", "amount", "fit_reason"], unsorted: ["amount", "fit_reason"],
  },
  firms: {
    tab: "Investment Firms", one: "firm matches", many: "firms match", view: "db_view_firms", source: "db_firms",
    searches: "Name, website, partner, email, place or industry",
    aiExample: "pre-seed VC firms that back AI and B2B worldwide and lead rounds",
    filters: investorFilters("fund_focus"),
    columns: columns(`investor_name fund_type website fund_focus fund_stage partner_names partner_emails portfolio_companies country state city countries_they_invest_in check_size
      number_of_investments latest_investment_size latest_startup_invested_in latest_investment_date number_of_exits_or_ipos description_and_notes founding_year decision_maker_names
      decision_maker_contact_details general_email phone linkedin twitter facebook other_social_links eligibility_criteria application_link also_listed_in connected_records connected_records_continued`),
    findings: FINDINGS,
    main: INVESTOR_MAIN, heads: INVESTOR_HEADS,
    shown: ["fund_type", "country", "fund_stage", "ai", "b2b", "geography", "check_size", "fit_status", "fund_focus", "latest_investment_date"], unsorted: ["check_size"],
    links: INVESTOR_LINKS, order: BEST_FIRST,
  },
  angels: {
    tab: "Angel Investors", one: "angel investor matches", many: "angel investors match", view: "db_view_angels", source: "db_angels",
    searches: "Name, firm, website, email, place or industry",
    aiExample: "angel investors in the United Kingdom with LinkedIn, seed stage",
    filters: investorFilters("fund_focus"),
    columns: columns(`investor_name fund_type affiliated_firms role_at_each_firm website fund_focus fund_stage partner_names partner_emails portfolio_companies country state city
      countries_they_invest_in check_size number_of_investments latest_investment_size latest_startup_invested_in latest_investment_date number_of_exits_or_ipos description_and_notes
      founding_year decision_maker_names decision_maker_contact_details general_email phone linkedin twitter facebook other_social_links eligibility_criteria application_link
      also_listed_in connected_records`),
    findings: FINDINGS,
    main: INVESTOR_MAIN, heads: INVESTOR_HEADS,
    shown: ["fund_type", "affiliated_firms", "country", "fund_stage", "ai", "b2b", "check_size", "fit_status", "fund_focus", "latest_investment_date"], unsorted: ["check_size"],
    links: INVESTOR_LINKS, order: BEST_FIRST,
  },
  companies: {
    tab: "Companies & Startups", one: "company matches", many: "companies match", view: "db_view_companies", source: "db_companies",
    searches: "Name, website, founder, email, place or industry",
    aiExample: "seed companies in India funded since 2026-01-01, backed by Accel",
    filters: [
      COUNTRY, INDUSTRY, listMenu("round", "Funding stage", "round_list"), WEBSITE, EMAIL,
      { key: "from", label: "Last funding date from", kind: "date", column: "funding_date", operator: "gte" },
      { key: "to", label: "Last funding date to", kind: "date", column: "funding_date", operator: "lte" },
      { key: "investor", label: "Investor name", kind: "text", column: "investors" },
    ],
    columns: columns(`company_name website industries funding_stage_or_status short_description full_description founded_year last_funding_date total_funding investors founders_and_key_people
      twitter linkedin facebook other_social_links email phone location country also_listed_in connected_records connected_records_continued`),
    findings: [],
    main: ["country", "industry", "round", "from", "to", "investor"],
    shown: ["country", "industries", "funding_stage_or_status", "last_funding_date", "total_funding", "investors", "founded_year"], unsorted: ["total_funding"],
    links: ["website", "linkedin"], order: [{ column: "funding_date", desc: true }, { column: "no_email" }, { column: "name" }, { column: "record_id" }],
  },
  grants: {
    tab: "Startup Grants", one: "grant matches", many: "grants match", view: "db_view_grants", source: "db_grants",
    searches: "Name, provider, website, person, email, country or industry",
    aiExample: "government grants for startups in Pakistan with a deadline",
    filters: [
      listMenu("kind", "Grant type", "kind_list"), ELIGIBLE, listMenu("round", "Startup stage", "round_list"), INDUSTRY, menu("equity", "Equity taken", "equity"),
      { ...yesNo("deadline", "Has deadline"), hint: "yes = a date or time is stated, not only Rolling or Varies" },
    ],
    columns: columns(`grant_name provider grant_type website industries startup_stage amount equity_taken eligible_countries eligibility_criteria opening_date deadline status
      description_and_notes past_winners contact_names contact_details social_links provider_country application_link also_listed_in connected_records`),
    findings: [],
    main: ["kind", "eligible", "round", "industry", "equity", "deadline"],
    shown: ["provider", "grant_type", "amount", "eligible_countries", "startup_stage", "industries", "equity_taken", "deadline"], unsorted: ["amount", "deadline"],
    links: OFFER_LINKS, order: BEST_FIRST,
  },
  accelerators: {
    tab: "Incubators & Accelerators", one: "program matches", many: "programs match", view: "db_view_accelerators", source: "db_accelerators",
    searches: "Name, operator, website, person, email, place or industry",
    aiExample: "accelerators in the United Arab Emirates for fintech at pre-seed",
    filters: [listMenu("type", "Type", "type_list"), COUNTRY, INDUSTRY, listMenu("stage", "Startup stage", "stage_list"), FIT, WEBSITE],
    columns: columns(`program_name run_by type website industries startup_stage investment_amount equity_taken program_fee program_length in_person_or_remote benefits portfolio_companies
      number_of_investments number_of_exits_or_ipos country state city eligible_countries eligibility_criteria opening_date deadline description_and_notes founding_year
      partner_or_team_names contact_details social_links application_link also_listed_in connected_records connected_records_continued`),
    findings: FINDINGS,
    main: ["type", "country", "industry", "stage", "fit", "website"],
    shown: ["type", "country", "startup_stage", "industries", "investment_amount", "equity_taken", "program_length", "eligible_countries", "fit_status"],
    unsorted: ["investment_amount", "equity_taken", "program_length"],
    links: OFFER_LINKS, order: BEST_FIRST,
  },
  loans: {
    tab: "Loans & Credit Lines", one: "loan matches", many: "loans match", view: "db_view_loans", source: "db_loans",
    searches: "Name, provider, website, person, email, country or industry",
    aiExample: "venture debt for startups in India",
    filters: [listMenu("kind", "Loan type", "kind_list"), ELIGIBLE, INDUSTRY, WEBSITE],
    columns: columns(`loan_name provider loan_type website loan_amount interest_rate_or_fee repayment_period collateral_or_guarantor time_to_receive_money industries eligible_countries
      eligibility_criteria documents_needed description_and_notes contact_names contact_details social_links provider_country application_link also_listed_in connected_records`),
    findings: [],
    main: ["kind", "eligible", "industry", "website"],
    shown: ["provider", "loan_type", "eligible_countries", "industries", "loan_amount", "interest_rate_or_fee", "provider_country"], unsorted: ["loan_amount", "interest_rate_or_fee"],
    links: OFFER_LINKS, order: BEST_FIRST,
  },
  perks: {
    tab: "Perks & Credits", one: "offer matches", many: "offers match", view: "db_view_perks", source: "db_perks",
    searches: "Name, provider, website, offer, category or email",
    aiExample: "free cloud credits that need no referral",
    filters: [
      listMenu("kind", "Perk type", "kind_list"), listMenu("category", "Product category", "category_list"), ELIGIBLE,
      menu("referral", "Referral needed", "referral", "whether an investor or partner must refer the startup"), WEBSITE,
    ],
    columns: columns(`offer_name provider perk_type website product_category what_you_get value offer_length startup_stage investor_or_partner_referral_needed eligible_countries
      eligibility_criteria deadline description_and_notes contact_details social_links application_link also_listed_in connected_records`),
    findings: [],
    main: ["kind", "category", "eligible", "referral", "website"],
    shown: ["provider", "perk_type", "product_category", "what_you_get", "value", "offer_length", "eligible_countries", "investor_or_partner_referral_needed"],
    unsorted: ["what_you_get", "value", "offer_length"],
    links: OFFER_LINKS, order: BEST_FIRST,
  },
};

/** "All" and "Fit List": records of several lists. */
export const isMixed = (list: ListKey): boolean => list === "all" || list === "fit";
export const canSort = (list: List, column: string): boolean => column === "name" || (list.shown.includes(column) && !list.unsorted.includes(column));
/** The column with its label; the name has the same key in every view. */
export const columnOf = (list: List, key: string): Column =>
  key === "name" ? { key, label: list.nameLabel ?? "Name" } : ([...list.columns, ...list.findings].find((c) => c.key === key) ?? { key, label: label(key) });

/** The list and id a row comes from: its own list, or on "All" and "Fit List" the one it names. */
export function recordOf(list: ListKey, row: Record<string, unknown>): { list: OpenList; id: number } | null {
  const own = list === "all" || list === "fit" ? RECORD_LISTS.find((key) => LISTS[key].source === row.record_table) : list;
  return own ? { list: own, id: Number(row.record_id) } : null;
}

/** What the table needs: never the longest columns, and only what is shown. */
export function tableColumns(list: ListKey): string[] {
  const { shown, links } = LISTS[list];
  // The website is under the name, the role under the partner.
  return [...new Set(["record_id", ...(isMixed(list) ? ["record_table"] : []), "name", "website", ...(list === "enrichment" ? ["partner", "role"] : ["emails"]), ...shown, ...links])];
}
/** Every column of the owner's list and our findings. */
export function allColumns(list: ListKey): string[] {
  const { columns: own, findings } = LISTS[list];
  return [...new Set(["record_id", "name", ...own.map((c) => c.key), ...findings.map((c) => c.key)])];
}

export interface ListView {
  list: ListKey;
  q: string;
  /** Filter key -> values. Only a menu or yes/no can have several. */
  values: Record<string, string[]>;
  sort: string | null;
  desc: boolean;
  page: number;
}

export const emptyView = (list: ListKey): ListView => ({ list, q: "", values: {}, sort: null, desc: false, page: 1 });
/** Filters that are typed: free text and dates. */
export const isTyped = (f: Filter): boolean => f.kind === "text" || f.kind === "date";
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
  return v.length <= MAX_TEXT ? v : null;
}

export function parseView(list: ListKey, params: URLSearchParams): ListView {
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

export function viewHref(view: ListView, path = "/"): string {
  const params = new URLSearchParams({ tab: view.list });
  if (view.q) params.set("q", view.q);
  for (const f of LISTS[view.list].filters) for (const v of view.values[f.key] ?? []) params.append(f.key, v);
  if (view.sort) {
    params.set("sort", view.sort);
    if (view.desc) params.set("dir", "desc");
  }
  if (view.page > 1) params.set("page", String(view.page));
  return `${path}?${params}`;
}

export function withValues(view: ListView, key: string, values: string[]): ListView {
  const next = { ...view.values };
  if (values.length > 0) next[key] = values;
  else delete next[key];
  return { ...view, values: next, page: 1 };
}

export const hasFilters = (view: ListView): boolean => view.q !== "" || Object.keys(view.values).length > 0;

const quoted = (values: readonly string[]): string => values.map((v) => `"${v.replace(/[\\"]/g, "\\$&")}"`).join(",");

/**
 * Every word must be in the column. A word of up to 3 letters or digits must stand alone, so
 * that "AI" does not find "retail"; a longer one may be part of a word ("tech" finds "fintech").
 */
function textConditions(column: string, text: string): Condition[] {
  return text.split(" ").flatMap((word) => {
    if (/^[a-z0-9]{1,3}$/i.test(word)) return [{ column, operator: "imatch", value: `\\m${word}\\M` }];
    // PostgREST reads * as %: a * the user typed matches nothing special.
    const safe = word.replace(/[\\%_]/g, "\\$&").replace(/\*/g, "");
    return safe ? [{ column, operator: "ilike", value: `%${safe}%` }] : [];
  });
}

/** All must hold. Values were checked by cleanValue; menu values are quoted here. */
export function viewConditions(view: ListView): Condition[] {
  const out = textConditions("search_text", view.q);
  for (const f of LISTS[view.list].filters) {
    const values = view.values[f.key] ?? [];
    if (values.length === 0) continue;
    if (f.kind === "menu") out.push(f.list ? { column: f.column, operator: "ov", value: `{${quoted(values)}}` } : { column: f.column, operator: "in", value: `(${quoted(values)})` });
    else if (f.kind === "text") out.push(...textConditions(f.column, values[0]));
    else if (f.kind === "date") out.push({ column: f.column, operator: f.operator, value: values[0] });
    // Yes and no together leave nothing out.
    else if (values.length === 1) out.push({ column: f.column, operator: "is", value: values[0] === "yes" ? "true" : "false" });
  }
  return out;
}

/** The chosen column first, then the default order. Always ends with the record id, so pages never overlap. */
export function viewOrder(view: ListView): { column: string; ascending: boolean }[] {
  const { order } = LISTS[view.list];
  const chosen = view.sort ? [{ column: view.sort, ascending: !view.desc }] : [];
  return [...chosen, ...order.filter((o) => o.column !== view.sort).map((o) => ({ column: o.column, ascending: !o.desc }))];
}

export interface Chip {
  key: string;
  text: string;
  /** The view without this filter. */
  without: ListView;
}

export function viewChips(view: ListView): Chip[] {
  const out: Chip[] = view.q ? [{ key: "q", text: `Text: ${view.q}`, without: { ...view, q: "", page: 1 } }] : [];
  for (const f of LISTS[view.list].filters) {
    for (const v of view.values[f.key] ?? []) {
      const shown = f.kind === "yesno" ? (v === "yes" ? "Yes" : "No") : v;
      out.push({ key: `${f.key}:${v}`, text: f.kind === "flag" ? f.label : `${f.label}: ${shown}`, without: withValues(view, f.key, view.values[f.key].filter((x) => x !== v)) });
    }
  }
  return out;
}

/** Menu values with their number of records, as refresh_database_menus() saves them. */
export type Menus = Record<string, { value: string; count: number }[]>;

/** Reads the saved counts, {"country": [["United States", 4993], ...]}, for this list's filters. "Not stated" goes last. */
export function readMenus(list: ListKey, data: unknown): Menus {
  const out: Menus = {};
  if (typeof data !== "object" || data === null) return out;
  for (const f of LISTS[list].filters) {
    if (!isMulti(f)) continue;
    const choices = Object.hasOwn(data, f.key) ? (data as Record<string, unknown>)[f.key] : [];
    const read = (Array.isArray(choices) ? choices : []).flatMap((x: unknown) =>
      Array.isArray(x) && typeof x[0] === "string" && typeof x[1] === "number" ? [{ value: x[0], count: x[1] }] : [],
    );
    // A menu that was never counted stays empty: "0 yes, 0 no" would be untrue.
    out[f.key] = f.kind === "yesno" && read.length > 0
      ? ["yes", "no"].map((value) => ({ value, count: read.find((o) => o.value === value)?.count ?? 0 }))
      : [...read.filter((o) => o.value !== NOT_STATED), ...read.filter((o) => o.value === NOT_STATED)];
  }
  return out;
}
