// What Muse sends, made safe and tidy before anything is saved, and the
// Pacific time words the connector and the Muse page share. Pure: no Next,
// no Supabase, so the tests and client components can use it.
//
// A refusal is a plain sentence that says what to do; the tool answers it as
// { saved: false, problem }. Nothing Muse sends is ever silently dropped.

export type Parsed<T> = { ok: true; value: T } | { ok: false; problem: string };

const ok = <T>(value: T): Parsed<T> => ({ ok: true, value });
const no = (problem: string): Parsed<never> => ({ ok: false, problem });

// Control and format characters (bidi controls, zero-width characters, the
// tag characters used to hide instructions) and everything Unicode says shows
// as nothing. Built with RegExp so the compile target needn't know \p{}.
const INVISIBLE = new RegExp("[\\p{Cc}\\p{Cf}\\p{Default_Ignorable_Code_Point}\\u{e0000}-\\u{e0fff}]", "gu");
const BREAKS = /[\r\n\t\u2028\u2029\u0085\v\f]+/g;
// Unicode spaces (no-break, thin, ideographic...) count as a plain space.
const SPACES = /[\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]/g;

/** One line: NFC, no hidden characters, spaces collapsed, trimmed. */
export function cleanLine(s: string): string {
  return s
    .normalize("NFC")
    .replace(BREAKS, " ")
    .replace(SPACES, " ")
    .replace(INVISIBLE, "")
    .replace(/ {2,}/g, " ")
    .trim();
}

/** Notes: the same, but line breaks are kept (at most one blank line). */
export function cleanNotes(s: string): string {
  return s
    .normalize("NFC")
    .replace(/\r\n?|[\u2028\u2029\u0085]/g, "\n")
    .split("\n")
    .map((line) => cleanLine(line))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export const LIMITS = {
  name: 80,
  list_name: 120,
  street: 160,
  address: 160,
  city: 80,
  lot_size: 60,
  mls_number: 40,
  next_action: 200,
  notes: 2000,
} as const;

/** Optional single-line text: undefined stays undefined, empty becomes null. */
export function optLine(raw: string | undefined, max: number, label: string): Parsed<string | null | undefined> {
  if (raw === undefined) return ok(undefined);
  const v = cleanLine(raw);
  if (v.length > max) return no(`The ${label} is too long: it can be at most ${max} characters. Shorten it and try again.`);
  return ok(v === "" ? null : v);
}

export function optNotes(raw: string | undefined, label = "note"): Parsed<string | null | undefined> {
  if (raw === undefined) return ok(undefined);
  const v = cleanNotes(raw);
  if (v.length > LIMITS.notes) {
    return no(`The ${label} is too long: it can be at most ${LIMITS.notes} characters. Shorten it and try again.`);
  }
  return ok(v === "" ? null : v);
}

// ---------------- emails and phones ----------------

export const MAX_PER_CALL = 5;
export const MAX_PER_CLIENT = 10;

export function parseEmail(raw: string): Parsed<string> {
  const v = raw.trim().toLowerCase();
  const shown = cleanLine(raw).slice(0, 80);
  const bad = no(`"${shown}" isn't an email address the app can save. Check it with the user and send it again.`);
  if (v.length === 0 || v.length > 254) return bad;
  if (!/^[\x21-\x7e]+$/.test(v)) return bad;
  const parts = v.split("@");
  if (parts.length !== 2) return bad;
  const [local, domain] = parts;
  if (!local || !domain) return bad;
  if (!/^[^.].*\.[^.]+$/.test(domain) || domain.includes("..")) return bad;
  return ok(v);
}

/** US numbers as 916-555-0134; others (starting with +) as + and digits. */
export function parsePhone(raw: string): Parsed<string> {
  const v = cleanLine(raw);
  const bad = no(
    `"${v.slice(0, 40)}" isn't a phone number the app can save. Use 10 digits for a US number, or + and the country code for others.`,
  );
  if (!/^[0-9+().\-\s]+$/.test(v)) return bad;
  const digits = v.replace(/\D/g, "");
  const plus = v.startsWith("+");
  if (plus && v.slice(1).includes("+")) return bad;
  if (!plus && v.includes("+")) return bad;
  const us =
    !plus && digits.length === 10
      ? digits
      : digits.length === 11 && digits.startsWith("1")
        ? digits.slice(1)
        : null;
  if (us) return ok(`${us.slice(0, 3)}-${us.slice(3, 6)}-${us.slice(6)}`);
  if (plus && digits.length >= 8 && digits.length <= 15) return ok(`+${digits}`);
  return bad;
}

/** How two phone numbers are compared: their digits, a US leading 1 dropped. */
export function phoneKey(p: string): string {
  const d = p.replace(/\D/g, "");
  return d.length === 11 && d.startsWith("1") ? d.slice(1) : d;
}

export function emailKey(e: string): string {
  return e.trim().toLowerCase();
}

/** A list of emails, parsed, without repeats; at most 5 a call. */
export function parseEmails(raw: string[] | undefined, label = "emails"): Parsed<string[] | undefined> {
  if (raw === undefined) return ok(undefined);
  if (raw.length > MAX_PER_CALL) return no(`Send at most ${MAX_PER_CALL} ${label} at a time.`);
  const out: string[] = [];
  for (const r of raw) {
    const p = parseEmail(r);
    if (!p.ok) return p;
    if (!out.some((e) => emailKey(e) === emailKey(p.value))) out.push(p.value);
  }
  return ok(out);
}

export function parsePhones(raw: string[] | undefined, label = "phone numbers"): Parsed<string[] | undefined> {
  if (raw === undefined) return ok(undefined);
  if (raw.length > MAX_PER_CALL) return no(`Send at most ${MAX_PER_CALL} ${label} at a time.`);
  const out: string[] = [];
  for (const r of raw) {
    const p = parsePhone(r);
    if (!p.ok) return p;
    if (!out.some((e) => phoneKey(e) === phoneKey(p.value))) out.push(p.value);
  }
  return ok(out);
}

// ---------------- address parts ----------------

export function parseState(raw: string | undefined): Parsed<string | null | undefined> {
  if (raw === undefined) return ok(undefined);
  const v = cleanLine(raw).toUpperCase();
  if (v === "") return ok(null);
  if (!/^[A-Z]{2}$/.test(v)) return no(`The state should be two letters, like CA. "${v.slice(0, 30)}" isn't.`);
  return ok(v);
}

export function parseZip(raw: string | undefined): Parsed<string | null | undefined> {
  if (raw === undefined) return ok(undefined);
  const v = cleanLine(raw);
  if (v === "") return ok(null);
  if (!/^\d{5}(-\d{4})?$/.test(v)) return no(`The ZIP code should be 5 digits, like 95816 (or 95816-1234). "${v.slice(0, 30)}" isn't.`);
  return ok(v);
}

// ---------------- dates and numbers ----------------

function realDate(v: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const [y, m, d] = v.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}

export function parseDate(raw: string | undefined, label: string): Parsed<string | null | undefined> {
  if (raw === undefined) return ok(undefined);
  const v = cleanLine(raw);
  if (v === "") return ok(null);
  if (!realDate(v)) return no(`The ${label} should be a real date written YYYY-MM-DD, like 2027-03-15.`);
  const y = Number(v.slice(0, 4));
  if (y < 1900 || y > 2100) return no(`The ${label} should be a date between 1900 and 2100.`);
  return ok(v);
}

/** A birthday: a real date after 1900 and not after today (Pacific). */
export function parseBirthday(raw: string | undefined, today: string): Parsed<string | null | undefined> {
  const p = parseDate(raw, "birthday");
  if (!p.ok || !p.value) return p;
  if (p.value <= "1900-12-31") return no("The birthday should be after 1900. Check the year with the user.");
  if (p.value > today) return no("The birthday can't be in the future. Check the year with the user.");
  return p;
}

type NumIn = number | string | undefined;

function toNumber(raw: number | string): number | null {
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : null;
  const s = cleanLine(raw).replace(/[$,\s]/g, "");
  if (!/^-?\d+(\.\d+)?$/.test(s)) return null;
  return Number(s);
}

export function parsePrice(raw: NumIn, label: string): Parsed<number | undefined> {
  if (raw === undefined) return ok(undefined);
  const n = toNumber(raw);
  if (n === null || n <= 0 || n > 100_000_000 || Math.abs(Math.round(n * 100) - n * 100) > 1e-6) {
    return no(`The ${label} should be a dollar amount more than 0 and at most 100,000,000, like 525000.`);
  }
  return ok(n);
}

/** Bedrooms or bathrooms: 0 to 50, whole or half. */
export function parseRooms(raw: NumIn, label: string): Parsed<number | undefined> {
  if (raw === undefined) return ok(undefined);
  const n = toNumber(raw);
  if (n === null || n < 0 || n > 50 || Math.round(n * 2) !== n * 2) {
    return no(`The number of ${label} should be from 0 to 50, in whole or half numbers, like 2.5.`);
  }
  return ok(n);
}

export function parseSqft(raw: NumIn): Parsed<number | undefined> {
  if (raw === undefined) return ok(undefined);
  const n = toNumber(raw);
  if (n === null || !Number.isInteger(n) || n < 1 || n > 1_000_000) {
    return no("The square feet should be a whole number from 1 to 1,000,000, like 1850.");
  }
  return ok(n);
}

// ---------------- matching ----------------

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A record id from an id or one of our links (/contacts/<id>,
 *  /pipeline/listings/<id>), or null. */
export function recordId(raw: string, kind: "contacts" | "listings" = "contacts"): string | null {
  const v = cleanLine(raw);
  if (UUID.test(v)) return v.toLowerCase();
  const path = kind === "contacts" ? "/contacts/" : "/pipeline/listings/";
  const at = v.indexOf(path);
  if (at < 0) return null;
  const id = v.slice(at + path.length).split(/[/?#\s]/)[0];
  return UUID.test(id) ? id.toLowerCase() : null;
}

const NOT_WORD = new RegExp("[^\\p{L}\\p{N}\\s]", "gu");

const STREET_WORDS: Record<string, string> = {
  street: "st",
  avenue: "ave",
  drive: "dr",
  lane: "ln",
  road: "rd",
  court: "ct",
  boulevard: "blvd",
  circle: "cir",
  place: "pl",
  parkway: "pkwy",
  north: "n",
  south: "s",
  east: "e",
  west: "w",
};
const UNIT_WORDS = new Set(["unit", "apt"]);

/** An address as compared for "already in the pipeline": lower case, no
 *  punctuation, street words shortened, unit/apt/# down to the number. */
export function addressKey(s: string | null | undefined): string {
  return cleanLine(s ?? "")
    .toLowerCase()
    .replace(/#/g, " ")
    .replace(NOT_WORD, "")
    .split(/\s+/)
    .filter((w) => w && !UNIT_WORDS.has(w))
    .map((w) => STREET_WORDS[w] ?? w)
    .join(" ");
}

export function cityKey(s: string | null | undefined): string {
  return cleanLine(s ?? "").toLowerCase().replace(NOT_WORD, "").replace(/\s+/g, " ").trim();
}

/** JSON with keys sorted at every level and undefined left out: the same
 *  request always gives the same text (the request hash). */
export function canonicalJson(v: unknown): string {
  if (v === null || typeof v !== "object") return JSON.stringify(v ?? null);
  if (Array.isArray(v)) return `[${v.map((x) => canonicalJson(x === undefined ? null : x)).join(",")}]`;
  const o = v as Record<string, unknown>;
  const keys = Object.keys(o).filter((k) => o[k] !== undefined).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`).join(",")}}`;
}

// ---------------- Pacific time ----------------

const TZ = "America/Los_Angeles";

/** YYYY-MM-DD in Pacific time. */
export function pacificDay(d: Date): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" })
    .formatToParts(d)
    .reduce<Record<string, string>>((a, p) => ((a[p.type] = p.value), a), {});
  return `${parts.year}-${parts.month}-${parts.day}`;
}

/** The line that starts a note Muse adds, like the app's dictation notes. */
export function museNoteHeader(now: Date): string {
  const day = now.toLocaleString("en-US", { timeZone: TZ, month: "short", day: "numeric" });
  return `— From Muse ${day} —`;
}

/** "Today 9:41 AM", "Dec 28, 2:05 PM", or with the year when it isn't this year. */
export function pacificWhen(iso: string, now: Date): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const time = d.toLocaleString("en-US", { timeZone: TZ, hour: "numeric", minute: "2-digit" });
  if (pacificDay(d) === pacificDay(now)) return `Today ${time}`;
  const sameYear = pacificDay(d).slice(0, 4) === pacificDay(now).slice(0, 4);
  const day = d.toLocaleString("en-US", {
    timeZone: TZ,
    month: "short",
    day: "numeric",
    ...(sameYear ? {} : { year: "numeric" }),
  });
  return `${day}, ${time}`;
}

/** "Mar 30, 2027" for a timestamp, in Pacific time. */
export function pacificDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString("en-US", { timeZone: TZ, month: "short", day: "numeric", year: "numeric" });
}

// ---------------- comparing and searching ----------------

/** The TypeScript twin of connector_same: a missing value equals null; two
 *  strings are equal after CRLF -> LF and trimming both ends; anything else
 *  by exact (JSON) equality. */
export function sameValue(a: unknown, b: unknown): boolean {
  const x = a === undefined ? null : a;
  const y = b === undefined ? null : b;
  if (typeof x === "string" && typeof y === "string") {
    const t = (s: string) => s.replace(/\r\n/g, "\n").replace(/^[ \t\r\n]+|[ \t\r\n]+$/g, "");
    return t(x) === t(y);
  }
  if (typeof x === "number" && typeof y === "number") return x === y;
  return canonicalJson(x) === canonicalJson(y);
}

const APOSTROPHES = /['\u2018\u2019\u02bc`\u00b4]/g;
// Kept inside words so emails and part-words still match: @ . - _ +
const SEARCH_PUNCT = new RegExp("[^\\p{L}\\p{N}@.\\-_+\\s]", "gu");
const EDGE_PUNCT = /^[.\-_+@]+|[.\-_+@]+$/g;

/** Text as searched: lower case, apostrophes gone (O'Brien = O’Brien =
 *  OBrien), other punctuation a space. */
export function searchText(s: string): string {
  return cleanLine(s)
    .toLowerCase()
    .replace(APOSTROPHES, "")
    .replace(SEARCH_PUNCT, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** The words of a search. "and" (and "&", which is punctuation) are left out
 *  when there are other words. A search of only punctuation gives
 *  { words: [], nothing: true }: it finds nobody. */
export function searchWords(q: string): { words: string[]; nothing: boolean } {
  const had = cleanLine(q) !== "";
  const words = searchText(q)
    .split(" ")
    .map((w) => w.replace(EDGE_PUNCT, ""))
    .filter(Boolean);
  const kept = words.filter((w) => w !== "and");
  const out = kept.length ? kept : words;
  return { words: out, nothing: had && out.length === 0 };
}

/** A name as compared for "the same name": "David and Shannon Gale" =
 *  "David & Shannon Gale", punctuation and case ignored. */
export function nameKey(s: string | null | undefined): string {
  return searchText(s ?? "")
    .replace(/[.\-_+@]/g, " ")
    .split(" ")
    .filter((w) => w && w !== "and")
    .join(" ");
}

/** A name put into a sentence: cut to 80 characters, in straight double
 *  quotes, with none of its own. */
export function quoted(s: string | null | undefined): string {
  const cut = Array.from(cleanLine(s ?? "")).slice(0, 80).join("");
  return `"${cut.replace(/["\u201c\u201d\u201e\u2033]/g, "'")}"`;
}
