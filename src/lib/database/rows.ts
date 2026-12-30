// One row of a list as text, its safe links, and the CSV made from the rows. Pure.

import { toCsv } from "../../../shared/lib/csv.ts";
import { LISTS, type ListKey } from "./lists.ts";

export type Row = { record_id: number; name: string } & Record<string, string | number | boolean | null>;

/** Longest text of one cell in the table. The side panel and the CSV have the full text. */
export const MAX_CELL = 300;

/** The value as text, or null when it is empty. */
export function cellText(row: Row, key: string): string | null {
  const value = row[key];
  if (value === null || value === undefined || value === "") return null;
  return typeof value === "boolean" ? (value ? "Yes" : "No") : String(value);
}

/** The row for the table: a cell can hold up to 32,000 characters. */
export function shortRow(row: Row): Row {
  const short = Object.entries(row).map(([key, value]) => [key, typeof value === "string" && value.length > MAX_CELL ? `${value.slice(0, MAX_CELL).trimEnd()}…` : value]);
  return Object.fromEntries(short) as Row;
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

export interface Part {
  text: string;
  href: string | null;
}

// A web address ends at a space or before ",http"; or an email address.
const LINK = /https?:\/\/(?:(?!,https?:\/\/)[^\s"'<>\\])+|[a-z0-9._+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+/gi;

/** The text in pieces, with every web and email address in it as a link: "Ann: ann@a.example, https://b.example". */
export function linkParts(value: string): Part[] {
  const out: Part[] = [];
  let from = 0;
  const plain = (to: number) => to > from && out.push({ text: value.slice(from, to), href: null });
  for (const match of value.matchAll(LINK)) {
    // The comma or full stop after an address is not part of it, nor is a bracket it did not open.
    let text = match[0].replace(/[.,;:!?]+$/, "");
    if (text.endsWith(")") && !text.includes("(")) text = text.replace(/[).,;:!?]+$/, "");
    const href = /^https?:/i.test(text) ? webUrl(text) : mailUrl(text);
    if (!href) continue;
    plain(match.index);
    out.push({ text, href });
    from = match.index + text.length;
  }
  plain(value.length);
  return out;
}

/** Only the web links of a cell, each once: a website cell can hold several, separated by commas. */
export function webLinks(value: string | null): string[] {
  return [...new Set(linkParts(value ?? "").flatMap((p) => (p.href && !p.href.startsWith("mailto:") ? [p.href] : [])))];
}

/**
 * CSV text of some rows, with the header (and byte-order mark) only for the first part. toCsv
 * puts an apostrophe before = + - @, so a spreadsheet does not run a cell as a formula.
 */
export function rowsCsv(list: ListKey, rows: readonly Row[], first: boolean): string {
  const columns = [...LISTS[list].columns, ...LISTS[list].findings];
  const lines = rows.map((r) => columns.map((c) => cellText(r, c.key)));
  if (first) return toCsv([columns.map((c) => c.label), ...lines]);
  return lines.length > 0 ? toCsv(lines).slice(1) : "";
}

/** The first email address in a cell. */
export function firstEmail(value: string | null): string | null {
  return linkParts(value ?? "").find((p) => p.href?.startsWith("mailto:"))?.text ?? null;
}

/** "https://www.acme.example/x" -> "acme.example" */
export const hostOf = (url: string): string => new URL(url).hostname.replace(/^www\./, "");

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** A date of our own checks: "2026-12-30" -> "30 Dec 2026". Anything else stays as it is. */
export function checkedOn(value: string): string {
  const [, year, month, day] = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value) ?? [];
  return MONTHS[Number(month) - 1] ? `${Number(day)} ${MONTHS[Number(month) - 1]} ${year}` : value;
}
