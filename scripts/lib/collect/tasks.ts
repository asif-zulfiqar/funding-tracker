// The list of collection tasks, built from the countries in shared/constants.ts.

import {
  CATEGORIES,
  COUNTRIES,
  LOOKBACK_MONTHS,
  type Category,
  type CountryCode,
  type ResourceType,
} from "../../../shared/constants.ts";

export const TASK_KINDS = ["vc_firms", "angels", "accelerators", "directories", "grants", "startups", "credits"] as const;
export type TaskKind = (typeof TASK_KINDS)[number];

/** The 3 VC firm searches per country. */
export const VC_VARIANTS = ["based", "ai_seed", "association"] as const;
export type VcVariant = (typeof VC_VARIANTS)[number];

export interface Period {
  /** "YYYY-MM" */
  month: string;
  /** Inclusive dates, "YYYY-MM-DD". */
  from: string;
  to: string;
}

export interface Task {
  key: string;
  kind: TaskKind;
  /** null means global. */
  country: CountryCode | null;
  countryName: string | null;
  /** Only for startup tasks. */
  category?: Category;
  /** Only for startup tasks. */
  period?: Period;
  /** Only for VC firm tasks. */
  variant?: VcVariant;
  label: string;
}

/** The resource types a task may return. */
export const RESOURCE_TYPES_BY_KIND: Partial<Record<TaskKind, readonly ResourceType[]>> = {
  directories: ["directory"],
  accelerators: ["accelerator", "incubator"],
  grants: ["grant"],
  credits: ["credit"],
};

export interface Lookback {
  /** Inclusive dates, "YYYY-MM-DD". */
  from: string;
  to: string;
  /** Newest month first. */
  months: Period[];
}

const isoDate = (d: Date) => d.toISOString().slice(0, 10);

/** The same day N months earlier (UTC), moved to the month's last day if it has no such day. */
export function monthsBefore(today: Date, n: number): Date {
  const y = today.getUTCFullYear();
  const m = today.getUTCMonth() - n;
  const lastDay = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(today.getUTCDate(), lastDay)));
}

/**
 * From exactly LOOKBACK_MONTHS before today to today, in UTC (24 Dec 2026 -> 24 Sep 2026).
 * Startup tasks are split by calendar month, each clipped to the lookback, so task keys
 * ("startups:PK:ai:2026-09") stay the same from one day to the next and a run can resume.
 */
export function lookbackPeriod(today: Date, monthCount = LOOKBACK_MONTHS): Lookback {
  const from = isoDate(monthsBefore(today, monthCount));
  const to = isoDate(today);
  const months: Period[] = [];
  for (let i = 0; ; i++) {
    const first = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - i, 1));
    const last = isoDate(new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)));
    if (last < from) break;
    const firstIso = isoDate(first);
    months.push({
      month: firstIso.slice(0, 7),
      from: firstIso > from ? firstIso : from,
      to: last < to ? last : to,
    });
  }
  return { from, to, months };
}

// Voice AI first, then other AI-native startups.
const STARTUP_CATEGORIES: readonly Category[] = ["voice_ai", "ai"];
const categoryLabel = (c: Category) => CATEGORIES.find((x) => x.value === c)?.label ?? c;

// Run order inside each country: VC firms first, startups last.
const COUNTRY_KINDS: { kind: Exclude<TaskKind, "vc_firms" | "startups" | "credits">; label: string }[] = [
  { kind: "angels", label: "angel investors" },
  { kind: "accelerators", label: "accelerators and incubators" },
  { kind: "directories", label: "investor directories" },
  { kind: "grants", label: "grants and zero-equity funding" },
];

const VC_LABELS: Record<VcVariant, string> = {
  based: "VC firms based there",
  ai_seed: "VC firms investing in AI, pre-seed or seed there",
  association: "VC association members and ecosystem portal listings",
};

function startupTask(code: CountryCode, name: string, category: Category, period: Period): Task {
  return {
    key: `startups:${code}:${category}:${period.month}`,
    kind: "startups",
    country: code,
    countryName: name,
    category,
    period,
    label: `${name}: ${categoryLabel(category)} startups, ${period.month}`,
  };
}

/**
 * Every task, in run order: country by country (PK, AE, QA, SA, US, GB, CA, AU); in each,
 * VC firms (3 searches), angels, accelerators, directories, grants, then startups. Global last.
 */
export function buildTasks(today: Date): Task[] {
  const { months } = lookbackPeriod(today);
  const tasks: Task[] = [];
  for (const { code, name } of COUNTRIES) {
    for (const variant of VC_VARIANTS) {
      tasks.push({
        key: `vc_firms:${code}:${variant}`, kind: "vc_firms", country: code, countryName: name, variant,
        label: `${name}: ${VC_LABELS[variant]}`,
      });
    }
    for (const { kind, label } of COUNTRY_KINDS) {
      tasks.push({ key: `${kind}:${code}`, kind, country: code, countryName: name, label: `${name}: ${label}` });
    }
    for (const period of months) {
      for (const category of STARTUP_CATEGORIES) tasks.push(startupTask(code, name, category, period));
    }
  }
  tasks.push(
    { key: "grants:global", kind: "grants", country: null, countryName: null, label: "Global: zero-equity funding" },
    { key: "credits:global", kind: "credits", country: null, countryName: null, label: "Global: startup credits" },
  );
  return tasks;
}

export interface TaskFilter {
  /** Task kinds to keep; null keeps all. */
  only: TaskKind[] | null;
  /** Country codes to keep; null keeps all. With a country list, global tasks are left out. */
  countries: CountryCode[] | null;
}

export function filterTasks(tasks: readonly Task[], filter: TaskFilter): Task[] {
  return tasks.filter(
    (t) =>
      (!filter.only || filter.only.includes(t.kind)) &&
      (!filter.countries || (t.country !== null && filter.countries.includes(t.country))),
  );
}

/** Parses "--only vc_firms,angels". Throws with the allowed values on a bad name. */
export function parseOnly(value: string): TaskKind[] {
  const kinds = value.split(",").map((v) => v.trim().toLowerCase()).filter(Boolean);
  const bad = kinds.filter((k) => !(TASK_KINDS as readonly string[]).includes(k));
  if (kinds.length === 0 || bad.length > 0) {
    throw new Error(`--only: unknown task kind "${bad.join(", ") || value}". Use: ${TASK_KINDS.join(", ")}`);
  }
  return [...new Set(kinds)] as TaskKind[];
}

/** Parses "--countries PK,AE". Throws with the allowed codes on a bad code. */
export function parseCountries(value: string): CountryCode[] {
  const codes = value.split(",").map((v) => v.trim().toUpperCase()).filter(Boolean);
  const allowed = COUNTRIES.map((c) => c.code) as readonly string[];
  const bad = codes.filter((c) => !allowed.includes(c));
  if (codes.length === 0 || bad.length > 0) {
    throw new Error(`--countries: unknown country code "${bad.join(", ") || value}". Use: ${allowed.join(", ")}`);
  }
  return [...new Set(codes)] as CountryCode[];
}

/** Tasks for --test: UAE Voice AI and AI startups (latest month), Pakistan VC firms (based there), startup credits. */
export function buildTestTasks(today: Date): Task[] {
  const latest = lookbackPeriod(today).months[0];
  const wanted = new Set([
    `startups:AE:voice_ai:${latest.month}`,
    `startups:AE:ai:${latest.month}`,
    "vc_firms:PK:based",
    "credits:global",
  ]);
  return buildTasks(today).filter((t) => wanted.has(t.key));
}
