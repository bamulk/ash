import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getSessionProfile } from "@/lib/session";
import { click2mailEnv, isClick2MailConfigured } from "@/lib/click2mail";
import { Badge, Card, EmptyState, LinkButton, PageHeader } from "@/components/ui";
import { STATUS_LABEL, STATUS_TONE, SIZES, formatPacificTime, type PostcardStatus, type PostcardSize } from "@/lib/postcards";
import { ModePanel, ReturnAddressForm } from "./_PostcardSettings";

export const dynamic = "force-dynamic";

export default async function PostcardsPage() {
  const supabase = await createClient();
  const [session, { data: settings }, { data: orders }] = await Promise.all([
    getSessionProfile(),
    supabase
      .from("postcard_settings")
      .select("live, return_name, return_street, return_city, return_state, return_zip")
      .eq("id", 1)
      .maybeSingle(),
    supabase
      .from("postcard_orders")
      .select("id, created_at, name, audience, size, recipient_count, status")
      .order("created_at", { ascending: false }),
  ]);
  if (!session.user) redirect("/login");

  const list = orders ?? [];

  return (
    <div className="space-y-8">
      <div>
        <Link href="/marketing" className="text-sm text-muted hover:underline">
          ← Marketing
        </Link>
      </div>
      <PageHeader
        title="Postcards"
        subtitle="Real postcards mailed by Click2Mail, to your contacts or to a mailing list."
        actions={
          session.isAdmin ? (
            <LinkButton href="/marketing/postcards/new" className="col-span-2 min-h-11">
              Order postcards
            </LinkButton>
          ) : undefined
        }
      />

      {session.isAdmin && (
        <>
          <ModePanel live={!!settings?.live} hasKey={isClick2MailConfigured()} testSystem={click2mailEnv() === "stage"} />

          <section className="space-y-4">
            <div>
              <h2 className="font-display text-2xl text-foreground">Return address</h2>
              <p className="text-sm text-muted mt-1">
                Printed on every card. Needed before real mailing can be turned on.
              </p>
            </div>
            <Card className="p-5">
              <ReturnAddressForm
                initial={{
                  name: settings?.return_name ?? "",
                  street: settings?.return_street ?? "",
                  city: settings?.return_city ?? "",
                  state: settings?.return_state ?? "",
                  zip: settings?.return_zip ?? "",
                }}
              />
            </Card>
          </section>
        </>
      )}

      <section className="space-y-4">
        <h2 className="font-display text-2xl text-foreground">All orders</h2>
        {list.length === 0 ? (
          <EmptyState title="No postcard orders yet" />
        ) : (
          <Card className="divide-y divide-border">
            {list.map((o) => (
              <Link
                key={o.id}
                href={`/marketing/postcards/${o.id}`}
                className="flex items-center justify-between gap-3 p-4 hover:bg-sand"
              >
                <div className="min-w-0">
                  <div className="font-medium text-foreground [overflow-wrap:anywhere]">{o.name}</div>
                  <div className="text-xs text-muted">
                    {o.recipient_count.toLocaleString("en-US")}{" "}
                    {o.audience === "neighborhood" ? "homes" : "cards"} ·{" "}
                    {SIZES[o.size as PostcardSize]?.label ?? o.size} · {formatPacificTime(o.created_at)}
                  </div>
                </div>
                <Badge tone={STATUS_TONE[o.status as PostcardStatus]} className="shrink-0 whitespace-nowrap">
                  {STATUS_LABEL[o.status as PostcardStatus] ?? o.status}
                </Badge>
              </Link>
            ))}
          </Card>
        )}
      </section>
    </div>
  );
}
