// The real deps the connector route and the Muse page's actions run on: the
// service-role store (the client made once, when first needed, so a request
// refused at the gate never creates one), the in-memory limiter, next/server's
// after() and revalidatePath.

import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { appUrl } from "@/lib/resend";
import { createAdminClient } from "@/lib/supabase/admin";
import { allow } from "./http";
import { museStore, type MuseStore } from "./store";
import type { MuseDeps } from "./server";

let store: MuseStore | null = null;

/** The service-role store. */
export function liveMuseStore(): MuseStore {
  return (store ??= museStore(createAdminClient()));
}

const live: MuseDeps = {
  get store() {
    return liveMuseStore();
  },
  now: () => Date.now(),
  allow,
  after: (promise) => after(promise),
  revalidate: (path) => revalidatePath(path),
  origin: appUrl,
};

export function liveMuseDeps(): MuseDeps {
  return live;
}
