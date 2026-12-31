"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Badge, Button, Card } from "@/components/ui";
import type { MuseChangeView } from "@/lib/types";
import { undoMuseChangeAction } from "./actions";

function Value({ v }: { v: string | string[] | undefined }) {
  if (v === undefined) return <span className="text-soft">(empty)</span>;
  if (Array.isArray(v)) {
    return (
      <ul className="space-y-0.5">
        {v.map((x, i) => (
          <li key={i} className="[overflow-wrap:anywhere]">
            {x}
          </li>
        ))}
      </ul>
    );
  }
  return <span className="whitespace-pre-line [overflow-wrap:anywhere]">{v}</span>;
}

function question(c: MuseChangeView): string {
  if (c.kind === "add_client") return `Undo this? ${c.title} is removed from Contacts.`;
  if (c.kind === "add_home") return `Undo this? ${c.title} is removed from the pipeline.`;
  // update_client and update_home.
  return "Put the old details back?";
}

function ChangeRow({ c }: { c: MuseChangeView }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  function undo() {
    if (!confirm(question(c))) return;
    setResult(null);
    start(async () => {
      try {
        const r = await undoMuseChangeAction(c.id);
        setResult(r.ok ? { ok: true, text: r.message ?? "Undone." } : { ok: false, text: r.error });
        if (r.ok) router.refresh();
      } catch {
        setResult({ ok: false, text: "Could not reach the app. Check your connection and try again." });
      }
    });
  }

  const isUpdate = c.kind === "update_client" || c.kind === "update_home";
  return (
    <li className={`space-y-2 p-4 ${c.undone ? "opacity-60" : ""}`}>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <Link
            href={c.href}
            className="inline-flex min-h-11 items-center text-sm font-medium text-foreground underline-offset-2 hover:underline [overflow-wrap:anywhere]"
          >
            {c.heading}
          </Link>
          <p className="text-xs text-muted">
            {c.when}
            {c.askedBy ? `, asked by ${c.askedBy}` : ""}
          </p>
        </div>
        {c.undone ? (
          <Badge>Undone</Badge>
        ) : (
          <Button
            type="button"
            variant="secondary"
            className="min-h-11 w-full shrink-0 sm:w-auto"
            disabled={pending}
            onClick={undo}
          >
            {pending ? "Undoing…" : "Undo"}
          </Button>
        )}
      </div>
      {c.fields.length > 0 && (
        <dl className="space-y-2 text-sm">
          {c.fields.map((f, i) => (
            <div key={i} className="grid grid-cols-1 gap-1 sm:grid-cols-[9rem_1fr]">
              <dt className="eyebrow pt-0.5">{f.label}</dt>
              <dd className="min-w-0 text-foreground">
                {isUpdate && f.label !== "Note added" ? (
                  <div className="space-y-1">
                    <div className="flex gap-2">
                      <span className="w-9 shrink-0 text-muted">Was</span>
                      <div className="min-w-0 text-muted">
                        <Value v={f.was} />
                      </div>
                    </div>
                    <div className="flex gap-2">
                      <span className="w-9 shrink-0 text-muted">Now</span>
                      <div className="min-w-0">
                        <Value v={f.now} />
                      </div>
                    </div>
                  </div>
                ) : (
                  <Value v={f.now} />
                )}
              </dd>
            </div>
          ))}
        </dl>
      )}
      {result &&
        (result.ok ? (
          <p role="status" className="text-sm text-muted">
            {result.text}
          </p>
        ) : (
          <p role="alert" className="text-sm text-brand">
            {result.text}
          </p>
        ))}
    </li>
  );
}

export function MuseChanges({ changes, moreHref }: { changes: MuseChangeView[]; moreHref: string | null }) {
  if (changes.length === 0) {
    return (
      <Card className="p-4">
        <p className="text-sm text-muted">Nothing yet. Changes Muse saves show up here.</p>
      </Card>
    );
  }
  return (
    <div className="space-y-2">
      <Card>
        <ul className="divide-y divide-border">
          {changes.map((c) => (
            <ChangeRow key={c.id} c={c} />
          ))}
        </ul>
      </Card>
      {moreHref && (
        <Link
          href={moreHref}
          scroll={false}
          className="inline-flex min-h-11 items-center text-sm text-muted underline-offset-2 hover:text-foreground hover:underline"
        >
          Show older changes
        </Link>
      )}
    </div>
  );
}
