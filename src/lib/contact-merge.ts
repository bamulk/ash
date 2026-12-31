// What the client form writes, so a page opened before Muse (or the other
// person) saved something never wipes that out on Save. Pure.
//
//   base    = the values the page was rendered with
//   form    = contactFields(formData)
//   current = the row as it is now
//
// Only the columns the form changed from base are written. null and "" count
// as equal, and text is compared after CRLF -> LF and trimming.

export type ContactEditFields = {
  first_name: string;
  last_name: string;
  display_name: string;
  emails: string[];
  phones: string[];
  street: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  role: string | null;
  birthday: string | null;
  notes: string | null;
};

export const CONTACT_EDIT_COLUMNS =
  "first_name, last_name, display_name, emails, phones, street, city, state, zip, role, birthday, notes";

const PLAIN = ["first_name", "last_name", "display_name", "street", "city", "state", "zip", "role", "birthday"] as const;

function norm(v: unknown): string {
  return v == null ? "" : String(v).replace(/\r\n?/g, "\n").trim();
}

function sameText(a: unknown, b: unknown): boolean {
  return norm(a) === norm(b);
}

const emailKey = (e: string) => norm(e).toLowerCase();
function phoneKey(p: string): string {
  const d = p.replace(/\D/g, "");
  return d.length === 11 && d.startsWith("1") ? d.slice(1) : d || norm(p);
}

function sameList(a: string[] | null | undefined, b: string[] | null | undefined): boolean {
  const x = (a ?? []).map(norm).filter(Boolean);
  const y = (b ?? []).map(norm).filter(Boolean);
  return x.length === y.length && x.every((v, i) => v === y[i]);
}

function mergeList(
  base: string[],
  form: string[],
  current: string[],
  key: (s: string) => string,
): string[] {
  const has = (list: string[], v: string) => list.some((x) => key(x) === key(v));
  const removed = base.filter((b) => !has(form, b));
  const added = form.filter((f) => !has(base, f));
  const out: string[] = [];
  for (const v of current) if (!has(removed, v) && !has(out, v)) out.push(v);
  for (const v of added) if (!has(out, v)) out.push(v);
  return out;
}

export function mergeContactEdit(
  base: ContactEditFields,
  form: ContactEditFields,
  current: ContactEditFields,
): Partial<ContactEditFields> {
  const out: Partial<ContactEditFields> = {};

  for (const k of PLAIN) {
    if (!sameText(form[k], base[k])) (out as Record<string, unknown>)[k] = form[k];
  }

  for (const k of ["emails", "phones"] as const) {
    if (sameList(form[k], base[k])) continue;
    const cur = current[k] ?? [];
    out[k] = sameList(cur, base[k])
      ? form[k]
      : mergeList(base[k] ?? [], form[k] ?? [], cur, k === "emails" ? emailKey : phoneKey);
  }

  if (!sameText(form.notes, base.notes)) {
    const b = norm(base.notes);
    const c = norm(current.notes);
    if (c === b) {
      out.notes = form.notes;
    } else if (c.startsWith(b)) {
      // Keep what was added since the page was opened (a Muse note).
      const since = c.slice(b.length).trim();
      out.notes = [norm(form.notes), since].filter(Boolean).join("\n\n") || null;
    } else {
      out.notes = form.notes;
    }
  }

  return out;
}
