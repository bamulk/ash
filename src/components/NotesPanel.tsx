"use client";

import { useEffect, useRef, useState } from "react";
import { Card } from "@/components/ui";

/**
 * The Notes box. It posts notes_base, the saved text the typing started
 * from, so the action can keep a note added since (by Muse). An action may
 * answer { notes }: the notes as saved, shown when nothing was typed
 * meanwhile. One that answers nothing (the buyer page) works as before.
 */
export default function NotesPanel({
  initialNotes,
  action,
}: {
  initialNotes: string;
  action: (formData: FormData) => void | Promise<void | { notes: string }>;
}) {
  const [notes, setNotes] = useState(initialNotes);
  const [savedNotes, setSavedNotes] = useState(initialNotes);
  const [prevInitial, setPrevInitial] = useState(initialNotes);
  const dirty = notes !== savedNotes;

  // New notes from the page (a refresh) show when nothing is unsaved.
  if (initialNotes !== prevInitial) {
    setPrevInitial(initialNotes);
    if (!dirty) {
      setNotes(initialNotes);
      setSavedNotes(initialNotes);
    }
  }

  // The text in the box now, for after a save finishes.
  const latest = useRef(notes);
  useEffect(() => {
    latest.current = notes;
  }, [notes]);

  return (
    <Card className="p-0 overflow-hidden">
      <div className="flex items-baseline justify-between px-4 py-3 border-b border-border-strong">
        <h2 className="text-sm uppercase tracking-widest text-muted">Notes</h2>
        {dirty && (
          <span className="text-xs text-muted">unsaved</span>
        )}
      </div>
      <form
        action={async (formData) => {
          const submitted = notes;
          const result = await action(formData);
          if (latest.current === submitted && result && typeof result.notes === "string") {
            latest.current = result.notes;
            setNotes(result.notes);
            setSavedNotes(result.notes);
          } else {
            setSavedNotes(submitted);
          }
        }}
        className="p-4 space-y-3"
      >
        <input type="hidden" name="notes_base" value={savedNotes} />
        <textarea
          name="notes"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          rows={6}
          placeholder="Prep notes, seller preferences, showing feedback, anything worth remembering…"
          className="w-full border border-border px-3 py-2 text-sm text-foreground bg-surface resize-y"
        />
        <div className="flex justify-end">
          <button
            type="submit"
            disabled={!dirty}
            className="text-sm px-4 py-2 bg-foreground text-background hover:bg-brand hover:text-brand-ink disabled:opacity-40 disabled:cursor-not-allowed"
          >
            Save notes
          </button>
        </div>
      </form>
    </Card>
  );
}
