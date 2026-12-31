export type ContactRole = "buyer" | "seller" | "both";

export type Contact = {
  id: string;
  first_name: string;
  last_name: string;
  display_name: string;
  emails: string[];
  phones: string[];
  street: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  role: ContactRole | null;
  source: string | null;
  birthday: string | null;
  notes: string | null;
  unsubscribe_token: string | null;
  unsubscribed_at: string | null;
  unsubscribe_reason: string | null;
  auto_touches_opt_out: boolean;
  created_at: string;
  updated_at: string;
};

export type HomeValueRequest = {
  id: string;
  contact_id: string | null;
  address: string;
  city: string | null;
  state: string | null;
  zip: string | null;
  message: string | null;
  source: string;
  avm_estimate: number | null;
  avm_low: number | null;
  avm_high: number | null;
  avm_raw: unknown;
  avm_fetched_at: string | null;
  avm_error: string | null;
  acknowledged_at: string | null;
  requested_at: string;
};

export type ListingStatus =
  | "coming_soon"
  | "active"
  | "under_contract"
  | "pending"
  | "sold"
  | "withdrawn"
  | "expired";

export const LISTING_PIPELINE_STATUSES: ListingStatus[] = [
  "coming_soon",
  "active",
  "under_contract",
  "pending",
];

export const LISTING_STATUS_LABELS: Record<ListingStatus, string> = {
  coming_soon: "Coming soon",
  active: "Active",
  under_contract: "Under contract",
  pending: "Pending",
  sold: "Sold",
  withdrawn: "Withdrawn",
  expired: "Expired",
};

export type Listing = {
  id: string;
  contact_id: string | null;
  address: string;
  city: string | null;
  state: string | null;
  zip: string | null;
  mls_number: string | null;
  status: ListingStatus;
  list_date: string | null;
  list_price: number | null;
  current_price: number | null;
  original_price: number | null;
  contract_date: string | null;
  est_close_date: string | null;
  sold_date: string | null;
  sold_price: number | null;
  bedrooms: number | null;
  bathrooms: number | null;
  sqft: number | null;
  lot_size: string | null;
  notes: string | null;
  next_action: string | null;
  next_action_date: string | null;
  transaction_id: string | null;
  created_at: string;
  updated_at: string;
};

export type ListingTask = {
  id: string;
  listing_id: string;
  label: string;
  is_done: boolean;
  done_at: string | null;
  position: number;
  created_at: string;
};

export type BuyerTask = {
  id: string;
  engagement_id: string;
  label: string;
  is_done: boolean;
  done_at: string | null;
  position: number;
  created_at: string;
};

export type BuyerStatus =
  | "prospecting"
  | "touring"
  | "writing_offers"
  | "under_contract"
  | "pending"
  | "closed"
  | "paused";

export const BUYER_PIPELINE_STATUSES: BuyerStatus[] = [
  "prospecting",
  "touring",
  "writing_offers",
  "under_contract",
  "pending",
];

export const BUYER_STATUS_LABELS: Record<BuyerStatus, string> = {
  prospecting: "Prospecting",
  touring: "Touring",
  writing_offers: "Writing offers",
  under_contract: "Under contract",
  pending: "Pending",
  closed: "Closed",
  paused: "Paused",
};

export type BuyerEngagement = {
  id: string;
  contact_id: string;
  status: BuyerStatus;
  budget_min: number | null;
  budget_max: number | null;
  preapproval_lender: string | null;
  preapproval_amount: number | null;
  preapproval_expires: string | null;
  target_neighborhoods: string | null;
  must_haves: string | null;
  property_type: string | null;
  min_beds: number | null;
  min_baths: number | null;
  notes: string | null;
  next_action: string | null;
  next_action_date: string | null;
  under_contract_address: string | null;
  under_contract_price: number | null;
  est_close_date: string | null;
  transaction_id: string | null;
  created_at: string;
  updated_at: string;
};

export type BuyerShowing = {
  id: string;
  engagement_id: string;
  address: string;
  shown_on: string;
  rating: number | null;
  notes: string | null;
  created_at: string;
};

export type DictationResult =
  | { ok: true; contactId: string; display_name: string }
  | { ok: false; message: string; transcript?: string };

export type ScheduledEmail = {
  id: string;
  contact_id: string;
  kind:
    | "drip_welcome"
    | "drip_market"
    | "drip_cta"
    | "anniversary"
    | "birthday";
  send_at: string;
  sent_at: string | null;
  cancelled_at: string | null;
  resend_message_id: string | null;
  error: string | null;
  metadata: Record<string, unknown>;
  dedupe_key: string | null;
  created_at: string;
};

export type Tag = { id: string; name: string; color: string };

export type Transaction = {
  id: string;
  contact_id: string | null;
  client_name: string;
  address: string | null;
  closed_date: string | null;
  target_coe_date: string | null;
  status: "closed" | "in_escrow" | "pending";
  source_of_business: string | null;
  deal_type: "buyer" | "seller" | null;
  sold_price: number | null;
  commission_pct: number | null;
  gci: number | null;
  broker_share: number | null;
  admin_fee: number | null;
  agent_share: number | null;
  notes: string | null;
  no_anniversary_email: boolean;
  created_at: string;
};

export type SegmentCriteria = {
  role?: ContactRole | "";
  city?: string;
  zip?: string;
  state?: string;
  tag_id?: string;
  has_email?: boolean;
  has_phone?: boolean;
  search?: string;
};

export type Segment = {
  id: string;
  name: string;
  description: string | null;
  criteria: SegmentCriteria;
  created_at: string;
};

export type Campaign = {
  id: string;
  name: string;
  kind: "postcard" | "card" | "mailer" | "other";
  segment_id: string | null;
  scheduled_date: string | null;
  status: "planned" | "in_progress" | "done";
  notes: string | null;
  email_subject: string | null;
  email_body: string | null;
  email_from: string | null;
  email_reply_to: string | null;
  email_sent_at: string | null;
  created_at: string;
};

export type CampaignContact = {
  campaign_id: string;
  contact_id: string;
  touched_at: string | null;
  status: "included" | "sent" | "skipped";
  email_message_id: string | null;
  email_sent_at: string | null;
  email_status:
    | "queued"
    | "sent"
    | "delivered"
    | "bounced"
    | "complained"
    | "opened"
    | "clicked"
    | "skipped"
    | null;
  email_error: string | null;
};

export type Reminder = {
  id: string;
  title: string;
  due_date: string;
  kind: "follow_up" | "anniversary" | "birthday" | "task";
  contact_id: string | null;
  transaction_id: string | null;
  recurrence: "none" | "annual";
  is_done: boolean;
  completed_at: string | null;
  completed_by: string | null;
  assigned_to: string | null;
  notes: string | null;
  created_at: string;
};

export type Comparable = {
  id?: string;
  formattedAddress?: string;
  addressLine1?: string;
  city?: string;
  state?: string;
  zipCode?: string;
  price?: number;
  bedrooms?: number;
  bathrooms?: number;
  squareFootage?: number;
  lotSize?: number;
  yearBuilt?: number;
  removedDate?: string;
  daysOld?: number;
  daysOnMarket?: number;
  distance?: number;
  correlation?: number;
  propertyType?: string;
};

export type HomeValuation = {
  id: string;
  contact_id: string;
  address: string;
  estimate: number | null;
  range_low: number | null;
  range_high: number | null;
  source: string;
  raw: { comparables?: Comparable[] } | null;
  queried_at: string;
  queried_by: string | null;
};

export type Profile = {
  id: string;
  full_name: string;
  email: string;
  phone: string | null;
  role: "admin" | "member";
  created_at: string;
};

// ---------------- Muse connector (src/lib/muse, supabase/muse_connector.sql) ----------------

export type MuseChangeKind = "add_client" | "update_client" | "add_home" | "update_home";

/** A connector_changes row as the Muse page reads it. */
export type MuseChange = {
  id: string;
  at: string;
  user_id: string | null;
  kind: MuseChangeKind;
  record_id: string;
  title: string;
  before: Record<string, unknown> | null;
  after: Record<string, unknown>;
  undone_at: string | null;
};

/** The person's key in use (connector_keys, never its hash). */
export type MuseKeyRow = {
  id: string;
  last4: string;
  created_at: string;
  expires_at: string;
  last_used_at: string | null;
};

/** What the Muse page's connect card shows. Dates already in words. */
export type MuseConnection =
  | { connected: false }
  | {
      connected: true;
      last4: string;
      lastUsed: string | null;
      endsOn: string;
      /** "soon": within 14 days of the end; "expired": past it. */
      ending: "no" | "soon" | "expired";
    };

/** One row of "Changes from Muse", ready to show. */
export type MuseChangeView = {
  id: string;
  kind: MuseChangeKind;
  heading: string;
  href: string;
  when: string;
  askedBy: string | null;
  fields: { label: string; was?: string | string[]; now?: string | string[] }[];
  undone: boolean;
  /** For the confirm question. */
  title: string;
};

export type MuseKeyResult = { ok: true; key: string; last4: string; endsOn: string } | { ok: false; error: string };
export type MuseActionResult = { ok: true; message?: string } | { ok: false; error: string };
