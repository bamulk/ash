function dialable(phone: string | null | undefined): string | null {
  const digits = (phone ?? "").replace(/\D/g, "");
  if (digits.length < 7) return null;
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith("1")) return `+${digits}`;
  return digits;
}

export function telHref(phone: string | null | undefined): string | null {
  const n = dialable(phone);
  return n ? `tel:${n}` : null;
}

export function smsHref(phone: string | null | undefined): string | null {
  const n = dialable(phone);
  return n ? `sms:${n}` : null;
}
