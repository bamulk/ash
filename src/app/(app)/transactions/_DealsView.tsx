"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Plus, Clock } from "lucide-react";
import { PageHeader, LinkButton, Card, Badge, EmptyState, Button } from "@/components/ui";
import SearchField from "@/components/SearchField";
import LinkPending from "@/components/LinkPending";
import { formatCurrency, formatDate, formatRole } from "@/lib/format";
import type { Transaction } from "@/lib/types";
import { useUrlQuery } from "@/lib/use-url-query";

export type DealRow = Pick<
  Transaction,
  | "id"
  | "client_name"
  | "address"
  | "closed_date"
  | "target_coe_date"
  | "status"
  | "deal_type"
  | "sold_price"
  | "gci"
  | "agent_share"
>;

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <Card className="p-3 sm:p-4 min-w-0">
      <div className="text-xs text-muted">{label}</div>
      <div className="text-lg sm:text-xl font-semibold mt-1 tabular-nums [overflow-wrap:anywhere]">
        {value}
      </div>
    </Card>
  );
}

function matches(t: DealRow, words: string[]) {
  if (words.length === 0) return true;
  const hay = `${t.client_name ?? ""} ${t.address ?? ""}`.toLowerCase();
  return words.every((w) => hay.includes(w));
}

const thClass = "p-3 font-medium";
const rowLinkClass =
  "relative block p-4 hover:bg-sand active:bg-sand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand";

export default function DealsView({ deals }: { deals: DealRow[] }) {
  const params = useSearchParams();

  const inEscrowAll = useMemo(
    () =>
      deals
        .filter((t) => t.status === "in_escrow")
        .sort((a, b) => (a.target_coe_date || "").localeCompare(b.target_coe_date || "")),
    [deals]
  );
  const closed = useMemo(() => deals.filter((t) => t.status === "closed"), [deals]);
  const years = useMemo(
    () =>
      ([...new Set(closed.map((t) => t.closed_date?.slice(0, 4)).filter(Boolean))] as string[])
        .sort()
        .reverse(),
    [closed]
  );
  const defaultYear = years[0] || "all";

  const [q, setQ] = useState(() => params.get("q") ?? "");
  const [year, setYear] = useState(() => {
    const y = params.get("year");
    if (y === null) return defaultYear;
    if (y === "" || y === "all") return "all";
    return years.includes(y) ? y : defaultYear;
  });

  const queryString = useMemo(() => {
    const next = new URLSearchParams();
    if (q) next.set("q", q);
    if (year !== defaultYear) next.set("year", year);
    return next.toString();
  }, [q, year, defaultYear]);
  useUrlQuery(queryString);

  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const searching = words.length > 0;

  const inEscrow = searching ? inEscrowAll.filter((t) => matches(t, words)) : inEscrowAll;
  const rows = searching
    ? closed.filter((t) => matches(t, words))
    : year !== "all"
      ? closed.filter((t) => t.closed_date?.startsWith(year))
      : closed;

  const sum = (f: (t: DealRow) => number | null) =>
    rows.reduce((acc, t) => acc + (f(t) || 0), 0);
  const volume = sum((t) => t.sold_price);
  const gci = sum((t) => t.gci);
  const net = sum((t) => t.agent_share);

  const matchCount = rows.length + inEscrow.length;
  const subtitle = searching
    ? `${matchCount} ${matchCount === 1 ? "deal matches" : "deals match"}`
    : `${rows.length} closed ${year !== "all" ? `in ${year}` : "total"}${
        inEscrow.length ? ` · ${inEscrow.length} in escrow` : ""
      }`;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Deals"
        subtitle={subtitle}
        actions={
          <LinkButton href="/transactions/new">
            <Plus size={14} /> New deal
          </LinkButton>
        }
      />

      {inEscrow.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-sm font-semibold flex items-center gap-2">
            <Clock size={14} className="text-brand" /> In escrow
            <Badge tone="in_progress">{inEscrow.length}</Badge>
          </h2>

          <Card className="sm:hidden divide-y divide-border">
            {inEscrow.map((t) => (
              <Link key={t.id} href={`/transactions/${t.id}`} prefetch={false} className={rowLinkClass}>
                <div className="flex items-start justify-between gap-3">
                  <span className="font-medium text-foreground min-w-0 [overflow-wrap:anywhere]">
                    {t.client_name}
                  </span>
                  <span className="tabular-nums shrink-0 font-medium">{formatCurrency(t.sold_price)}</span>
                </div>
                {t.address && (
                  <div className="text-sm text-muted mt-0.5 [overflow-wrap:anywhere]">{t.address}</div>
                )}
                <div className="text-xs text-muted mt-1">
                  Est. COE {t.target_coe_date ? formatDate(t.target_coe_date) : "No date"}
                </div>
                <LinkPending />
              </Link>
            ))}
          </Card>

          <Card className="hidden sm:block overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-muted border-b border-border">
                <tr>
                  <th className={thClass}>Est. COE</th>
                  <th className={thClass}>Client / Address</th>
                  <th className={`${thClass} text-right`}>Purchase price</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {inEscrow.map((t) => (
                  <tr key={t.id} className="hover:bg-sand">
                    <td className="p-3 whitespace-nowrap text-muted tabular-nums">
                      {formatDate(t.target_coe_date)}
                    </td>
                    <td className="p-3">
                      <Link href={`/transactions/${t.id}`} prefetch={false} className="font-medium hover:underline">
                        {t.client_name}
                      </Link>
                      {t.address && <div className="text-xs text-soft">{t.address}</div>}
                    </td>
                    <td className="p-3 text-right whitespace-nowrap font-medium tabular-nums">
                      {formatCurrency(t.sold_price)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </section>
      )}

      <div className="flex flex-col sm:flex-row gap-2">
        <div className="flex-1 min-w-0">
          <SearchField
            value={q}
            onChange={setQ}
            placeholder="Search client or address, all years"
            label="Search deals"
          />
        </div>
        <select
          aria-label="Year"
          value={year}
          onChange={(e) => setYear(e.target.value)}
          disabled={searching}
          className="h-12 sm:w-40 border border-border px-3 text-base sm:text-sm text-foreground bg-surface disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
        >
          {years.map((y) => (
            <option key={y} value={y}>
              {y}
            </option>
          ))}
          <option value="all">All years</option>
        </select>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <Stat label="Deals" value={String(rows.length)} />
        <Stat label="Sales volume" value={formatCurrency(volume)} />
        <Stat label="GCI" value={formatCurrency(gci)} />
        <Stat label="Agent net" value={formatCurrency(net)} />
      </div>

      {rows.length === 0 ? (
        searching ? (
          matchCount === 0 && (
            <EmptyState
              title="No deals match"
              action={
                <Button type="button" variant="secondary" onClick={() => setQ("")} className="min-h-11">
                  Clear search
                </Button>
              }
            />
          )
        ) : (
          <EmptyState
            title="No closed deals yet"
            description="Add a closed deal to start tracking commissions."
          />
        )
      ) : (
        <>
          <Card className="sm:hidden divide-y divide-border">
            {rows.map((t) => (
              <Link key={t.id} href={`/transactions/${t.id}`} prefetch={false} className={rowLinkClass}>
                <div className="flex items-start justify-between gap-3">
                  <span className="font-medium text-foreground min-w-0 [overflow-wrap:anywhere]">
                    {t.client_name}
                  </span>
                  <span className="tabular-nums shrink-0">{formatCurrency(t.sold_price)}</span>
                </div>
                {t.address && (
                  <div className="text-sm text-muted mt-0.5 [overflow-wrap:anywhere]">{t.address}</div>
                )}
                <div className="text-xs text-muted mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span>{t.closed_date ? formatDate(t.closed_date) : "No date"}</span>
                  {t.deal_type && (
                    <Badge tone={t.deal_type} className="shrink-0 whitespace-nowrap">
                      {formatRole(t.deal_type)}
                    </Badge>
                  )}
                  <span className="tabular-nums">Net {formatCurrency(t.agent_share)}</span>
                </div>
                <LinkPending />
              </Link>
            ))}
          </Card>

          <Card className="hidden sm:block overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-muted border-b border-border">
                <tr>
                  <th className={thClass}>Closed</th>
                  <th className={thClass}>Client / Address</th>
                  <th className={thClass}>Type</th>
                  <th className={`${thClass} text-right`}>Price</th>
                  <th className={`${thClass} text-right`}>GCI</th>
                  <th className={`${thClass} text-right`}>Net</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {rows.map((t) => (
                  <tr key={t.id} className="hover:bg-sand">
                    <td className="p-3 whitespace-nowrap text-muted tabular-nums">
                      {formatDate(t.closed_date)}
                    </td>
                    <td className="p-3">
                      <Link href={`/transactions/${t.id}`} prefetch={false} className="font-medium hover:underline">
                        {t.client_name}
                      </Link>
                      {t.address && <div className="text-xs text-soft">{t.address}</div>}
                    </td>
                    <td className="p-3">
                      {t.deal_type && <Badge tone={t.deal_type}>{formatRole(t.deal_type)}</Badge>}
                    </td>
                    <td className="p-3 text-right whitespace-nowrap tabular-nums">{formatCurrency(t.sold_price)}</td>
                    <td className="p-3 text-right whitespace-nowrap tabular-nums">{formatCurrency(t.gci)}</td>
                    <td className="p-3 text-right whitespace-nowrap font-medium tabular-nums">
                      {formatCurrency(t.agent_share)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </>
      )}
    </div>
  );
}
