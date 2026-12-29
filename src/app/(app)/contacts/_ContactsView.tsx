"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Mic, UserPlus, Phone } from "lucide-react";
import { PageHeader, LinkButton, Card, Badge, EmptyState, Button } from "@/components/ui";
import SearchField from "@/components/SearchField";
import LinkPending from "@/components/LinkPending";
import { formatRole } from "@/lib/format";
import { telHref } from "@/lib/phone";
import { useUrlQuery } from "@/lib/use-url-query";
import type { Contact, Tag } from "@/lib/types";

export type ContactRow = Pick<
  Contact,
  "id" | "display_name" | "role" | "street" | "city" | "state" | "zip" | "emails" | "phones"
>;
type RoleFilter = "" | "buyer" | "seller";

const selectClass =
  "h-11 min-w-0 flex-1 sm:flex-none sm:w-48 border border-border px-3 text-base sm:text-sm text-foreground bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand";

const cityKey = (c: string | null | undefined) => (c ?? "").trim().toLowerCase();

export default function ContactsView({
  contacts,
  tags,
  links,
}: {
  contacts: ContactRow[];
  tags: Pick<Tag, "id" | "name" | "color">[];
  links: { contact_id: string; tag_id: string }[];
}) {
  const params = useSearchParams();

  const tagsByContact = useMemo(() => {
    const byId = new Map(tags.map((t) => [t.id, t]));
    const map = new Map<string, Pick<Tag, "id" | "name" | "color">[]>();
    for (const l of links) {
      const t = byId.get(l.tag_id);
      if (!t) continue;
      const arr = map.get(l.contact_id) ?? [];
      arr.push(t);
      map.set(l.contact_id, arr);
    }
    return map;
  }, [tags, links]);

  const cities = useMemo(() => {
    const seen = new Map<string, string>();
    for (const c of contacts) {
      const key = cityKey(c.city);
      if (key && !seen.has(key)) seen.set(key, c.city!.trim());
    }
    return [...seen.entries()]
      .map(([key, label]) => ({ key, label }))
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [contacts]);

  const tagsInUse = useMemo(() => {
    const ids = new Set<string>();
    const contactIds = new Set(contacts.map((c) => c.id));
    for (const l of links) if (contactIds.has(l.contact_id)) ids.add(l.tag_id);
    return tags.filter((t) => ids.has(t.id));
  }, [contacts, tags, links]);

  const [q, setQ] = useState(() => params.get("q") ?? "");
  const [role, setRole] = useState<RoleFilter>(() => {
    const r = params.get("role");
    return r === "buyer" || r === "seller" ? r : "";
  });
  const [city, setCity] = useState(() => {
    const key = cityKey(params.get("city"));
    return cities.some((c) => c.key === key) ? key : "";
  });
  const [tag, setTag] = useState(() => {
    const t = params.get("tag") ?? "";
    return tagsInUse.some((x) => x.id === t) ? t : "";
  });

  const queryString = useMemo(() => {
    const next = new URLSearchParams();
    if (q) next.set("q", q);
    if (role) next.set("role", role);
    if (city) next.set("city", cities.find((c) => c.key === city)?.label ?? city);
    if (tag) next.set("tag", tag);
    return next.toString();
  }, [q, role, city, tag, cities]);
  useUrlQuery(queryString);

  const searchable = useMemo(
    () =>
      contacts.map((c) => ({
        hay: [c.display_name, c.street, c.city, c.zip, ...(c.emails || [])]
          .filter(Boolean)
          .join(" ")
          .toLowerCase(),
        phoneDigits: (c.phones || []).map((p) => p.replace(/\D/g, "")),
      })),
    [contacts]
  );

  const rows = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const qDigits = q.replace(/\D/g, "");
    return contacts.filter((c, i) => {
      if (role === "buyer" && c.role !== "buyer" && c.role !== "both") return false;
      if (role === "seller" && c.role !== "seller" && c.role !== "both") return false;
      if (city && cityKey(c.city) !== city) return false;
      if (tag && !(tagsByContact.get(c.id) ?? []).some((t) => t.id === tag)) return false;
      if (words.length === 0) return true;
      const s = searchable[i];
      if (words.every((w) => s.hay.includes(w))) return true;
      return qDigits.length >= 3 && s.phoneDigits.some((d) => d.includes(qDigits));
    });
  }, [contacts, searchable, tagsByContact, q, role, city, tag]);

  const filtered = Boolean(q.trim() || role || city || tag);
  const total = contacts.length;
  const subtitle = filtered
    ? `${rows.length} of ${total} contacts`
    : `${total} ${total === 1 ? "contact" : "contacts"}`;

  const clearAll = () => {
    setQ("");
    setRole("");
    setCity("");
    setTag("");
  };

  const roleOptions: { value: RoleFilter; label: string }[] = [
    { value: "", label: "All" },
    { value: "buyer", label: "Buyers" },
    { value: "seller", label: "Sellers" },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Contacts"
        subtitle={subtitle}
        actions={
          <>
            <LinkButton href="/contacts/dictate" variant="secondary">
              <Mic size={14} /> Dictate
            </LinkButton>
            <LinkButton href="/contacts/new">
              <UserPlus size={14} /> New contact
            </LinkButton>
          </>
        }
      />

      <div className="space-y-3">
        <SearchField
          value={q}
          onChange={setQ}
          placeholder="Name, phone, email or address"
          label="Search contacts"
        />
        <div className="flex flex-wrap gap-2">
          <div
            role="group"
            aria-label="Role"
            className="flex w-full sm:w-auto border border-border-strong divide-x divide-border-strong"
          >
            {roleOptions.map((o) => (
              <button
                key={o.value || "all"}
                type="button"
                aria-pressed={role === o.value}
                onClick={() => setRole(o.value)}
                className={`h-11 flex-1 sm:flex-none px-4 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand ${
                  role === o.value
                    ? "bg-foreground text-background"
                    : "bg-surface text-foreground hover:bg-sand"
                }`}
              >
                {o.label}
              </button>
            ))}
          </div>
          <select
            aria-label="City"
            value={city}
            onChange={(e) => setCity(e.target.value)}
            className={selectClass}
          >
            <option value="">All cities</option>
            {cities.map((c) => (
              <option key={c.key} value={c.key}>
                {c.label}
              </option>
            ))}
          </select>
          {tagsInUse.length > 0 && (
            <select
              aria-label="Tag"
              value={tag}
              onChange={(e) => setTag(e.target.value)}
              className={selectClass}
            >
              <option value="">All tags</option>
              {tagsInUse.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      {rows.length === 0 ? (
        <EmptyState
          title="No contacts match"
          action={
            <Button type="button" variant="secondary" onClick={clearAll} className="min-h-11">
              Clear filters
            </Button>
          }
        />
      ) : (
        <Card className="divide-y divide-border">
          {rows.map((c) => {
            const ctags = tagsByContact.get(c.id) ?? [];
            const tel = telHref(c.phones?.[0]);
            const meta = [
              [c.city, c.state].filter(Boolean).join(", "),
              c.phones?.[0] || c.emails?.[0],
            ]
              .filter(Boolean)
              .join(" · ");
            return (
              <div
                key={c.id}
                className="flex [content-visibility:auto] [contain-intrinsic-size:auto_76px]"
              >
                <Link
                  href={`/contacts/${c.id}`}
                  prefetch={false}
                  className="relative flex-1 min-w-0 p-4 hover:bg-sand active:bg-sand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand"
                >
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-medium text-foreground min-w-0 [overflow-wrap:anywhere]">
                      {c.display_name}
                    </span>
                    {c.role && (
                      <Badge tone={c.role} className="shrink-0 whitespace-nowrap">
                        {formatRole(c.role)}
                      </Badge>
                    )}
                    {ctags.map((t) => (
                      <Badge key={t.id} tone="planned" className="shrink-0 whitespace-nowrap">
                        {t.name}
                      </Badge>
                    ))}
                  </div>
                  {meta && (
                    <div className="mt-0.5 text-sm text-muted min-w-0 [overflow-wrap:anywhere]">
                      {meta}
                    </div>
                  )}
                  <LinkPending />
                </Link>
                {tel && (
                  <a
                    href={tel}
                    aria-label={`Call ${c.display_name}`}
                    className="w-12 min-h-12 shrink-0 self-stretch inline-flex items-center justify-center border-l border-border text-foreground hover:bg-sand active:bg-sand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand"
                  >
                    <Phone size={18} />
                  </a>
                )}
              </div>
            );
          })}
        </Card>
      )}
    </div>
  );
}
