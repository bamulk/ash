"use client";

import { useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui";
import { SIZES, type PostcardSize } from "@/lib/postcards";

type Phase = "idle" | "working" | "failed" | "done";

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("unreadable"));
    img.src = url;
  });
}

/** Crops to the exact print size, fills white behind, centred. */
async function cropToSize(file: File, size: PostcardSize): Promise<{ blob: Blob; sourceWidth: number }> {
  const { width: W, height: H } = SIZES[size];
  const src = URL.createObjectURL(file);
  try {
    const img = await loadImage(src);
    const canvas = document.createElement("canvas");
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("no canvas");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, W, H);
    const scale = Math.max(W / img.naturalWidth, H / img.naturalHeight);
    const dw = img.naturalWidth * scale;
    const dh = img.naturalHeight * scale;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, (W - dw) / 2, (H - dh) / 2, dw, dh);
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", 0.9));
    if (!blob) throw new Error("no blob");
    return { blob, sourceWidth: img.naturalWidth };
  } finally {
    URL.revokeObjectURL(src);
  }
}

export default function FrontImage({
  size,
  onChange,
}: {
  size: PostcardSize;
  /** Public URL of the uploaded picture, or null while there is none for this size. */
  onChange: (url: string | null) => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [phase, setPhase] = useState<Phase>("idle");
  const [error, setError] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [smallSource, setSmallSource] = useState(false);
  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  });
  const shownRef = useRef<string | null>(null);
  const show = (url: string | null) => {
    if (shownRef.current) URL.revokeObjectURL(shownRef.current);
    shownRef.current = url;
    setPreviewUrl(url);
  };
  useEffect(
    () => () => {
      if (shownRef.current) URL.revokeObjectURL(shownRef.current);
    },
    []
  );

  useEffect(() => {
    if (!file) return;
    let cancelled = false;

    (async () => {
      await Promise.resolve();
      if (cancelled) return;
      setPhase("working");
      setError(null);
      onChangeRef.current(null);
      let cropped: { blob: Blob; sourceWidth: number };
      try {
        cropped = await cropToSize(file, size);
      } catch {
        if (cancelled) return;
        setPhase("failed");
        setError("That picture could not be opened. Try a JPEG or PNG photo.");
        return;
      }
      if (cancelled) return;
      show(URL.createObjectURL(cropped.blob));
      setSmallSource(cropped.sourceWidth < 1200);

      const path = `${crypto.randomUUID()}.jpg`;
      const supabase = createClient();
      const { error: upErr } = await supabase.storage
        .from("postcards")
        .upload(path, cropped.blob, { contentType: "image/jpeg", upsert: false });
      if (cancelled) return;
      if (upErr) {
        setPhase("failed");
        setError("The picture did not upload. Check your connection and try again.");
        return;
      }
      const { data } = supabase.storage.from("postcards").getPublicUrl(path);
      setPhase("done");
      onChangeRef.current(data.publicUrl);
    })();

    return () => {
      cancelled = true;
    };
  }, [file, size, attempt]);

  const { width, height } = SIZES[size];

  return (
    <div className="space-y-3">
      <label className="block">
        <span className="eyebrow block mb-1.5">Picture</span>
        <input
          type="file"
          accept="image/*"
          className="block w-full text-base text-foreground file:mr-3 file:min-h-11 file:border file:border-border-strong file:bg-surface file:px-4 file:text-sm file:text-foreground"
          onChange={(e) => {
            const f = e.target.files?.[0] ?? null;
            setFile(f);
            if (!f) {
              setPhase("idle");
              show(null);
              onChange(null);
            }
          }}
        />
      </label>

      {previewUrl && (
        <div
          className="relative w-full max-w-xl border border-border bg-surface"
          style={{ aspectRatio: `${width} / ${height}` }}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={previewUrl} alt="Front of the card" className="absolute inset-0 h-full w-full" />
          <div
            aria-hidden
            className="pointer-events-none absolute border border-dashed border-foreground/70"
            style={{ inset: "4%" }}
          />
        </div>
      )}
      {previewUrl && (
        <p className="text-sm text-muted">Keep words inside the dashed line. The edges get trimmed.</p>
      )}
      {smallSource && previewUrl && (
        <p className="text-sm text-brand">
          This picture is small, so the card may print blurry. A larger photo will look sharper.
        </p>
      )}

      {phase === "working" && <p className="text-sm text-muted">Uploading the picture…</p>}
      {phase === "done" && <p className="text-sm text-muted">Picture ready.</p>}
      {phase === "failed" && (
        <div className="space-y-2">
          <p role="alert" className="text-sm text-brand">
            {error}
          </p>
          {file && (
            <Button type="button" variant="secondary" className="min-h-11" onClick={() => setAttempt((n) => n + 1)}>
              Try again
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
