import assert from "node:assert/strict";
import { test } from "node:test";
import { csvField, parseCsv, toCsv } from "./csv.ts";

test("parseCsv reads plain and quoted fields, CRLF and LF, and ignores a BOM and blank lines", () => {
  const text = '\uFEFFname,country,source_url\r\nSarmayacar,PK,https://a.example/x\n\n"Fund, One (Ltd.)",AE,"say ""hi"""\n';
  assert.deepEqual(parseCsv(text), [
    ["name", "country", "source_url"],
    ["Sarmayacar", "PK", "https://a.example/x"],
    ["Fund, One (Ltd.)", "AE", 'say "hi"'],
  ]);
});

test("parseCsv keeps a last line without a newline and a quoted line break", () => {
  assert.deepEqual(parseCsv('a,b\n"x\ny",z'), [["a", "b"], ["x\ny", "z"]]);
  assert.deepEqual(parseCsv("a,,c"), [["a", "", "c"]]);
});

test("toCsv quotes when needed, neutralizes formulas and round-trips", () => {
  assert.equal(csvField("plain"), "plain");
  assert.equal(csvField("a, b"), '"a, b"');
  assert.equal(csvField('say "x"'), '"say ""x"""');
  assert.equal(csvField("=HYPERLINK(1)"), "'=HYPERLINK(1)");
  assert.equal(csvField("-12.5"), "-12.5");
  assert.equal(csvField(null), "");
  const rows = [["name", "focus"], ["Acme, Inc", "ai; voice ai"]];
  const text = toCsv(rows);
  assert.ok(text.startsWith("\uFEFF"));
  assert.deepEqual(parseCsv(text), rows);
});
