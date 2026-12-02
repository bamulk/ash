export type MatchContact = {
  id: string;
  display_name: string;
  emails: string[] | null;
  phones: string[] | null;
  street: string | null;
};

export type DuplicateMatch = { reasons: string[]; score: number };

const NAME_STOPWORDS = new Set(["and", "the", "trust", "estate", "family"]);

function emailSet(list: string[] | null): Set<string> {
  return new Set((list ?? []).map((e) => e.trim().toLowerCase()).filter(Boolean));
}

function phoneSet(list: string[] | null): Set<string> {
  return new Set(
    (list ?? [])
      .map((p) => p.replace(/\D/g, "").slice(-10))
      .filter((p) => p.length >= 7)
  );
}

function normStreet(s: string | null): string {
  return (s ?? "").toLowerCase().replace(/[.,#]/g, "").replace(/\s+/g, " ").trim();
}

function nameTokens(name: string): string[] {
  return name
    .toLowerCase()
    .replace(/[^a-z]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length >= 3 && !NAME_STOPWORDS.has(t));
}

function overlaps(a: Set<string>, b: Set<string>): boolean {
  for (const v of a) if (b.has(v)) return true;
  return false;
}

export function duplicateMatch(a: MatchContact, b: MatchContact): DuplicateMatch {
  const reasons: string[] = [];
  let score = 0;

  if (overlaps(emailSet(a.emails), emailSet(b.emails))) {
    reasons.push("Same email");
    score += 4;
  }
  if (overlaps(phoneSet(a.phones), phoneSet(b.phones))) {
    reasons.push("Same phone");
    score += 4;
  }
  const sa = normStreet(a.street);
  if (sa && sa === normStreet(b.street)) {
    reasons.push("Same street address");
    score += 3;
  }
  const ta = nameTokens(a.display_name);
  const tb = nameTokens(b.display_name);
  if (
    ta.length > 0 &&
    tb.length > 0 &&
    (tb.includes(ta[ta.length - 1]) || ta.includes(tb[tb.length - 1]))
  ) {
    reasons.push("Same last name");
    score += 1;
  }

  return { reasons, score };
}
