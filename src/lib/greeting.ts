/**
 * The name an automatic email says hello to. Contacts are often couples or
 * families ("Alissa & Anthony Ratliff", "Clayton Family", first name
 * "Daniel Desjardine & Dave"), so the plain first_name field reads wrong in
 * a greeting. Pure: no I/O. Returns "" when there is no usable name, so the
 * caller can pick its own fallback.
 *
 * The result never contains "&", "/" or "+": joiners become "and".
 */

type NameParts = {
  display_name?: string | null;
  first_name?: string | null;
  last_name?: string | null;
};

// "&", "/", "+" anywhere, or "and" as a whole word (so "Sandy Anderson" stays whole).
const JOINER = /\s*(?:&|\/|\+|\band\b)\s*/i;

function clean(s: string | null | undefined): string {
  return String(s ?? "").replace(/\s+/g, " ").trim();
}

function words(s: string): string[] {
  return s.split(" ").filter(Boolean);
}

function joinNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

export function greetingName(c: NameParts): string {
  const display = clean(c.display_name);
  const first = clean(c.first_name);
  const last = clean(c.last_name);

  // a. "A & B Smith", "A/B", "A and B", "Marisa & Family"
  if (JOINER.test(display)) {
    const names = display
      .split(new RegExp(JOINER.source, "gi"))
      .map((p) => clean(p))
      .filter(Boolean)
      .map((p) => (p.toLowerCase() === "family" ? "family" : words(p)[0]));
    if (names.length) return joinNames(names);
  }

  // b. first "Clayton", last "Family"
  if (first && last.toLowerCase() === "family") return `${first} family`;

  // c. first name set
  if (first) {
    if (JOINER.test(first)) return words(display)[0] || words(first.split(JOINER)[0])[0] || "";
    return words(first).slice(0, 2).join(" ");
  }

  // d. display name only
  if (!display) return "";
  if (/\sfamily$/i.test(display)) return display.replace(/family$/i, "family");
  return words(display)[0];
}

// The values a newsletter fills its {display_name}, {first_name} and
// {last_name} tokens with. {first_name} gets the greeting name, so couples
// and families read naturally; "there" when there is no usable name.
export function newsletterNames(c: NameParts): {
  display_name: string;
  first_name: string;
  last_name: string;
} {
  return {
    display_name: clean(c.display_name),
    first_name: greetingName(c) || "there",
    last_name: clean(c.last_name),
  };
}

// "{first_name} {last_name}" means the full name. With the greeting name in
// {first_name} it would read "Clayton family Family" or "David and Shannon
// & Shannon Gale", so the pair becomes {display_name}. Token forms match
// renderTemplate in resend.ts: single or double braces, optional inner
// spaces, any letter case. Everything else stays exactly as it was.
const FIRST_THEN_LAST =
  /\{\{?\s*first_name\s*\}?\}(?:\s|&nbsp;)+\{\{?\s*last_name\s*\}?\}/gi;

export function joinNameTokens(template: string): string {
  return template.replace(FIRST_THEN_LAST, "{display_name}");
}
