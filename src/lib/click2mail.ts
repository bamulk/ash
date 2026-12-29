// Server only: reads CLICK2MAIL_USERNAME and CLICK2MAIL_PASSWORD. Never import from a client component.

import { SIZES, type OrderableSize, type PostcardRecipient } from "@/lib/postcards";

export type CallResult<T> =
  | { kind: "ok"; data: T }
  | { kind: "refused"; status: number; message: string }
  | { kind: "unknown"; message: string };

const DEFAULT_TIMEOUT_MS = 20_000;
const LONG_TIMEOUT_MS = 60_000;
const MAX_BODY_BYTES = 30 * 1024 * 1024;

export function click2mailEnv(): "production" | "stage" {
  return (process.env.CLICK2MAIL_ENV || "").trim().toLowerCase() === "stage" ? "stage" : "production";
}

function baseUrl(): string {
  const override = (process.env.CLICK2MAIL_API_BASE || "").trim();
  if (override) return override.replace(/\/+$/, "");
  return click2mailEnv() === "stage"
    ? "https://stage-rest.click2mail.com/molpro"
    : "https://rest.click2mail.com/molpro";
}

export function isClick2MailConfigured(): boolean {
  return !!(process.env.CLICK2MAIL_USERNAME && process.env.CLICK2MAIL_PASSWORD);
}

// --- XML -------------------------------------------------------------------

export type XmlLeaf = { path: string; name: string; text: string };

const NAMED_ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

function decodeEntities(s: string): string | null {
  let bad = false;
  const out = s.replace(/&([^;\s&]*);?/g, (m, body: string) => {
    if (!m.endsWith(";")) {
      bad = true;
      return m;
    }
    if (body in NAMED_ENTITIES) return NAMED_ENTITIES[body];
    const hex = /^#x([0-9a-f]{1,6})$/i.exec(body);
    const dec = /^#(\d{1,7})$/.exec(body);
    const code = hex ? parseInt(hex[1], 16) : dec ? parseInt(dec[1], 10) : NaN;
    if (!Number.isFinite(code) || code > 0x10ffff) {
      bad = true;
      return m;
    }
    return String.fromCodePoint(code);
  });
  return bad ? null : out;
}

/**
 * A small, strict reader: lists leaf elements with their path. Refuses
 * DOCTYPEs and entity declarations, and anything that does not nest properly.
 */
export function readXmlLeaves(xml: string): XmlLeaf[] | null {
  const leaves: XmlLeaf[] = [];
  const stack: { name: string; text: string; hasChild: boolean }[] = [];
  let i = 0;
  let sawRoot = false;
  const s = xml.charCodeAt(0) === 0xfeff ? xml.slice(1) : xml;

  while (i < s.length) {
    const lt = s.indexOf("<", i);
    const chunk = lt === -1 ? s.slice(i) : s.slice(i, lt);
    if (chunk) {
      if (stack.length) {
        const decoded = decodeEntities(chunk);
        if (decoded === null) return null;
        stack[stack.length - 1].text += decoded;
      } else if (chunk.trim()) {
        return null;
      }
    }
    if (lt === -1) break;

    if (s.startsWith("<?", lt)) {
      const end = s.indexOf("?>", lt + 2);
      if (end === -1) return null;
      i = end + 2;
      continue;
    }
    if (s.startsWith("<!--", lt)) {
      const end = s.indexOf("-->", lt + 4);
      if (end === -1) return null;
      i = end + 3;
      continue;
    }
    if (s.startsWith("<![CDATA[", lt)) {
      const end = s.indexOf("]]>", lt + 9);
      if (end === -1 || !stack.length) return null;
      stack[stack.length - 1].text += s.slice(lt + 9, end);
      i = end + 3;
      continue;
    }
    if (s.startsWith("<!", lt)) return null; // DOCTYPE, ENTITY and the like

    const gt = s.indexOf(">", lt + 1);
    if (gt === -1) return null;
    const tag = s.slice(lt + 1, gt);
    i = gt + 1;

    if (tag.startsWith("/")) {
      const name = tag.slice(1).trim();
      const top = stack.pop();
      if (!top || top.name !== name) return null;
      if (!top.hasChild) {
        leaves.push({
          path: [...stack.map((e) => e.name), name].join("/"),
          name,
          text: top.text.trim(),
        });
      }
      continue;
    }

    const selfClosing = tag.endsWith("/");
    const m = /^([A-Za-z_][\w.:-]*)/.exec(tag);
    if (!m) return null;
    const name = m[1];
    if (!stack.length) {
      if (sawRoot) return null;
      sawRoot = true;
    } else {
      stack[stack.length - 1].hasChild = true;
    }
    if (selfClosing) {
      leaves.push({ path: [...stack.map((e) => e.name), name].join("/"), name, text: "" });
      continue;
    }
    stack.push({ name, text: "", hasChild: false });
  }
  if (stack.length || !sawRoot) return null;
  return leaves;
}

export function xmlEscape(v: unknown): string {
  return String(v ?? "")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\ufffe\uffff]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function depth(l: XmlLeaf): number {
  return l.path.split("/").length;
}

/** Text of the shallowest leaf with this name (case-insensitive), or null. */
export function topText(leaves: XmlLeaf[], name: string): string | null {
  const lower = name.toLowerCase();
  let best: XmlLeaf | null = null;
  for (const l of leaves) {
    if (l.name.toLowerCase() !== lower) continue;
    if (!best || depth(l) < depth(best)) best = l;
  }
  return best ? best.text : null;
}

// --- Money -----------------------------------------------------------------

/** "98.8" -> 9880. Plain decimal dollars only, no signs, commas or symbols. */
export function dollarsToCents(text: string, opts: { allowZero?: boolean; allowNegative?: boolean } = {}): number | null {
  const t = text.trim();
  const m = /^(-?)(\d{1,9})(?:\.(\d+))?$/.exec(t);
  if (!m) return null;
  const negative = m[1] === "-";
  if (negative && !opts.allowNegative) return null;
  const frac = m[3] ?? "";
  if (frac.length > 2 && /[1-9]/.test(frac.slice(2))) return null;
  const cents = Number(m[2]) * 100 + Number((frac + "00").slice(0, 2));
  if (cents === 0 && !opts.allowZero) return null;
  return negative ? -cents : cents;
}

// --- HTTP ------------------------------------------------------------------

type Raw = { status: number; contentType: string; bytes: Uint8Array };

const AUTH_MESSAGE =
  "Click2Mail did not accept the user name or password. Check CLICK2MAIL_USERNAME and CLICK2MAIL_PASSWORD in Vercel, and make sure API access is turned on in Click2Mail under Profile and Preferences.";

async function rawCall(
  method: "GET" | "POST",
  path: string,
  opts: { body?: BodyInit; contentType?: string; accept?: string; timeoutMs?: number } = {}
): Promise<{ ok: true; raw: Raw } | { ok: false; result: CallResult<never> }> {
  const user = process.env.CLICK2MAIL_USERNAME;
  const pass = process.env.CLICK2MAIL_PASSWORD;
  if (!user || !pass) {
    return {
      ok: false,
      result: { kind: "refused", status: 0, message: "The Click2Mail user name and password are not set up yet." },
    };
  }
  const auth = Buffer.from(`${user}:${pass}`, "utf8").toString("base64");
  let res: Response;
  try {
    res = await fetch(`${baseUrl()}${path}`, {
      method,
      headers: {
        Authorization: `Basic ${auth}`,
        Accept: opts.accept ?? "application/xml",
        "User-Agent": "ashley-stone-homes",
        ...(opts.contentType ? { "Content-Type": opts.contentType } : {}),
      },
      body: opts.body,
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(opts.timeoutMs ?? DEFAULT_TIMEOUT_MS),
    });
  } catch (e) {
    const name = e instanceof Error ? e.name : "";
    return {
      ok: false,
      result: {
        kind: "unknown",
        message:
          name === "TimeoutError" || name === "AbortError"
            ? "Click2Mail did not answer in time."
            : "Could not reach Click2Mail.",
      },
    };
  }
  let bytes: Uint8Array;
  try {
    const buf = new Uint8Array(await res.arrayBuffer());
    if (buf.byteLength > MAX_BODY_BYTES) {
      return { ok: false, result: { kind: "unknown", message: "Click2Mail sent an answer that was too large." } };
    }
    bytes = buf;
  } catch {
    return { ok: false, result: { kind: "unknown", message: "Click2Mail's answer was cut off." } };
  }
  return { ok: true, raw: { status: res.status, contentType: res.headers.get("content-type") || "", bytes } };
}

function shortText(s: string): string {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > 300 ? `${t.slice(0, 300)}...` : t;
}

function describeRefusal(leaves: XmlLeaf[] | null, status: number): string {
  const desc = leaves ? topText(leaves, "description") || topText(leaves, "message") || topText(leaves, "error") : null;
  return desc ? `Click2Mail said: ${shortText(desc)}` : `Click2Mail refused the request (code ${status}).`;
}

/** Calls Click2Mail and reads the XML answer. `needStatusZero` makes a non-zero <status> a refusal. */
async function call(
  method: "GET" | "POST",
  path: string,
  opts: { body?: BodyInit; contentType?: string; timeoutMs?: number; needStatusZero?: boolean } = {}
): Promise<CallResult<XmlLeaf[]>> {
  const r = await rawCall(method, path, opts);
  if (!r.ok) return r.result;
  const { status, bytes } = r.raw;
  if (status === 401 || status === 403) return { kind: "refused", status, message: AUTH_MESSAGE };

  let leaves: XmlLeaf[] | null = null;
  try {
    leaves = readXmlLeaves(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    leaves = null;
  }

  if (status >= 400 && status < 500) return { kind: "refused", status, message: describeRefusal(leaves, status) };
  if (status < 200 || status >= 300) return { kind: "unknown", message: `Click2Mail had a problem (code ${status}).` };
  if (!leaves) return { kind: "unknown", message: "Click2Mail sent an answer we could not read." };

  if (opts.needStatusZero) {
    const st = topText(leaves, "status");
    if (st === null || st === "") return { kind: "unknown", message: "Click2Mail sent an answer we could not read." };
    if (st.trim() !== "0") return { kind: "refused", status, message: describeRefusal(leaves, status) };
  }
  return { kind: "ok", data: leaves };
}

function unreadable<T>(): CallResult<T> {
  return { kind: "unknown", message: "Click2Mail sent an answer we could not read." };
}

function readId(leaves: XmlLeaf[]): number | null {
  const t = topText(leaves, "id");
  if (!t || !/^\d{1,15}$/.test(t.trim())) return null;
  const n = Number(t.trim());
  return n > 0 ? n : null;
}

function idPath(id: number): string {
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error("bad Click2Mail id");
  return String(id);
}

// --- Endpoints -------------------------------------------------------------

export async function getCredit(): Promise<CallResult<{ balanceCents: number | null; allowNegative: boolean }>> {
  const r = await call("GET", "/credit");
  if (r.kind !== "ok") return r;
  const bal = topText(r.data, "balance");
  if (bal === null) return unreadable();
  const balanceCents = dollarsToCents(bal, { allowZero: true, allowNegative: true });
  const allow = (topText(r.data, "allowNegative") || "").trim().toLowerCase();
  return { kind: "ok", data: { balanceCents, allowNegative: allow === "true" || allow === "1" } };
}

export async function uploadDocument(pdf: Uint8Array, name: string, size: OrderableSize): Promise<CallResult<number>> {
  const docClass = SIZES[size].documentClass;
  if (!docClass) return { kind: "refused", status: 0, message: "That card size cannot be ordered." };
  const form = new FormData();
  form.set("documentFormat", "PDF");
  form.set("documentClass", docClass);
  form.set("documentName", name);
  form.set("file", new Blob([pdf as BlobPart], { type: "application/pdf" }), `${name}.pdf`);
  const r = await call("POST", "/documents", { body: form, timeoutMs: LONG_TIMEOUT_MS, needStatusZero: true });
  if (r.kind !== "ok") return r;
  const id = readId(r.data);
  return id == null ? unreadable() : { kind: "ok", data: id };
}

function splitName(full: string): { first: string; last: string } {
  const parts = full.trim().split(/\s+/);
  if (parts.length < 2) return { first: full.trim(), last: "" };
  return { first: parts.slice(0, -1).join(" "), last: parts[parts.length - 1] };
}

export function addressListXml(recipients: PostcardRecipient[], name: string): string {
  const rows = recipients
    .map((r) => {
      const n = splitName(r.name);
      return (
        "<address>" +
        `<Firstname>${xmlEscape(n.first)}</Firstname>` +
        `<Lastname>${xmlEscape(n.last)}</Lastname>` +
        "<Organization></Organization>" +
        `<Address1>${xmlEscape(r.street)}</Address1>` +
        `<Address2>${xmlEscape(r.street2 ?? "")}</Address2>` +
        "<Address3></Address3>" +
        `<City>${xmlEscape(r.city)}</City>` +
        `<State>${xmlEscape(r.state)}</State>` +
        `<Postalcode>${xmlEscape(r.zip)}</Postalcode>` +
        "<Country></Country>" +
        "</address>"
      );
    })
    .join("");
  return (
    '<?xml version="1.0" encoding="UTF-8"?>' +
    "<addressList>" +
    `<addressListName>${xmlEscape(name)}</addressListName>` +
    "<addressMappingId>1</addressMappingId>" +
    `<addresses>${rows}</addresses>` +
    "</addressList>"
  );
}

export async function uploadAddressList(recipients: PostcardRecipient[], name: string): Promise<CallResult<number>> {
  if (recipients.length === 0 || recipients.length > 500) {
    return { kind: "refused", status: 0, message: "An address list must have between 1 and 500 addresses." };
  }
  // The <status> here is the list's own processing state, not a success code, so it is not checked.
  const r = await call("POST", "/addressLists", {
    body: addressListXml(recipients, name),
    contentType: "application/xml",
    timeoutMs: LONG_TIMEOUT_MS,
  });
  if (r.kind !== "ok") return r;
  const id = readId(r.data);
  return id == null ? unreadable() : { kind: "ok", data: id };
}

export async function addressListReady(id: number): Promise<CallResult<boolean>> {
  const r = await call("GET", `/addressLists/info?baseAddressListId=${idPath(id)}`);
  if (r.kind !== "ok") return r;
  const st = topText(r.data, "status");
  if (st === null) return unreadable();
  return { kind: "ok", data: st.trim() === "3" };
}

export async function createJob(args: {
  documentId: number;
  addressListId: number;
  size: OrderableSize;
}): Promise<CallResult<number>> {
  const docClass = SIZES[args.size].documentClass;
  if (!docClass) return { kind: "refused", status: 0, message: "That card size cannot be ordered." };
  // Never send quantity: the address list decides how many are printed.
  const body = new URLSearchParams({
    documentClass: docClass,
    layout: "Double Sided Postcard",
    productionTime: "Next Day",
    envelope: "NONE",
    color: "Full Color",
    paperType: "White Matte with Gloss UV Finish",
    printOption: "Printing both sides",
    documentId: idPath(args.documentId),
    addressId: idPath(args.addressListId),
    mailClass: "First Class",
    appSignature: "Ashley Stone Homes",
  });
  const r = await call("POST", "/jobs", {
    body: body.toString(),
    contentType: "application/x-www-form-urlencoded",
    needStatusZero: true,
  });
  if (r.kind !== "ok") return r;
  const id = readId(r.data);
  return id == null ? unreadable() : { kind: "ok", data: id };
}

const COST_NAMES = ["totalCost", "grandTotal", "total", "jobCost", "cost"];

/** Reads the job's total. Never guesses and never adds parts up. */
export function readJobCost(leaves: XmlLeaf[]): number | null {
  for (const name of COST_NAMES) {
    const found = leaves.filter((l) => l.name.toLowerCase() === name.toLowerCase());
    if (!found.length) continue;
    const texts = new Set(found.map((l) => l.text.trim()));
    if (texts.size !== 1) return null;
    return dollarsToCents([...texts][0]);
  }
  return null;
}

export async function getJobCost(jobId: number): Promise<CallResult<number>> {
  const r = await call("GET", `/jobs/${idPath(jobId)}/cost?paymentType=${encodeURIComponent("User Credit")}`);
  if (r.kind !== "ok") return r;
  const cents = readJobCost(r.data);
  if (cents == null) {
    console.error("[click2mail] could not read the price", { leaves: r.data.map((l) => l.name) });
    return { kind: "refused", status: 200, message: "Click2Mail sent a price we could not read." };
  }
  return { kind: "ok", data: cents };
}

const PROOF_ID_RE = /^[A-Za-z0-9_-]{1,100}$/;

export function isProofId(v: unknown): v is string {
  return typeof v === "string" && PROOF_ID_RE.test(v);
}

export async function requestProof(jobId: number): Promise<CallResult<string>> {
  const r = await call("POST", `/jobs/${idPath(jobId)}/proof`);
  if (r.kind !== "ok") return r;
  const id = (topText(r.data, "id") || "").trim();
  if (!isProofId(id)) return { kind: "refused", status: 200, message: "Click2Mail sent a proof number we could not read." };
  return { kind: "ok", data: id };
}

export async function fetchProof(
  jobId: number,
  proofId: string
): Promise<CallResult<{ pdf: Uint8Array } | { pending: true }>> {
  if (!isProofId(proofId)) return { kind: "refused", status: 0, message: "This proof number is not valid." };
  const r = await rawCall("GET", `/jobs/${idPath(jobId)}/proof/${encodeURIComponent(proofId)}`, {
    accept: "application/pdf, application/xml",
    timeoutMs: LONG_TIMEOUT_MS,
  });
  if (!r.ok) return r.result;
  const { status, bytes } = r.raw;
  if (status === 401 || status === 403) return { kind: "refused", status, message: AUTH_MESSAGE };
  const isPdf = bytes.length > 4 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46;
  if (status >= 200 && status < 300 && isPdf) return { kind: "ok", data: { pdf: bytes } };
  let leaves: XmlLeaf[] | null = null;
  try {
    leaves = readXmlLeaves(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    leaves = null;
  }
  if (status >= 400 && status < 500) return { kind: "refused", status, message: describeRefusal(leaves, status) };
  if (status >= 200 && status < 300 && leaves) return { kind: "ok", data: { pending: true } };
  return { kind: "unknown", message: "Click2Mail did not send the proof." };
}

/**
 * CHARGES MONEY AND CANNOT BE UNDONE. Has exactly one caller
 * (src/lib/postcard-sender.ts) and is never retried.
 */
export async function submitJob(jobId: number): Promise<CallResult<{ label: string | null }>> {
  const body = new URLSearchParams({ id: idPath(jobId), billingType: "User Credit" });
  const r = await call("POST", `/jobs/${idPath(jobId)}/submit`, {
    body: body.toString(),
    contentType: "application/x-www-form-urlencoded",
    timeoutMs: LONG_TIMEOUT_MS,
    needStatusZero: true,
  });
  if (r.kind !== "ok") return r;
  return { kind: "ok", data: { label: topText(r.data, "description") } };
}

export type JobPhase = "draft" | "submitted" | "cancelled" | "unknown";

const SUBMITTED_RE = /\b(order submitted|awaiting production|in production|printing|mailed|completed?|delivered)\b/;

/** Maps Click2Mail's job status to what we act on. Mixed signals count as unknown. */
export function jobPhase(status: string | null, description: string | null): JobPhase {
  const st = (status || "").trim();
  const words = `${st} ${description || ""}`.toLowerCase().replace(/_/g, " ").replace(/\s+/g, " ").trim();
  const draft = st === "9" || /\bediting\b|pending ?proof/.test(words);
  const submitted = SUBMITTED_RE.test(words);
  const cancelled = /cancel/.test(words);
  const n = Number(draft) + Number(submitted) + Number(cancelled);
  if (n !== 1) return "unknown";
  return draft ? "draft" : submitted ? "submitted" : "cancelled";
}

export async function getJobState(jobId: number): Promise<CallResult<{ phase: JobPhase; label: string }>> {
  const r = await call("GET", `/jobs/${idPath(jobId)}`);
  if (r.kind !== "ok") return r;
  const status = topText(r.data, "status");
  const description = topText(r.data, "description");
  if (status === null && description === null) return unreadable();
  const label = shortText(description || status || "");
  return { kind: "ok", data: { phase: jobPhase(status, description), label } };
}
