"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button, Card } from "@/components/ui";
import type { ActionResult } from "@/lib/postcards";
import { setAutoEmailsAction } from "./actions";

/** The owner's on/off switch for birthday, anniversary and lead follow-up emails. */
export function AutoEmailsPanel({ enabled, isAdmin }: { enabled: boolean; isAdmin: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [result, setResult] = useState<ActionResult | null>(null);

  function toggle(next: boolean) {
    const question = next
      ? "Turn on automatic emails? Clients start getting an email on their birthday and on the anniversary of the home they bought. People who ask for a home value on the website also get two follow-ups."
      : "Turn off automatic emails? Birthday, home anniversary and website follow-up emails stop.";
    if (!confirm(question)) return;
    setResult(null);
    start(async () => {
      try {
        const r = await setAutoEmailsAction(next);
        setResult(r);
        if (r.ok) router.refresh();
      } catch {
        setResult({ ok: false, error: "Could not reach the app. Check your connection and try again." });
      }
    });
  }

  return (
    <Card className="space-y-3 p-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h3 className="text-sm font-medium text-foreground">
            {enabled ? "Automatic emails are on" : "Automatic emails are off"}
          </h3>
          <p className="text-sm text-muted mt-1">
            {enabled
              ? "Birthday and home anniversary emails go out each morning, along with follow-ups to people who ask for a home value on the website."
              : "No birthday or home anniversary emails are sent."}
          </p>
        </div>
        {isAdmin && (
          <Button
            type="button"
            variant="secondary"
            className="min-h-11 w-full shrink-0 sm:w-auto"
            disabled={pending}
            onClick={() => toggle(!enabled)}
          >
            {pending ? "Saving…" : enabled ? "Turn off" : "Turn on"}
          </Button>
        )}
      </div>
      {result && !result.ok && (
        <p role="alert" className="text-sm text-brand">
          {result.error}
        </p>
      )}
    </Card>
  );
}
