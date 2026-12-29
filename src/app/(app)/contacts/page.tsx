import { createClient } from "@/lib/supabase/server";
import ContactsView, { type ContactRow } from "./_ContactsView";

export const dynamic = "force-dynamic";

export default async function ContactsPage() {
  const supabase = await createClient();
  const [{ data: contacts }, { data: tags }, { data: links }] = await Promise.all([
    supabase
      .from("contacts")
      .select("id, display_name, role, street, city, state, zip, emails, phones")
      .order("display_name"),
    supabase.from("tags").select("id, name, color").order("name"),
    supabase.from("contact_tags").select("contact_id, tag_id"),
  ]);

  return (
    <ContactsView
      contacts={(contacts ?? []) as ContactRow[]}
      tags={tags ?? []}
      links={links ?? []}
    />
  );
}
