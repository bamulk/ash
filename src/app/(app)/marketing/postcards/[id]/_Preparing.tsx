"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui";
import { advancePostcardOrderAction } from "../actions";

const POLL_MS = 3000;
const AFTER_ERROR_MS = 10_000;
const SLOW_MS = 4 * 60 * 1000;
const GIVE_UP_MS = 10 * 60 * 1000;

export default function Preparing({ id }: { id: string }) {
  const router = useRouter();
  const [step, setStep] = useState("Getting started");
  const [note, setNote] = useState<string | null>(null);
  const [slow, setSlow] = useState(false);
  const [stopped, setStopped] = useState(false);
  const [round, setRound] = useState(0);

  useEffect(() => {
    let done = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const started = Date.now();

    // One call at a time: the next one is only planned after this one answers.
    function plan(ms: number) {
      if (done) return;
      if (Date.now() - started > GIVE_UP_MS) {
        done = true;
        setStopped(true);
        return;
      }
      timer = setTimeout(tick, ms);
    }

    async function tick() {
      timer = null;
      if (done) return;
      if (document.visibilityState !== "visible") {
        plan(POLL_MS);
        return;
      }
      let wait = POLL_MS;
      try {
        const r = await advancePostcardOrderAction(id);
        if (done) return;
        if (r.state === "working") {
          setStep(r.step);
          setNote(r.error ?? null);
          if (r.error) wait = AFTER_ERROR_MS;
        } else {
          done = true;
          router.refresh();
          return;
        }
      } catch {
        if (done) return;
        setNote("Could not reach the app. Trying again.");
        wait = AFTER_ERROR_MS;
      }
      setSlow(Date.now() - started > SLOW_MS);
      plan(wait);
    }

    void tick();
    return () => {
      done = true;
      if (timer) clearTimeout(timer);
    };
  }, [id, router, round]);

  if (stopped) {
    return (
      <div className="space-y-3 border border-border bg-surface p-4" aria-live="polite">
        <p className="text-sm text-foreground">Click2Mail has not finished yet. Nothing is ordered.</p>
        <Button
          type="button"
          variant="secondary"
          className="min-h-11 w-full sm:w-auto"
          onClick={() => {
            setStopped(false);
            setSlow(false);
            setNote(null);
            setRound((n) => n + 1);
          }}
        >
          Try again
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-2 border border-border bg-surface p-4" aria-live="polite">
      <p className="text-sm text-foreground">Getting the exact price and a proof from Click2Mail. Nothing is ordered yet.</p>
      <p className="text-sm text-muted">{step}…</p>
      {note && <p className="text-sm text-muted">{note}</p>}
      {slow && <p className="text-sm text-foreground">This is taking longer than usual. You can leave and come back.</p>}
    </div>
  );
}
