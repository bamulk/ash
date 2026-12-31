// Request plumbing for the Muse connector: a capped body read, the caller's
// address and a small in-memory limiter. (As in the Stone Staging connector.)
// The limiter holds within one server instance only, so it is a first line;
// the exact limits are counted in the database.

/** The body as text, or null if it is larger than `maxBytes` (checked on the
 *  declared length first, then while reading). */
export async function readBodyCapped(req: Request, maxBytes: number): Promise<string | null> {
  const declared = Number(req.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > maxBytes) return null;
  if (!req.body) return "";
  const reader = req.body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      // Not awaited: on a body that never ends, cancelling can wait forever.
      void reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks).toString("utf8");
}

/** The caller's address. On Vercel the first x-forwarded-for value is set by
 *  the platform. */
export function requestIp(req: Request): string {
  return (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "unknown";
}

const hits = new Map<string, number[]>();

/** True if `key` has been seen fewer than `max` times in the last `windowMs`,
 *  and counts this one. */
export function allow(key: string, max: number, windowMs: number): boolean {
  const now = Date.now();
  const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  if (recent.length >= max) {
    hits.set(key, recent);
    return false;
  }
  recent.push(now);
  hits.set(key, recent);
  if (hits.size > 10_000) hits.clear();
  return true;
}
