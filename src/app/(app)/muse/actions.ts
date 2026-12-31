"use server";

// The Muse page's three buttons. Each checks for an admin first, then works
// through the service-role store. They answer { ok, ... } and never throw.
// A key is only ever in makeMuseKeyAction's answer: never logged, stored, put
// in a URL or in server-rendered HTML.

import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/auth";
import { pacificDate } from "@/lib/muse/input";
import { newKey } from "@/lib/muse/keys";
import { liveMuseStore } from "@/lib/muse/live";
import type { MuseActionResult, MuseKeyResult } from "@/lib/types";

const NOT_ADMIN = "Only an admin can do this. Sign in again if you are one.";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const errName = (e: unknown) => (e instanceof Error ? e.name : typeof e);

async function adminId(): Promise<string | null> {
  try {
    const { user } = await requireAdmin();
    return user.id;
  } catch {
    return null;
  }
}

export async function makeMuseKeyAction(): Promise<MuseKeyResult> {
  const userId = await adminId();
  if (!userId) return { ok: false, error: NOT_ADMIN };
  try {
    const k = newKey();
    const made = await liveMuseStore().makeKey(userId, k.hash, k.last4);
    revalidatePath("/muse");
    return { ok: true, key: k.key, last4: k.last4, endsOn: pacificDate(made.expires_at) };
  } catch (e) {
    console.error(`[muse] make key failed (${errName(e)})`);
    return { ok: false, error: "The key couldn't be made just now. Try again in a minute." };
  }
}

export async function disconnectMuseAction(): Promise<MuseActionResult> {
  const userId = await adminId();
  if (!userId) return { ok: false, error: NOT_ADMIN };
  try {
    const r = await liveMuseStore().endKey(userId);
    revalidatePath("/muse");
    return { ok: true, message: r.ended ? "Muse is disconnected. Its key no longer works." : "Muse wasn't connected." };
  } catch (e) {
    console.error(`[muse] disconnect failed (${errName(e)})`);
    return { ok: false, error: "Muse couldn't be disconnected just now. Try again in a minute." };
  }
}

export async function undoMuseChangeAction(changeId: string): Promise<MuseActionResult> {
  const userId = await adminId();
  if (!userId) return { ok: false, error: NOT_ADMIN };
  if (typeof changeId !== "string" || !UUID.test(changeId)) {
    return { ok: false, error: "That change couldn't be found. Reload the page and try again." };
  }
  try {
    const status = await liveMuseStore().undo(userId, changeId);
    if (status === "undone" || status === "already") {
      // Contacts, the pipeline and Home all may show what changed.
      revalidatePath("/", "layout");
      return { ok: true, message: status === "undone" ? "Undone." : "This was already undone." };
    }
    if (status === "changed") {
      return {
        ok: false,
        error:
          "This was changed again after Muse saved it. Undo the later change first, or fix it on its own page in the app.",
      };
    }
    if (status === "linked") {
      return {
        ok: false,
        error: "This client now has other records, such as a home in the pipeline. Undo or remove those first.",
      };
    }
    return { ok: false, error: "It's no longer in the app, so there is nothing to undo." };
  } catch (e) {
    console.error(`[muse] undo failed (${errName(e)})`);
    return { ok: false, error: "That couldn't be undone just now. Try again in a minute." };
  }
}
