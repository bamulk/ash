"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui";
import type { ActionResult } from "@/lib/postcards";
import { cancelPostcardOrderAction, placePostcardOrderAction, refreshPostcardOrderAction } from "../actions";

function Result({ result }: { result: ActionResult | null }) {
  if (!result) return null;
  if (result.ok) return result.message ? <p className="text-sm text-muted">{result.message}</p> : null;
  return (
    <p role="alert" className="text-sm text-brand">
      {result.error}
    </p>
  );
}

function useRun() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [result, setResult] = useState<ActionResult | null>(null);
  const busy = useRef(false);
  function run(fn: () => Promise<ActionResult>) {
    if (busy.current) return;
    busy.current = true;
    setResult(null);
    start(async () => {
      try {
        setResult(await fn());
      } catch {
        setResult({ ok: false, error: "Could not reach the app. Check your connection and try again." });
      } finally {
        busy.current = false;
        router.refresh();
      }
    });
  }
  return { pending, result, run, isBusy: () => busy.current };
}

export function PlaceButton({
  id,
  approvedCents,
  live,
  label,
  confirmText,
}: {
  id: string;
  approvedCents: number;
  live: boolean;
  label: string;
  confirmText: string | null;
}) {
  const { pending, result, run, isBusy } = useRun();
  return (
    <div className="space-y-2">
      <Button
        type="button"
        className="min-h-11 w-full whitespace-normal sm:w-auto"
        disabled={pending}
        onClick={() => {
          if (isBusy()) return;
          if (confirmText && !confirm(confirmText)) return;
          run(() => placePostcardOrderAction({ id, approvedCents, live }));
        }}
      >
        {pending ? "Saving…" : label}
      </Button>
      <Result result={result} />
    </div>
  );
}

export function CancelButton({ id, label, confirmText }: { id: string; label: string; confirmText: string }) {
  const { pending, result, run, isBusy } = useRun();
  return (
    <div className="space-y-2">
      <Button
        type="button"
        variant="danger"
        className="min-h-11 w-full sm:w-auto"
        disabled={pending}
        onClick={() => {
          if (isBusy()) return;
          if (confirm(confirmText)) run(() => cancelPostcardOrderAction(id));
        }}
      >
        {pending ? "Cancelling…" : label}
      </Button>
      <Result result={result} />
    </div>
  );
}

export function CheckButton({ id, label }: { id: string; label: string }) {
  const { pending, result, run } = useRun();
  return (
    <div className="space-y-2">
      <Button
        type="button"
        variant="secondary"
        className="min-h-11 w-full sm:w-auto"
        disabled={pending}
        onClick={() => run(() => refreshPostcardOrderAction(id))}
      >
        {pending ? "Checking…" : label}
      </Button>
      <Result result={result} />
    </div>
  );
}
