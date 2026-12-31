"use client";

import { useState, useTransition } from "react";
import { Button, Card } from "@/components/ui";
import type { MuseConnection } from "@/lib/types";
import { disconnectMuseAction, makeMuseKeyAction } from "./actions";

/** Copy to the clipboard; false when the browser won't. */
async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

type Note = { tone: "ok" | "bad"; text: string } | null;

const OFFLINE = "Could not reach the app. Check your connection and try again.";

function NoteLine({ note }: { note: Note }) {
  if (!note) return null;
  return note.tone === "ok" ? (
    <p role="status" className="text-sm text-muted">
      {note.text}
    </p>
  ) : (
    <p role="alert" className="text-sm text-brand">
      {note.text}
    </p>
  );
}

/** The key, shown once: selectable, with Copy. It lives in this component's memory only. */
function KeyBox({ value, onCopy }: { value: string; onCopy: () => void }) {
  return (
    <div className="space-y-2 border border-border bg-sand p-3">
      <code className="block select-all font-mono text-sm text-foreground [overflow-wrap:anywhere]">{value}</code>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <Button type="button" variant="secondary" className="min-h-11 w-full sm:w-auto" onClick={onCopy}>
          Copy the key
        </Button>
        <p className="text-xs text-muted">Shown only once. Don&rsquo;t paste it into the chat.</p>
      </div>
    </div>
  );
}

function MessageBox({
  label,
  message,
  open,
  onCopy,
}: {
  label: string;
  message: string;
  open: boolean;
  onCopy: () => void;
}) {
  return (
    <div className="space-y-2">
      <Button type="button" variant="secondary" className="min-h-11 w-full sm:w-auto" onClick={onCopy}>
        {label}
      </Button>
      <details open={open || undefined} className="text-sm">
        <summary className="flex min-h-11 cursor-pointer select-none items-center text-muted hover:text-foreground">
          See the message
        </summary>
        <pre className="mt-1 whitespace-pre-wrap border border-border bg-sand p-3 font-mono text-xs text-foreground [overflow-wrap:anywhere]">
          {message}
        </pre>
      </details>
    </div>
  );
}

export function MuseConnect({
  connection,
  message,
  newKeyMessage,
}: {
  connection: MuseConnection;
  message: string;
  newKeyMessage: string;
}) {
  const [pending, start] = useTransition();
  const [busy, setBusy] = useState<"key" | "disconnect" | null>(null);
  const [key, setKey] = useState<string | null>(null);
  // Where the key was made: the first-time steps stay on screen until reload.
  const [madeFrom, setMadeFrom] = useState<"steps" | "new" | null>(null);
  const [note, setNote] = useState<Note>(null);
  const [showMessage, setShowMessage] = useState(false);

  function makeKey(from: "steps" | "new") {
    if (from === "new" && !confirm("Make a new key? The old key stops working right away, so Muse needs the new one.")) {
      return;
    }
    setNote(null);
    setBusy("key");
    start(async () => {
      try {
        const r = await makeMuseKeyAction();
        if (r.ok) {
          setKey(r.key);
          setMadeFrom(from);
          setNote({ tone: "ok", text: `Key made. It stops working on ${r.endsOn}.` });
        } else {
          setNote({ tone: "bad", text: r.error });
        }
      } catch {
        setNote({ tone: "bad", text: OFFLINE });
      } finally {
        setBusy(null);
      }
    });
  }

  function disconnect() {
    if (!confirm("Disconnect Muse? Its key stops working right away. What Muse already saved stays in the app.")) return;
    setNote(null);
    setBusy("disconnect");
    start(async () => {
      try {
        const r = await disconnectMuseAction();
        if (r.ok) {
          setKey(null);
          setMadeFrom(null);
          setNote({ tone: "ok", text: r.message ?? "Disconnected." });
        } else {
          setNote({ tone: "bad", text: r.error });
        }
      } catch {
        setNote({ tone: "bad", text: OFFLINE });
      } finally {
        setBusy(null);
      }
    });
  }

  async function copyMessage(text: string) {
    if (await copyText(text)) {
      setNote({ tone: "ok", text: "Message copied. Paste it into Muse." });
    } else {
      setShowMessage(true);
      setNote({ tone: "bad", text: "Couldn't copy. Press and hold the message below to copy it instead." });
    }
  }

  async function copyKey() {
    if (!key) return;
    if (await copyText(key)) {
      setNote({ tone: "ok", text: "Key copied. Paste it into Muse's secure key box." });
    } else {
      setNote({ tone: "bad", text: "Couldn't copy. Press and hold the key to copy it instead." });
    }
  }

  const steps = !connection.connected || madeFrom === "steps";
  const privacy = (
    <p className="text-xs text-muted">
      What Muse looks up goes through Meta: names, addresses, phone numbers, emails, birthdays, notes, and pipeline homes
      with prices. Deals and commissions are never included.
    </p>
  );

  if (steps) {
    return (
      <Card className="space-y-4 p-4">
        <h2 className="text-sm font-medium text-foreground">Connect Muse</h2>
        <ol className="space-y-5 text-sm text-foreground">
          <li className="flex gap-3">
            <span className="eyebrow shrink-0 pt-0.5">1</span>
            <p className="min-w-0">
              In Muse, open Settings, then Data controls, and turn off &ldquo;Help improve our AI models&rdquo;.
            </p>
          </li>
          <li className="flex gap-3">
            <span className="eyebrow shrink-0 pt-0.5">2</span>
            <div className="min-w-0 flex-1 space-y-2">
              <p>Copy this message and paste it into Muse.</p>
              <MessageBox label="Copy the message" message={message} open={showMessage} onCopy={() => copyMessage(message)} />
            </div>
          </li>
          <li className="flex gap-3">
            <span className="eyebrow shrink-0 pt-0.5">3</span>
            <div className="min-w-0 flex-1 space-y-2">
              <p>
                When Muse asks for the key, tap Make a key, copy it, and paste it into Muse&rsquo;s secure key box.
              </p>
              {key ? (
                <KeyBox value={key} onCopy={copyKey} />
              ) : (
                <Button type="button" className="min-h-11 w-full sm:w-auto" disabled={pending} onClick={() => makeKey("steps")}>
                  {busy === "key" ? "Making a key…" : "Make a key"}
                </Button>
              )}
            </div>
          </li>
        </ol>
        <NoteLine note={note} />
        {privacy}
      </Card>
    );
  }

  return (
    <Card className="space-y-4 p-4">
      <div className="min-w-0 space-y-1">
        <h2 className="text-sm font-medium text-foreground">Connected</h2>
        <p className="text-sm text-muted">{connection.lastUsed ? `Last used ${connection.lastUsed.replace(/^Today /, "today ")}` : "Not used yet"}</p>
        <p className="text-sm text-muted">
          Key ending in <span className="font-mono">{connection.last4}</span>. It stops working on {connection.endsOn}.
        </p>
        {connection.ending === "soon" && !key && (
          <p className="text-sm text-brand">
            This key stops working on {connection.endsOn}. Make a new key and give it to Muse before then.
          </p>
        )}
        {connection.ending === "expired" && !key && (
          <p className="text-sm text-brand">
            This key stopped working on {connection.endsOn}. Make a new key and give it to Muse.
          </p>
        )}
      </div>

      {key && (
        <div className="space-y-3">
          <p className="text-sm text-foreground">
            Copy this message and paste it into Muse. When Muse asks for the key, copy the key and paste it into
            Muse&rsquo;s secure key box.
          </p>
          <MessageBox
            label="Copy the message"
            message={newKeyMessage}
            open={showMessage}
            onCopy={() => copyMessage(newKeyMessage)}
          />
          <KeyBox value={key} onCopy={copyKey} />
        </div>
      )}

      <div className="flex flex-col gap-2 sm:flex-row">
        <Button
          type="button"
          variant="secondary"
          className="min-h-11 w-full sm:w-auto"
          disabled={pending}
          onClick={() => makeKey("new")}
        >
          {busy === "key" ? "Making a key…" : "New key"}
        </Button>
        <Button type="button" variant="danger" className="min-h-11 w-full sm:w-auto" disabled={pending} onClick={disconnect}>
          {busy === "disconnect" ? "Disconnecting…" : "Disconnect"}
        </Button>
      </div>
      <NoteLine note={note} />
      {privacy}
    </Card>
  );
}
