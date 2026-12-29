"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import { create as createQr } from "qrcode";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui";
import {
  BACK_LAYOUT,
  BLEED_IN,
  DPI,
  QR_GAP_IN,
  SAFE_IN,
  SIZES,
  fitMessage,
  type OrderableSize,
} from "@/lib/postcards";

type Phase = "idle" | "working" | "failed" | "done";
const INK = "#1c1b19";

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("unreadable"));
    img.src = url;
  });
}

/** Crops to the exact print size with bleed, fills white behind, centred. */
async function cropToSize(file: File, size: OrderableSize): Promise<{ blob: Blob; sourceWidth: number }> {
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

/** Dashed safe-area guide: bleed plus a quarter inch in from every edge. */
function guideInset(size: OrderableSize) {
  const s = SIZES[size];
  const wIn = s.widthIn + 2 * BLEED_IN;
  const hIn = s.heightIn + 2 * BLEED_IN;
  const edge = BLEED_IN + SAFE_IN;
  return {
    left: `${(edge / wIn) * 100}%`,
    right: `${(edge / wIn) * 100}%`,
    top: `${(edge / hIn) * 100}%`,
    bottom: `${(edge / hIn) * 100}%`,
  };
}

export function FrontArt({
  size,
  initialUrl,
  onChange,
}: {
  size: OrderableSize;
  /** A picture already uploaded for this size, from an earlier order. */
  initialUrl: string | null;
  /** Public URL of the uploaded picture, or null while there is none for this size. */
  onChange: (url: string | null) => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [phase, setPhase] = useState<Phase>(initialUrl ? "done" : "idle");
  const [error, setError] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(initialUrl);
  const [smallSource, setSmallSource] = useState(false);
  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  });
  const shownRef = useRef<string | null>(null);
  const show = (url: string | null) => {
    if (shownRef.current) URL.revokeObjectURL(shownRef.current);
    shownRef.current = url && url.startsWith("blob:") ? url : null;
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
      setSmallSource(cropped.sourceWidth < 1500);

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
          accept="image/jpeg,image/png"
          className="block w-full min-w-0 text-base text-foreground file:mr-3 file:min-h-11 file:border file:border-border-strong file:bg-surface file:px-4 file:text-sm file:text-foreground"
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
            style={guideInset(size)}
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

export type ReturnAddress = { name: string; street: string; city: string; state: string; zip: string } | null;

async function drawBack(
  canvas: HTMLCanvasElement,
  args: { size: OrderableSize; message: string; qrUrl: string; returnAddress: ReturnAddress }
): Promise<boolean> {
  const { width: W, height: H } = SIZES[args.size];
  const L = BACK_LAYOUT[args.size];
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) return false;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, W, H);

  await document.fonts.ready;
  const family = getComputedStyle(document.body).fontFamily || "sans-serif";
  const px = (inches: number) => (BLEED_IN + inches) * DPI;
  const font = (sizeIn: number) => `${sizeIn * DPI}px ${family}`;
  ctx.fillStyle = INK;
  ctx.textBaseline = "top";

  const r = args.returnAddress;
  if (r) {
    ctx.font = font(L.returnSize);
    const lines = [r.name, r.street, `${r.city}, ${r.state} ${r.zip}`];
    lines.forEach((line, i) => ctx.fillText(line, px(L.returnX), px(L.returnY + i * L.returnSize * 1.25)));
  }

  const qr = args.qrUrl.trim();
  const messageBottom = qr ? L.colY1 - L.qrSize - QR_GAP_IN : L.colY1;
  const fit = fitMessage(
    args.message,
    { width: L.colX1 - L.colX0, height: messageBottom - L.colY0 },
    (text, sizeIn) => {
      ctx.font = font(sizeIn);
      return ctx.measureText(text).width / DPI;
    }
  );
  if (fit.ok) {
    ctx.font = font(fit.size);
    fit.lines.forEach((line, i) => ctx.fillText(line, px(L.colX0), px(L.colY0 + i * fit.lineHeight)));
  }

  if (qr) {
    const code = createQr(qr, { errorCorrectionLevel: "M" });
    const n = code.modules.size;
    const total = n + 8; // 4-module quiet zone on every side
    const sidePx = L.qrSize * DPI;
    const cell = sidePx / total;
    const x0 = px(L.colX0);
    const y0 = px(L.colY1 - L.qrSize);
    for (let row = 0; row < n; row++) {
      for (let col = 0; col < n; col++) {
        if (code.modules.get(row, col)) {
          // Rounded outward so neighbouring squares leave no hairline gaps.
          const x = Math.floor(x0 + (col + 4) * cell);
          const y = Math.floor(y0 + (row + 4) * cell);
          ctx.fillRect(x, y, Math.ceil(x0 + (col + 5) * cell) - x, Math.ceil(y0 + (row + 5) * cell) - y);
        }
      }
    }
  }
  return fit.ok;
}

/** The back of the card, drawn live. `onState(null)` while drawing, then whether the message fits. */
export function BackArt({
  canvasRef,
  size,
  message,
  qrUrl,
  returnAddress,
  onState,
}: {
  canvasRef: RefObject<HTMLCanvasElement | null>;
  size: OrderableSize;
  message: string;
  qrUrl: string;
  returnAddress: ReturnAddress;
  onState: (fits: boolean | null) => void;
}) {
  const [fits, setFits] = useState<boolean | null>(null);
  const [failed, setFailed] = useState(false);
  const onStateRef = useRef(onState);
  useEffect(() => {
    onStateRef.current = onState;
  });
  const rName = returnAddress?.name ?? "";
  const rStreet = returnAddress?.street ?? "";
  const rCity = returnAddress?.city ?? "";
  const rState = returnAddress?.state ?? "";
  const rZip = returnAddress?.zip ?? "";

  useEffect(() => {
    let cancelled = false;
    onStateRef.current(null);
    const t = setTimeout(async () => {
      const canvas = canvasRef.current;
      if (!canvas || cancelled) return;
      let ok = false;
      let broke = false;
      try {
        ok = await drawBack(canvas, {
          size,
          message,
          qrUrl,
          returnAddress: rName ? { name: rName, street: rStreet, city: rCity, state: rState, zip: rZip } : null,
        });
      } catch {
        broke = true;
      }
      if (cancelled) return;
      setFailed(broke);
      setFits(broke ? null : ok);
      onStateRef.current(broke ? false : ok);
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [canvasRef, size, message, qrUrl, rName, rStreet, rCity, rState, rZip]);

  const s = SIZES[size];
  const L = BACK_LAYOUT[size];
  const wIn = s.widthIn + 2 * BLEED_IN;
  const hIn = s.heightIn + 2 * BLEED_IN;
  const labelLeft = ((BLEED_IN + L.colX1 + 0.2) / wIn) * 100;

  return (
    <div className="space-y-2">
      <div className="relative w-full max-w-xl border border-border bg-surface" style={{ aspectRatio: `${s.width} / ${s.height}` }}>
        <canvas ref={canvasRef} aria-label="Back of the card" className="absolute inset-0 h-full w-full" />
        <div
          aria-hidden
          className="pointer-events-none absolute flex items-center justify-center p-2 text-center text-xs text-soft"
          style={{ left: `${labelLeft}%`, right: `${((BLEED_IN + 0.2) / wIn) * 100}%`, top: `${((BLEED_IN + 1) / hIn) * 100}%`, bottom: `${((BLEED_IN + 0.3) / hIn) * 100}%` }}
        >
          Click2Mail prints the address and postage here
        </div>
      </div>
      {fits === false && !failed && (
        <p role="alert" className="text-sm text-brand">
          This message is too long for the card. Shorten it.
        </p>
      )}
      {failed && (
        <p role="alert" className="text-sm text-brand">
          The back of the card could not be drawn. Check the QR code link, or reload the page.
        </p>
      )}
    </div>
  );
}
