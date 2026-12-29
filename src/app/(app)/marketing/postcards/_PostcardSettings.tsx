"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button, Field, Input } from "@/components/ui";
import type { ActionResult } from "@/lib/postcards";
import { savePostcardSettingsAction, setPostcardsLiveAction } from "./actions";

function Message({ result }: { result: ActionResult | null }) {
  if (!result) return null;
  if (result.ok) {
    return result.message ? <p className="text-sm text-muted">{result.message}</p> : null;
  }
  return (
    <p role="alert" className="text-sm text-brand">
      {result.error}
    </p>
  );
}

export function ModePanel({ live, hasKey }: { live: boolean; hasKey: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [result, setResult] = useState<ActionResult | null>(null);

  function setLive(next: boolean) {
    if (
      next &&
      !confirm(
        "Turn on real mailing? From now on, ordering postcards mails real cards and charges your thanks.io account."
      )
    ) {
      return;
    }
    setResult(null);
    start(async () => {
      try {
        const r = await setPostcardsLiveAction(next);
        setResult(r);
        if (r.ok) router.refresh();
      } catch {
        setResult({ ok: false, error: "Could not reach the app. Check your connection and try again." });
      }
    });
  }

  if (!hasKey) {
    return (
      <div className="space-y-2 border border-border-strong bg-surface p-5">
        <h2 className="font-display text-2xl text-foreground">Add your thanks.io key first</h2>
        <p className="text-sm text-muted">
          The key is named <code className="font-mono text-foreground">THANKS_IO_API_KEY</code>. It goes in
          the app&rsquo;s settings in Vercel. Never send it in chat or email.
        </p>
      </div>
    );
  }

  if (live) {
    return (
      <div className="space-y-3 border border-border-strong bg-surface p-5">
        <h2 className="font-display text-2xl text-foreground">Real mailing is on</h2>
        <p className="text-sm text-muted">Orders mail real postcards and charge your thanks.io account.</p>
        <Button
          type="button"
          variant="secondary"
          className="min-h-11 w-full sm:w-auto"
          disabled={pending}
          onClick={() => setLive(false)}
        >
          {pending ? "Switching…" : "Switch back to practice mode"}
        </Button>
        <Message result={result} />
      </div>
    );
  }

  return (
    <div className="space-y-3 border border-border-strong bg-sand p-5">
      <h2 className="font-display text-2xl text-foreground">Practice mode is on</h2>
      <p className="text-sm text-muted">
        You can try the whole order, see the price and a preview, and finish a practice order. Nothing is
        mailed or charged.
      </p>
      <Button type="button" className="min-h-11 w-full sm:w-auto" disabled={pending} onClick={() => setLive(true)}>
        {pending ? "Checking thanks.io…" : "Turn on real mailing"}
      </Button>
      <Message result={result} />
    </div>
  );
}

export function ReturnAddressForm({
  initial,
}: {
  initial: { name: string; street: string; city: string; state: string; zip: string };
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [result, setResult] = useState<ActionResult | null>(null);

  return (
    <form
      className="space-y-4"
      data-no-loader
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        setResult(null);
        start(async () => {
          try {
            const r = await savePostcardSettingsAction(fd);
            setResult(r);
            if (r.ok) router.refresh();
          } catch {
            setResult({ ok: false, error: "Could not reach the app. Check your connection and try again." });
          }
        });
      }}
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <Field label="Name">
            <Input name="return_name" defaultValue={initial.name} className="min-h-11 text-base" />
          </Field>
        </div>
        <div className="sm:col-span-2">
          <Field label="Street">
            <Input name="return_street" defaultValue={initial.street} className="min-h-11 text-base" />
          </Field>
        </div>
        <Field label="City">
          <Input name="return_city" defaultValue={initial.city} className="min-h-11 text-base" />
        </Field>
        <div className="grid grid-cols-2 gap-4">
          <Field label="State">
            <Input
              name="return_state"
              defaultValue={initial.state}
              maxLength={2}
              autoCapitalize="characters"
              className="min-h-11 text-base"
            />
          </Field>
          <Field label="ZIP">
            <Input
              name="return_zip"
              defaultValue={initial.zip}
              inputMode="numeric"
              maxLength={5}
              className="min-h-11 text-base"
            />
          </Field>
        </div>
      </div>
      <Button type="submit" variant="secondary" className="min-h-11 w-full sm:w-auto" disabled={pending}>
        {pending ? "Saving…" : "Save return address"}
      </Button>
      <Message result={result} />
    </form>
  );
}
