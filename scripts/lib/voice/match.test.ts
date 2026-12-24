// Voice AI matching in page text and links. Made-up names and domains only.

import assert from "node:assert/strict";
import { test } from "node:test";
import { cleanDomain, findVoiceMatches, planStartups, snippetAround, type ScannedPage, type VoiceStartup } from "./match.ts";

const page = (text: string, links: { url: string; text?: string }[] = [], url = "https://fund.example/"): ScannedPage => ({
  url,
  text,
  links: links.map((l) => ({ url: l.url, text: l.text ?? "" })),
});

const LIST: VoiceStartup[] = [
  { name: "Color", domain: "color.example", match: "link" },
  { name: "Arc", domain: null, match: "link" }, // would be skipped by planStartups; never matches text
  { name: "Speakwell", domain: "speakwell.example", match: "name" },
  { name: "Echo Labs", domain: null, match: "name" },
];

const startupsFound = (pages: ScannedPage[], list = LIST) =>
  findVoiceMatches(pages, list).filter((m) => m.startup).map((m) => m.startup);
const phrasesFound = (text: string) => findVoiceMatches([page(text)], []).map((m) => m.phrase);

test("planStartups: link rows need a domain, bad rows are reported, domains are cleaned", () => {
  const list = planStartups([
    ["name", "domain", "match"],
    ["Color", "", "link"],
    ["Arc", "", "link"],
    ["Speakwell", "https://www.SpeakWell.example/about", "name"],
    ["Echo Labs", "", "name"],
    ["Odd", "", "maybe"],
    ["Broken", "not a domain", "name"],
  ]);
  assert.deepEqual(list.startups.map((s) => [s.name, s.domain, s.match]), [
    ["Speakwell", "speakwell.example", "name"],
    ["Echo Labs", null, "name"],
    ["Broken", null, "name"],
  ]);
  assert.deepEqual(list.skipped.map((s) => s.line), [2, 3, 6, 7]);
  assert.match(list.skipped[0].reason, /match=link without a domain/);
  assert.throws(() => planStartups([["name", "match"]]), /missing column\(s\): domain/);
  assert.equal(cleanDomain("WWW.Deep.Example."), "deep.example");
  assert.equal(cleanDomain("someone@deep.example"), null);
});

test("common-word names (Color, Arc) never match plain text, only a link to their domain", () => {
  const text = "We love Color and Arc. Our portfolio spans Color theory and the Arc of history.";
  assert.deepEqual(startupsFound([page(text)]), []);
  assert.deepEqual(startupsFound([page(text, [{ url: "https://color.example/", text: "Color" }])]), ["Color"]);
  // A subdomain counts, a look-alike host does not.
  assert.deepEqual(startupsFound([page("x", [{ url: "https://app.color.example/signup" }])]), ["Color"]);
  assert.deepEqual(startupsFound([page("x", [{ url: "https://notcolor.example/" }, { url: "https://color.example.evil.test/" }])]), []);
});

test("match=name: whole name, case-sensitive, or a link to its domain", () => {
  assert.deepEqual(startupsFound([page("We backed Speakwell's seed round.")]), ["Speakwell"]);
  assert.deepEqual(startupsFound([page("we backed speakwell and SPEAKWELL")]), []);
  assert.deepEqual(startupsFound([page("Speakwellness is not it, nor is MySpeakwell.")]), []);
  assert.deepEqual(startupsFound([page("Portfolio:\nEcho\nLabs")]), ["Echo Labs"]);
  assert.deepEqual(startupsFound([page("logo only", [{ url: "https://www.speakwell.example/" }])]), ["Speakwell"]);
});

test('phrases are case-insensitive whole words: "invoice ai" is not "voice ai"', () => {
  assert.deepEqual(phrasesFound("Invoice AI for small firms. We fund invoice ai tools."), []);
  assert.deepEqual(phrasesFound("Choice agents and voiceover work"), []);
  assert.deepEqual(phrasesFound("We back Voice AI founders."), ["voice ai"]);
  assert.deepEqual(phrasesFound("Building voice agents for clinics"), ["voice agent(s)"]);
  assert.deepEqual(phrasesFound("Our thesis: AI voice, speech recognition and text to speech."), [
    "ai voice", "speech recognition", "text-to-speech",
  ]);
  assert.deepEqual(phrasesFound("Conversational Voice; Speech AI; voice technology"), [
    "conversational voice", "speech ai", "voice technology",
  ]);
  assert.deepEqual(phrasesFound("Kai voice is a name; Thai voices are not a phrase"), []);
});

test("each startup and phrase is reported once, on the first page that shows it, with a short snippet", () => {
  const long = `${"Lorem ipsum dolor sit amet ".repeat(20)}we invest in voice AI startups ${"consectetur adipiscing ".repeat(20)}`;
  const found = findVoiceMatches(
    [page(long), page("Voice AI again, and Speakwell", [], "https://fund.example/portfolio")],
    LIST,
  );
  assert.deepEqual(found.map((m) => [m.startup ?? m.phrase, m.page_url]), [
    ["Speakwell", "https://fund.example/portfolio"],
    ["voice ai", "https://fund.example/"],
  ]);
  const snippet = found[1].snippet;
  assert.ok(snippet.length <= 200, `snippet is ${snippet.length} characters`);
  assert.match(snippet, /voice AI startups/);
  assert.ok(!snippet.startsWith(" ") && !snippet.endsWith(" "));
  assert.equal(snippetAround("short text with voice ai", 16, 8), "short text with voice ai");
});
