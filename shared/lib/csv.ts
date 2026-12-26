// Minimal CSV reading and writing (RFC 4180: commas, double quotes, CRLF or LF).

/** Parses CSV text into rows of fields, without empty rows. A leading byte-order mark is ignored. */
export function parseCsv(text: string): string[][] {
  return parseCsvRows(text).filter((r) => r.some((f) => f.trim() !== ""));
}

/** Like parseCsv, but keeps rows of empty fields (",,,") so they can be counted. Blank lines are left out. */
export function parseCsvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const s = text.replace(/^\uFEFF/, "");

  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quoted) {
      if (ch === '"') {
        if (s[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += ch;
      continue;
    }
    if (ch === '"' && field === "") quoted = true;
    else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && s[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += ch;
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.length > 1 || r[0].trim() !== "");
}

/**
 * Formats one field. Quotes it when needed; a field starting with = + - @ gets a leading
 * apostrophe so spreadsheet apps do not run it as a formula.
 */
export function csvField(value: string | null | undefined): string {
  let v = value ?? "";
  if (/^[=+\-@\t\r]/.test(v) && !/^-?\d+(\.\d+)?$/.test(v)) v = `'${v}`;
  return /[",\r\n]|^\s|\s$/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

/** CSV text with CRLF line ends and a byte-order mark, so Excel reads UTF-8 names correctly. */
export function toCsv(rows: readonly (readonly (string | null | undefined)[])[]): string {
  return `\uFEFF${rows.map((r) => r.map(csvField).join(",")).join("\r\n")}\r\n`;
}
