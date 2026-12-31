// The key Muse sends: `ashley_` and 43 characters (32 random bytes,
// base64url). Only its sha256 is ever stored. A key exists in one server
// action's answer and in the Muse page's memory, never in a log, a URL,
// storage or server-rendered HTML.

import { createHash, randomBytes as nodeRandomBytes } from "node:crypto";

export type RandomBytes = (n: number) => Uint8Array;
export const defaultRandomBytes: RandomBytes = (n) => nodeRandomBytes(n);

export const KEY_RE = /^ashley_[A-Za-z0-9_-]{43}$/;
/** Something that looks like one of our keys, anywhere in a text. */
export const KEY_IN_TEXT = /ashley_[A-Za-z0-9_-]{20}/i;

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

/** A new key: what Muse gets once, and what is stored (hash, last 4). */
export function newKey(rand: RandomBytes = defaultRandomBytes) {
  const bytes = rand(32);
  if (!(bytes instanceof Uint8Array) || bytes.length !== 32) throw new Error("bad random source");
  const key = `ashley_${Buffer.from(bytes).toString("base64url")}`;
  return { key, hash: sha256Hex(key), last4: key.slice(-4) };
}
