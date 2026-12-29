"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui";
import type { ActionResult } from "@/lib/postcards";
import { cancelPostcardOrderAction, refreshPostcardOrderAction } from "../actions";

export default function OrderActions({
  id,
  canCancelNow,
  cancelConfirm,
  checkLabel,
  showCheck,
}: {
  id: string;
  canCancelNow: boolean;
  cancelConfirm: string;
  checkLabel: string;
  showCheck: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [result, setResult] = useState<ActionResult | null>(null);

  function run(fn: () => Promise<ActionResult>) {
    setResult(null);
    start(async () => {
      try {
        const r = await fn();
        setResult(r);
        router.refresh();
      } catch {
        setResult({ ok: false, error: "Could not reach the app. Check your connection and try again." });
      }
    });
  }

  if (!canCancelNow && !showCheck) return null;

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 gap-2 sm:flex sm:flex-wrap">
        {showCheck && (
          <Button
            type="button"
            variant="secondary"
            className="min-h-11"
            disabled={pending}
            onClick={() => run(() => refreshPostcardOrderAction(id))}
          >
            {pending ? "Checking…" : checkLabel}
          </Button>
        )}
        {canCancelNow && (
          <Button
            type="button"
            variant="danger"
            className="min-h-11"
            disabled={pending}
            onClick={() => {
              if (confirm(cancelConfirm)) run(() => cancelPostcardOrderAction(id));
            }}
          >
            Cancel this order
          </Button>
        )}
      </div>
      {result &&
        (result.ok ? (
          result.message ? <p className="text-sm text-muted">{result.message}</p> : null
        ) : (
          <p role="alert" className="text-sm text-brand">
            {result.error}
          </p>
        ))}
    </div>
  );
}
