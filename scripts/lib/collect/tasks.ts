// The list of collection tasks, built from the countries in shared/constants.ts.

import {
  CATEGORIES,
  COUNTRIES,
  LOOKBACK_MONTHS,
  type Category,
  type CountryCode,
  type ResourceType,
} from "../../../shared/constants.ts";

export type TaskKind =
  | "startups"
  | "vc_firms"
  | "angels"
  | "directories"
  | "accelerators"
  | "grants"
  | "credits";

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

const COUNTRY_KINDS: { kind: TaskKind; label: string }[] = [
  { kind: "vc_firms", label: "VC firms" },
  { kind: "angels", label: "angel investors" },
  { kind: "directories", label: "investor directories" },
  { kind: "accelerators", label: "accelerators and incubators" },
  { kind: "grants", label: "grants and zero-equity funding" },
];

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

/** Every task, in run order: country by country, then global ones. */
export function buildTasks(today: Date): Task[] {
  const { months } = lookbackPeriod(today);
  const tasks: Task[] = [];
  for (const { code, name } of COUNTRIES) {
    for (const period of months) {
      for (const category of STARTUP_CATEGORIES) tasks.push(startupTask(code, name, category, period));
    }
    for (const { kind, label } of COUNTRY_KINDS) {
      tasks.push({ key: `${kind}:${code}`, kind, country: code, countryName: name, label: `${name}: ${label}` });
    }
  }
  tasks.push(
    { key: "grants:global", kind: "grants", country: null, countryName: null, label: "Global: zero-equity funding" },
    { key: "credits:global", kind: "credits", country: null, countryName: null, label: "Global: startup credits" },
  );
  return tasks;
}

/** Tasks for --test: UAE Voice AI and AI startups (latest month), Pakistan VC firms, startup credits. */
export function buildTestTasks(today: Date): Task[] {
  const latest = lookbackPeriod(today).months[0];
  const wanted = new Set([
    `startups:AE:voice_ai:${latest.month}`,
    `startups:AE:ai:${latest.month}`,
    "vc_firms:PK",
    "credits:global",
  ]);
  return buildTasks(today).filter((t) => wanted.has(t.key));
}
