import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * The project's public JWT signing key, handed to getClaims() so a
 * session is checked with NO network call (otherwise the library
 * downloads the key set on each server instance's first check and every
 * ten minutes after).
 *
 * This is a PUBLIC key (published at /auth/v1/.well-known/jwks.json): it
 * can check a signature, never make one. If the signing key is rotated,
 * tokens carry a key id not listed here and the library falls back to
 * downloading the key set as before.
 *
 * REVOKING a key is different. A key listed here is trusted by this app
 * for as long as it is listed: revoking it in the Supabase dashboard does
 * NOT stop the app's own session checks from accepting tokens signed with
 * it. Before revoking a key at Supabase, delete it from SIGNING_KEYS and
 * deploy. (Supabase's own database and auth checks refuse a revoked key
 * straight away either way.)
 */
type ClaimsOptions = NonNullable<
  Parameters<SupabaseClient["auth"]["getClaims"]>[1]
>;

/** The Supabase project the key below belongs to. */
const PROJECT_REF = "jrjkqykmrmglhmqugtks";

const SIGNING_KEYS = [
  {
    alg: "ES256",
    crv: "P-256",
    ext: true,
    key_ops: ["verify"],
    kid: "0641a848-31f7-41e2-94b1-4e039006c277",
    kty: "EC",
    use: "sig",
    x: "jovKPQnou0lFo4THrnLaWf3G0ufu5xEHJjAkJusbN_0",
    y: "XPvYJOko4mcpB21mcUu8465-zNIz3gqj970dJ4G_aak",
  },
];

/**
 * Options for `supabase.auth.getClaims(undefined, claimsOptions())`.
 * Undefined when this deployment talks to a different Supabase project
 * (the key would not match its tokens), which leaves getClaims as it was.
 */
export function claimsOptions(): ClaimsOptions | undefined {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
  if (!url.includes(`//${PROJECT_REF}.`)) return undefined;
  return { jwks: { keys: SIGNING_KEYS } } as ClaimsOptions;
}
