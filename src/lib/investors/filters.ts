// The dashboard's filters: allowed values, reading them from the URL and writing them back,
// and the database conditions they become. Pure, so it can be tested. Anything that is not
// an allowed value is dropped here, whether it comes from the URL or from the AI search box.

import { CHECK_STATUSES, FIT_STATUSES, INVESTOR_STAGES, INVESTOR_TYPES, VOICE_AI_VALUES } from "../../../shared/constants.ts";

export interface Option {
  value: string;
  label: string;
}

export const LABELS: Record<string, string> = {
  vc: "VC firm", angel: "Angel", other: "Other",
  pre_seed: "Pre-seed", seed: "Seed", series_a: "Series A", series_b: "Series B", growth: "Growth", early: "Any early-stage sign",
  yes: "Yes", no: "No", not_stated: "Not stated", consumer_only: "Consumer only",
  global: "Global", multi_region: "Several regions", limited: "One region only",
  not_found: "Not found on website", not_checked: "Not checked",
  fit: "Fit", likely: "Likely", not_fit: "Not fit", review: "Review", unchecked: "Unchecked",
  confirmed: "Confirmed", needs_review: "Needs review",
};
export const label = (value: string): string => LABELS[value] ?? value;
const options = (values: readonly string[]): Option[] => values.map((value) => ({ value, label: label(value) }));

export const FILTER_KEYS = [
  "type", "stage", "ai", "b2b", "geography", "country", "voice", "fit", "check", "source", "website", "deals", "leads",
] as const;
export type FilterKey = (typeof FILTER_KEYS)[number];

/** options null: the values are known at run time (countries, sources). */
export const FILTERS: Record<FilterKey, { label: string; options: Option[] | null }> = {
  type: { label: "Type", options: options(INVESTOR_TYPES) },
  stage: { label: "Stage", options: options([...INVESTOR_STAGES, "early"]) },
  ai: { label: "AI", options: options(["yes", "not_stated"]) },
  b2b: { label: "B2B", options: options(["yes", "consumer_only", "not_stated"]) },
  geography: { label: "Geography", options: options(["global", "multi_region", "limited", "not_stated"]) },
  country: { label: "Country", options: null },
  voice: { label: "Voice AI", options: options(VOICE_AI_VALUES) },
  fit: { label: "Fit status", options: options(FIT_STATUSES) },
  check: { label: "Check status", options: options(CHECK_STATUSES) },
  source: { label: "Source", options: null },
  website: { label: "Has website", options: options(["yes", "no"]) },
  deals: { label: "Has early deals", options: options(["yes", "no"]) },
  leads: { label: "Leads rounds", options: options(["yes"]) },
};

/** Sortable columns -> the view's column. */
export const SORTS = {
  name: "name", type: "type", ai: "is_ai", b2b: "is_b2b", geography: "geography", country: "country", deals: "deals", status: "fit_rank",
} as const;
export type SortKey = keyof typeof SORTS;

export interface View {
  q: string;
  selected: Partial<Record<FilterKey, string[]>>;
  /** The "Our requirements" preset. On unless the URL says view=all. */
  requirements: boolean;
  sort: SortKey | null;
  desc: boolean;
  page: number;
}

export const PAGE_SIZE = 50;
export const MAX_QUERY = 100;
const MAX_VALUES = 60;
const MAX_SOURCE = 100;

export const emptyView = (requirements: boolean): View => ({ q: "", selected: {}, requirements, sort: null, desc: false, page: 1 });

const regions = new Intl.DisplayNames(["en"], { type: "region", fallback: "none" });
/** The country's name, or null when the text is not a known two-letter code. */
export function countryName(code: string): string | null {
  if (!/^[A-Z]{2}$/.test(code)) return null;
  return regions.of(code) ?? null;
}

export function isAllowed(key: FilterKey, value: string): boolean {
  if (key === "country") return countryName(value) !== null;
  if (key === "source") return value.trim() !== "" && value.length <= MAX_SOURCE;
  return FILTERS[key].options?.some((o) => o.value === value) ?? false;
}

export const cleanText = (text: string): string => text.replace(/\s+/g, " ").trim().slice(0, MAX_QUERY);

export function parseView(params: URLSearchParams): View {
  const view = emptyView(params.get("view") !== "all");
  view.q = cleanText(params.get("q") ?? "");
  for (const key of FILTER_KEYS) {
    const values = [...new Set(params.getAll(key))].filter((v) => isAllowed(key, v)).slice(0, MAX_VALUES);
    if (values.length > 0) view.selected[key] = values;
  }
  const sort = params.get("sort");
  if (sort !== null && Object.hasOwn(SORTS, sort)) {
    view.sort = sort as SortKey;
    view.desc = params.get("dir") === "desc";
  }
  const page = Number(params.get("page"));
  if (Number.isInteger(page) && page > 1 && page <= 10_000) view.page = page;
  return view;
}

/** Next.js gives searchParams as an object; missing values are left out. */
export function toParams(record: Record<string, string | string[] | undefined>): URLSearchParams {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(record)) for (const v of [value ?? []].flat()) params.append(key, v);
  return params;
}

export function viewToParams(view: View): URLSearchParams {
  // This page is the AI-checked tab; without a tab the URL opens the Investors list.
  const params = new URLSearchParams({ tab: "checked" });
  if (!view.requirements) params.set("view", "all");
  if (view.q) params.set("q", view.q);
  for (const key of FILTER_KEYS) for (const v of view.selected[key] ?? []) params.append(key, v);
  if (view.sort) {
    params.set("sort", view.sort);
    if (view.desc) params.set("dir", "desc");
  }
  if (view.page > 1) params.set("page", String(view.page));
  return params;
}

export function viewHref(view: View, path = "/"): string {
  return `${path}?${viewToParams(view)}`;
}

/** One condition: either a PostgREST "or" list, or a single column filter. All must hold. */
export type Condition = { or: string } | { column: string; operator: string; value: string };

const isTrue = (column: string): Condition => ({ column, operator: "is", value: "true" });

export const REQUIREMENTS: readonly Condition[] = [
  isTrue("is_early"),
  isTrue("is_ai"),
  { column: "is_b2b", operator: "not.is", value: "false" }, // not stated is kept
  { column: "geography", operator: "neq", value: "limited" },
  { column: "fit_status", operator: "neq", value: "not_fit" },
];

const COLUMN_VALUES: Partial<Record<FilterKey, string>> = {
  type: "type", geography: "geography", country: "country", voice: "voice_ai", fit: "fit_status", check: "check_status",
};
const EXPRESSIONS: Partial<Record<FilterKey, Record<string, string>>> = {
  stage: { early: "is_early.is.true" },
  ai: { yes: "is_ai.is.true", not_stated: "is_ai.is.null" },
  b2b: { yes: "is_b2b.is.true", consumer_only: "is_b2b.is.false", not_stated: "is_b2b.is.null" },
  website: { yes: "website.not.is.null", no: "website.is.null" },
  deals: { yes: "deals.gt.0", no: "deals.eq.0" },
  // Free text in the lists, e.g. "Yes", "Yes, but equally happy to co-invest", "We lead rounds where ...".
  leads: { yes: "leads_rounds.ilike.yes*,leads_rounds.ilike.we lead*" },
};

/** The conditions for a view. Values were checked by parseView; sources and text are quoted here. */
export function viewConditions(view: View): Condition[] {
  const out: Condition[] = view.requirements ? [...REQUIREMENTS] : [];
  for (const word of view.q.toLowerCase().split(" ").filter(Boolean)) {
    // PostgREST reads * as %: a * the user typed matches nothing special.
    const text = word.replace(/[\\%_]/g, "\\$&").replace(/\*/g, "");
    if (text) out.push({ column: "search_text", operator: "ilike", value: `%${text}%` });
  }
  for (const key of FILTER_KEYS) {
    const values = (view.selected[key] ?? []).filter((v) => isAllowed(key, v));
    if (values.length === 0) continue;
    if (key === "source") {
      const list = values.map((v) => `"${v.replace(/[\\"]/g, "\\$&")}"`).join(",");
      out.push({ column: "directory_source", operator: "ov", value: `{${list}}` });
    } else if (COLUMN_VALUES[key]) {
      out.push({ column: COLUMN_VALUES[key], operator: "in", value: `(${values.join(",")})` });
    } else {
      out.push({ or: values.map((v) => EXPRESSIONS[key]?.[v] ?? `stages.cs.{${v}}`).join(",") });
    }
  }
  return out;
}

export interface Chip {
  key: FilterKey | "q" | "requirements";
  text: string;
  /** The view without this filter. */
  without: View;
}

export function chips(view: View): Chip[] {
  const out: Chip[] = [];
  if (view.requirements) out.push({ key: "requirements", text: "Our requirements", without: { ...view, requirements: false, page: 1 } });
  if (view.q) out.push({ key: "q", text: `Text: ${view.q}`, without: { ...view, q: "", page: 1 } });
  for (const key of FILTER_KEYS) {
    for (const v of view.selected[key] ?? []) {
      const text = `${FILTERS[key].label}: ${key === "country" ? v : label(v)}`;
      out.push({ key, text, without: withFilter(view, key, (view.selected[key] ?? []).filter((x) => x !== v)) });
    }
  }
  return out;
}

export function withFilter(view: View, key: FilterKey, values: string[]): View {
  const selected = { ...view.selected };
  if (values.length > 0) selected[key] = values;
  else delete selected[key];
  return { ...view, selected, page: 1 };
}
