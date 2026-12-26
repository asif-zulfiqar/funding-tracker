// Cleaning rows from investor lists before anything is kept: emails and phone numbers are
// removed everywhere (also from the original row in directory_data), LinkedIn URLs are
// tidied, and rows are compared independent of key order (jsonb does not keep it).

const REMOVED_EMAIL = "[email removed]";
const REMOVED_PHONE = "[phone removed]";

const EMAIL = /[^\s@,;:()<>"'/[\]\\?&=]+(?:@|%40)[a-z0-9-]+(?:\.[a-z0-9-]+)+/giu;
// "jane (at) fund (dot) com"
const HIDDEN_EMAIL = /[\w.+-]+\s*[[(]\s*at\s*[\])]\s*[\w-]+(?:(?:\s*[[(]\s*dot\s*[\])]\s*|\.)[\w-]+)+/gi;
const PHONES = [
  /(?<![\w$€£.])\+\s?\(?\d(?:[\s().-]{0,3}\d){7,14}(?!\d)/g, // +44 20 7946 0958
  /(?<![\w$€£.,-])\(?\d{3}\)?[-. ]\s?\d{3}[-.]\d{4}(?![\d,])/g, // (415) 555-0100
  /(?<![\w$€£.,-]|\d[ -])0\d{2,4}[ -]\d{3,4}[ -]?\d{3,4}(?![\d,])/g, // 0300-1234567
  /\b(?:tel|phone|mobile|cell|call|text|whatsapp)\b[^\d\n+$€£]{0,12}\(?\d(?:[\s().-]{0,2}\d){6,14}(?!\d)/gi,
];
const BARE_PHONE = /(?<![\w$€£.,-])\d{10,13}(?![\w,.]\d|\w)/g;
const URL_PART = /((?:https?:\/\/|www\.)\S+)/gi;

const headerWords = (h: string) => h.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ").trim().toLowerCase();

/** True for a column that holds emails or phone numbers. "Company Name for Emails" is a company name. */
export function isContactHeader(header: string): boolean {
  const h = headerWords(header);
  if (/\bcompany name\b/.test(h)) return false;
  return /\b(e ?mails?|(tele)?phones?|mobiles?|tel|fax|whats ?app|cell)\b/.test(h);
}

/** Columns with amounts: a bare long number there is money, not a phone number. */
const isAmountHeader = (header: string) => /size|check|cheque|amount|fund|aum|invest|ticket/i.test(header);

/** The text without emails and phone numbers, and whether anything was removed. Web addresses keep their digits. */
export function scrub(text: string, header = ""): { text: string; removed: boolean } {
  let out = text.replace(HIDDEN_EMAIL, REMOVED_EMAIL).replace(EMAIL, REMOVED_EMAIL);
  out = out
    .split(URL_PART)
    .map((part, i) => {
      if (i % 2 === 1) return part;
      let p = part;
      for (const re of PHONES) p = p.replace(re, REMOVED_PHONE);
      return isAmountHeader(header) ? p : p.replace(BARE_PHONE, REMOVED_PHONE);
    })
    .join("");
  return { text: out, removed: out !== text };
}

/** A value to save in a column: scrubbed, one space between words, null when nothing is said. */
export function known(raw: string, max = 2000): string | null {
  const v = raw.replace(/\s+/g, " ").trim();
  const said = v.replaceAll(REMOVED_EMAIL, "").replaceAll(REMOVED_PHONE, "").trim();
  if (!/[\p{L}\p{N}]/u.test(said) || /^(n\/?a|none|null|unknown|tbd|not sure)\.?$/i.test(said)) return null;
  return v.slice(0, max);
}

/** A LinkedIn address as https without tracking parts, or null when it is not one. */
export function linkedinUrl(raw: string): string | null {
  const v = raw.trim();
  if (!v || /\s/.test(v)) return null;
  try {
    const u = new URL(/^https?:\/\//i.test(v) ? v : `https://${v}`);
    const host = u.hostname.toLowerCase();
    if (host !== "linkedin.com" && !host.endsWith(".linkedin.com")) return null;
    const path = u.pathname.replace(/\/+$/, "");
    return path ? `https://${host === "linkedin.com" ? "www.linkedin.com" : host}${path}` : null;
  } catch {
    return null;
  }
}

/** Same key = same profile. Null for anything but a person's profile (/in/ or /pub/). */
export function linkedinPersonKey(url: string | null): string | null {
  const clean = url ? linkedinUrl(url) : null;
  if (!clean) return null;
  let path = new URL(clean).pathname;
  try {
    path = decodeURIComponent(path);
  } catch {
    // keep it as it is
  }
  return /^\/(in|pub)\/[^/]/i.test(path) ? path.toLowerCase() : null;
}

/** JSON with sorted keys, so a row read back from the database equals the row that was saved. */
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (typeof value === "object" && value !== null) {
    const o = value as Record<string, unknown>;
    return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}
