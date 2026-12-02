import type { SupabaseClient } from "@supabase/supabase-js";

// Validated because the token comes from the URL and ends up in a filter.
const TOKEN_RE = /^[A-Za-z0-9-]{1,64}$/;

export async function findContactIdByUnsubscribeToken(
  supabase: SupabaseClient,
  token: string
): Promise<string | null> {
  if (!TOKEN_RE.test(token)) return null;
  const { data: direct } = await supabase
    .from("contacts")
    .select("id")
    .eq("unsubscribe_token", token)
    .maybeSingle();
  if (direct) return direct.id as string;
  const { data: merged } = await supabase
    .from("contacts")
    .select("id")
    .contains("merged_unsubscribe_tokens", [token])
    .limit(1)
    .maybeSingle();
  return (merged?.id as string | undefined) ?? null;
}
