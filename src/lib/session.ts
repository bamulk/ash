import { cache } from "react";
import { createClient } from "@/lib/supabase/server";
import { claimsOptions } from "@/lib/supabase/signing-keys";

export type SessionProfile = {
  user: { id: string; email: string | null } | null;
  fullName: string | null;
  isAdmin: boolean;
  removed: boolean;
};

// Cached per request, so the layout and the page share one check.
export const getSessionProfile = cache(async (): Promise<SessionProfile> => {
  const supabase = await createClient();
  const { data, error } = await supabase.auth.getClaims(undefined, claimsOptions());
  const claims = data?.claims;
  if (error || !claims?.sub) {
    return { user: null, fullName: null, isAdmin: false, removed: false };
  }
  const userId = String(claims.sub);
  const email = typeof claims.email === "string" ? claims.email : null;

  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("full_name, role")
    .eq("id", userId)
    .maybeSingle();

  return {
    user: { id: userId, email },
    fullName: profile?.full_name ?? null,
    isAdmin: profile?.role === "admin",
    // A failed query is not proof the profile is gone.
    removed: !profileError && !profile,
  };
});
