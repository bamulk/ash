import { createClient } from "@/lib/supabase/server";
import DealsView, { type DealRow } from "./_DealsView";

export const dynamic = "force-dynamic";

export default async function TransactionsPage() {
  const supabase = await createClient();
  const { data } = await supabase
    .from("transactions")
    .select(
      "id, client_name, address, closed_date, target_coe_date, status, deal_type, sold_price, gci, agent_share"
    )
    .order("closed_date", { ascending: false, nullsFirst: true });

  return <DealsView deals={(data ?? []) as DealRow[]} />;
}
