// npm run probe:gal
// Tests the GDELT Article List (GAL) bulk files (https://www.gdeltproject.org/) for two
// full UTC days. For each minute it downloads
//   https://data.gdeltproject.org/gdeltv3/gal/YYYYMMDDHHMM00.gal.json.gz
// one at a time, filters the articles in memory, and saves only the matches to
// data/gal-probe/<day>/. A 404 means that minute has no file, which is normal.
// It does not write to the database and does not open any article page.
//
// Progress is saved after every file, so running it again resumes where it stopped.
// Delete data/gal-probe/ to start over.

import { appendFile, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import {
  articleText,
  dedupeByUrl,
  groupNearDuplicates,
  matchesFilter,
  mentionsFunding,
  mentionsSeed,
  type GalArticle,
} from "./lib/gal-filter.ts";

const BASE_URL = "https://data.gdeltproject.org/gdeltv3/gal/";
const USER_AGENT = "funding-tracker-probe/0.1";
const DAYS = ["2026-07-01", "2026-12-07"] as const;
const MINUTES_PER_DAY = 24 * 60;

const PAUSE_MS = 300; // between any two requests
const RETRY_PAUSE_MS = 5_000; // after a failed connection, before retrying the same file
const MAX_FAILURES_IN_A_ROW = 5;
const TIMEOUT_MS = 60_000;
const SAMPLE_SIZE = 30;
const DAYS_IN_6_MONTHS = 183;

const OUT_ROOT = path.join("data", "gal-probe");

// Startups announced around 7 December, to see how much the source and filter miss.
const STARTUP_CHECK_DAY = "2026-12-07";
const STARTUPS = [
  { name: "Tuner", re: /\bTuner\b/ },
  { name: "Color", re: /\bColor\b/ },
  { name: "Indices", re: /\bIndices\b/ },
  { name: "Hesper AI", re: /\bHesper\b/i },
  { name: "Onefind", re: /\bOne\s?find\b/i },
] as const;

interface SavedArticle {
  file: string;
  date: string | null;
  url: string;
  domain: string | null;
  title: string | null;
  desc: string | null;
  lang: string | null;
}

interface StartupHit {
  startup: string;
  passedFilter: boolean;
  file: string;
  url: string;
  domain: string | null;
  title: string | null;
}

interface Progress {
  day: string;
  nextMinute: number;
  completed: boolean;
  filesFound: number;
  filesMissing: number;
  corruptFiles: number;
  badLines: number;
  bytes: number;
  totalArticles: number;
  englishArticles: number;
  matchesSaved: number;
  elapsedMs: number;
  // Only articles that name a checked startup together with a seed or funding word.
  startupHits: StartupHit[];
}

class StopError extends Error {}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
const mb = (bytes: number) => (bytes / 1024 / 1024).toFixed(1);
const minutes = (ms: number) => (ms / 60_000).toFixed(1);

function dayDir(day: string) {
  return path.join(OUT_ROOT, day);
}

function fileStamp(day: string, minute: number): string {
  const hh = String(Math.floor(minute / 60)).padStart(2, "0");
  const mm = String(minute % 60).padStart(2, "0");
  return `${day.replaceAll("-", "")}${hh}${mm}00`;
}

async function loadProgress(day: string): Promise<Progress> {
  try {
    return JSON.parse(await readFile(path.join(dayDir(day), "progress.json"), "utf8")) as Progress;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return {
      day, nextMinute: 0, completed: false, filesFound: 0, filesMissing: 0, corruptFiles: 0,
      badLines: 0, bytes: 0, totalArticles: 0, englishArticles: 0, matchesSaved: 0, elapsedMs: 0,
      startupHits: [],
    };
  }
}

async function saveProgress(progress: Progress): Promise<void> {
  const file = path.join(dayDir(progress.day), "progress.json");
  await writeFile(`${file}.tmp`, JSON.stringify(progress, null, 2));
  await rename(`${file}.tmp`, file);
}

let lastRequestAt = 0;
let failuresInARow = 0;

/** Returns the gzipped bytes, or null for 404. Throws StopError when the run must stop. */
async function download(url: string): Promise<Buffer | null> {
  for (;;) {
    const wait = lastRequestAt + PAUSE_MS - Date.now();
    if (wait > 0) await sleep(wait);
    lastRequestAt = Date.now();

    let failure: string;
    try {
      const response = await fetch(url, {
        headers: { "user-agent": USER_AGENT },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (response.status === 200) {
        const body = Buffer.from(await response.arrayBuffer());
        failuresInARow = 0;
        return body;
      }
      const text = (await response.text()).trim().slice(0, 500);
      if (response.status === 404) {
        failuresInARow = 0;
        return null;
      }
      if (response.status === 403 || response.status === 429) {
        throw new StopError(`HTTP ${response.status} for ${url}${text ? `: ${text}` : ""}`);
      }
      if (response.status < 500) {
        throw new StopError(`unexpected HTTP ${response.status} for ${url}${text ? `: ${text}` : ""}`);
      }
      failure = `HTTP ${response.status}`;
    } catch (error) {
      if (error instanceof StopError) throw error;
      const err = error as Error & { cause?: { code?: string; message?: string } };
      failure = [err.name, err.message, err.cause?.code ?? err.cause?.message].filter(Boolean).join(": ");
    }

    failuresInARow++;
    console.log(`  connection failure ${failuresInARow}/${MAX_FAILURES_IN_A_ROW} (${failure}) for ${url}`);
    if (failuresInARow >= MAX_FAILURES_IN_A_ROW) {
      throw new StopError(`${MAX_FAILURES_IN_A_ROW} connection failures in a row; last: ${failure}`);
    }
    await sleep(RETRY_PAUSE_MS);
  }
}

async function runDay(day: string): Promise<Progress> {
  await mkdir(dayDir(day), { recursive: true });
  const progress = await loadProgress(day);
  const matchesFile = path.join(dayDir(day), "matches.jsonl");

  if (progress.completed) {
    console.log(`${day}: already complete, using saved results.`);
    return progress;
  }
  console.log(
    progress.nextMinute > 0
      ? `${day}: resuming at ${fileStamp(day, progress.nextMinute)} (minute ${progress.nextMinute} of ${MINUTES_PER_DAY}).`
      : `${day}: starting.`,
  );

  let tick = Date.now();
  for (let minute = progress.nextMinute; minute < MINUTES_PER_DAY; minute++) {
    const stamp = fileStamp(day, minute);
    const gz = await download(`${BASE_URL}${stamp}.gal.json.gz`);
    const matches: SavedArticle[] = [];

    if (gz === null) {
      progress.filesMissing++;
    } else {
      progress.filesFound++;
      progress.bytes += gz.length;
      let lines: string[] = [];
      try {
        lines = gunzipSync(gz).toString("utf8").split("\n");
      } catch {
        progress.corruptFiles++;
        console.log(`  ${stamp}: could not unzip, skipped`);
      }
      for (const line of lines) {
        if (!line.trim()) continue;
        let article: GalArticle;
        try {
          article = JSON.parse(line) as GalArticle;
        } catch {
          progress.badLines++;
          continue;
        }
        progress.totalArticles++;
        if (article.lang === "en") progress.englishArticles++;
        const url = str(article.url);
        if (!url) continue;

        const passed = matchesFilter(article);
        if (passed) {
          matches.push({
            file: stamp, date: str(article.date), url, domain: str(article.domain),
            title: str(article.title), desc: str(article.desc), lang: str(article.lang),
          });
        }

        if (day === STARTUP_CHECK_DAY) {
          const text = articleText(article);
          if (mentionsSeed(text) || mentionsFunding(text)) {
            for (const startup of STARTUPS) {
              if (startup.re.test(text)) {
                progress.startupHits.push({
                  startup: startup.name, passedFilter: passed, file: stamp, url,
                  domain: str(article.domain), title: str(article.title),
                });
              }
            }
          }
        }
      }
    }

    // Save matches first, then progress. A crash in between can only repeat
    // matches on resume, and the summary removes duplicate URLs.
    if (matches.length > 0) {
      await appendFile(matchesFile, matches.map((m) => JSON.stringify(m)).join("\n") + "\n");
    }
    progress.matchesSaved += matches.length;
    progress.nextMinute = minute + 1;
    const now = Date.now();
    progress.elapsedMs += now - tick;
    tick = now;
    await saveProgress(progress);

    if ((minute + 1) % 60 === 0) {
      console.log(
        `  ${day} ${String((minute + 1) / 60).padStart(2, "0")}:00 done: ${progress.filesFound} files, ` +
          `${mb(progress.bytes)} MB, ${progress.matchesSaved} matches, ${minutes(progress.elapsedMs)} min`,
      );
    }
  }

  progress.completed = true;
  await saveProgress(progress);
  return progress;
}

async function readMatches(day: string): Promise<SavedArticle[]> {
  try {
    const text = await readFile(path.join(dayDir(day), "matches.jsonl"), "utf8");
    return text.split("\n").filter(Boolean).map((line) => JSON.parse(line) as SavedArticle);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

async function printDaySummary(progress: Progress): Promise<void> {
  const all = await readMatches(progress.day);
  const byUrl = dedupeByUrl(all, (m) => m.url);
  const groups = groupNearDuplicates(byUrl, (m) => m.title ?? "");

  console.log(`\n=== ${progress.day} ===`);
  console.log(`Files found:      ${progress.filesFound}`);
  console.log(`Files missing:    ${progress.filesMissing} (404)`);
  if (progress.corruptFiles) console.log(`Corrupt files:    ${progress.corruptFiles}`);
  if (progress.badLines) console.log(`Unreadable lines: ${progress.badLines}`);
  console.log(`Downloaded:       ${mb(progress.bytes)} MB`);
  console.log(`Time taken:       ${minutes(progress.elapsedMs)} minutes`);
  console.log(`Total articles:   ${progress.totalArticles} (English: ${progress.englishArticles})`);
  console.log(`Matches:          ${all.length} before removing duplicates`);
  console.log(`                  ${byUrl.length} after removing duplicate URLs`);
  console.log(`                  ${groups.length} after grouping nearly identical titles`);

  const sample = groups.slice(0, SAMPLE_SIZE);
  if (sample.length > 0) {
    console.log(`Sample titles (${sample.length} of ${groups.length} groups; [n] = articles in group):`);
    for (const group of sample) {
      const first = group[0];
      const count = group.length > 1 ? ` [${group.length}]` : "";
      console.log(`  [${first.domain ?? "?"}] ${first.title ?? "(no title)"}${count}`);
    }
  }

  if (progress.day === STARTUP_CHECK_DAY) {
    console.log(`\nStartup check (${STARTUP_CHECK_DAY}, name + seed/funding word in title or desc):`);
    for (const { name } of STARTUPS) {
      const hits = dedupeByUrl(
        progress.startupHits.filter((h) => h.startup === name),
        (h) => h.url,
      );
      const passed = hits.filter((h) => h.passedFilter);
      console.log(
        `  ${name}: ${hits.length === 0 ? "not found in GAL" : `${hits.length} article(s) in GAL, ${passed.length} passed the filter`}`,
      );
      for (const hit of hits.slice(0, 5)) {
        console.log(`    ${hit.passedFilter ? "MATCH" : "miss "} [${hit.domain ?? "?"}] ${hit.title ?? "(no title)"}`);
      }
    }
  }
}

function printEstimate(done: Progress[]): void {
  if (done.length === 0) return;
  const avg = (f: (p: Progress) => number) => done.reduce((sum, p) => sum + f(p), 0) / done.length;
  const files = avg((p) => p.filesFound);
  const bytes = avg((p) => p.bytes);
  const ms = avg((p) => p.elapsedMs);
  console.log(`\n=== Estimate for 6 months (${DAYS_IN_6_MONTHS} days, from ${done.length} measured day(s)) ===`);
  console.log(`Files:     ~${Math.round(files * DAYS_IN_6_MONTHS).toLocaleString("en-US")}`);
  console.log(`Download:  ~${((bytes * DAYS_IN_6_MONTHS) / 1024 ** 3).toFixed(1)} GB`);
  console.log(`Time:      ~${((ms * DAYS_IN_6_MONTHS) / 3_600_000).toFixed(1)} hours at this pace, one file at a time`);
}

console.log("GDELT Article List probe. Data: The GDELT Project, https://www.gdeltproject.org/\n");

const finished: Progress[] = [];
let stopped: string | null = null;
for (const day of DAYS) {
  try {
    finished.push(await runDay(day));
  } catch (error) {
    if (!(error instanceof StopError)) throw error;
    stopped = `${day}: ${error.message}`;
    break;
  }
}

for (const progress of finished) await printDaySummary(progress);
printEstimate(finished);

if (stopped) {
  console.log(`\nSTOPPED: ${stopped}`);
  console.log("Progress is saved. Run npm run probe:gal again to resume.");
  process.exit(1);
}
console.log(`\nMatches saved in ${OUT_ROOT}/<day>/matches.jsonl`);
