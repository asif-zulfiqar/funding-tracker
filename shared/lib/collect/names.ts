// Name keys for de-duplication (startups.normalized_name, investors.normalized_name,
// resources.normalized_name).

// Company-form words removed from the end of a name: "Acme Pvt. Ltd." -> "acme".
const LEGAL_SUFFIXES = new Set([
  "inc", "incorporated", "ltd", "limited", "llc", "plc", "pvt", "private", "corp",
  "corporation", "co", "company", "gmbh", "fz", "fzc", "fzco", "fze", "fzllc", "llp", "pty",
]);

/** Lower case, no accents, no punctuation, no trailing company-form words. */
export function normalizeName(name: string): string {
  const words = name
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .split(" ")
    .filter(Boolean);
  while (words.length > 1 && LEGAL_SUFFIXES.has(words[words.length - 1])) words.pop();
  return words.join(" ");
}
