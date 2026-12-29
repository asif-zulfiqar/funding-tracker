// One row of a master list as text, its safe links, and the CSV made from the rows. Pure.

import { toCsv } from "../../../shared/lib/csv.ts";
import { LISTS, type Column, type ListKey } from "./lists.ts";

export type MasterRow = { id: number; name: string } & Record<string, string | number | null>;

/** The value as text, or null when it is empty. */
export function cellText(row: MasterRow, column: Column): string | null {
  const value = row[column.key];
  if (value === null || value === undefined || value === "") return null;
  if (column.key === "imported_at") return String(value).slice(0, 10);
  if (column.kind === "usd" && Number.isFinite(Number(value))) return `$${Number(value).toLocaleString("en-US")}`;
  if (column.kind === "number" && Number.isFinite(Number(value))) return Number(value).toLocaleString("en-US");
  return String(value);
}

/** Only http and https addresses may be opened. Anything else is shown as text. */
export function webUrl(text: string): string | null {
  if (!/^https?:\/\/[^\s"'<>\\]+$/i.test(text)) return null;
  try {
    const url = new URL(text);
    return (url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

/** An address on its own, never one with extra mail fields ("?bcc="). */
export function mailUrl(text: string): string | null {
  return /^[a-z0-9._+-]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(text) ? `mailto:${text}` : null;
}

/** A plain domain name such as "0x.org" as an https address, or null. */
export function domainUrl(text: string): string | null {
  return text.length <= 253 && /^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/i.test(text) ? webUrl(`https://${text}`) : null;
}

export interface Part {
  text: string;
  href: string | null;
}

/** A link or email cell can hold several values, separated by ";". bare: plain domain names are links too. */
export function linkParts(value: string, kind: "url" | "email", bare = false): Part[] {
  const split = kind === "email" ? /[;,\s]+/ : /\s*;\s+|\s+;\s*|\s+/;
  return value.split(split).filter(Boolean).map((text) => ({ text, href: kind === "email" ? mailUrl(text) : (webUrl(text) ?? (bare ? domainUrl(text) : null)) }));
}

/**
 * CSV text of some rows, with the header (and byte-order mark) only for the first part. toCsv
 * puts an apostrophe before = + - @, so a spreadsheet does not run a cell as a formula.
 */
export function masterCsv(list: ListKey, rows: readonly MasterRow[], first: boolean): string {
  const { columns } = LISTS[list];
  const lines = rows.map((r) => columns.map((col) => {
    const value = r[col.key];
    return value === null || value === undefined ? "" : col.key === "imported_at" ? String(value).slice(0, 10) : String(value);
  }));
  if (first) return toCsv([columns.map((col) => col.label), ...lines]);
  return lines.length > 0 ? toCsv(lines).slice(1) : "";
}
