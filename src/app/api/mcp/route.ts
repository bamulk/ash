import { handleMuse } from "@/lib/muse/endpoint";
import { liveMuseDeps } from "@/lib/muse/live";

/**
 * The Muse connector (src/lib/muse/endpoint.ts, supabase/muse_connector.sql).
 * A plain 404 unless this is the production deployment with the server keys
 * set. Every request needs a key made on the Muse page, in the Authorization
 * header. The proxy lets exactly this path through without a session.
 */
export const maxDuration = 30;
export const dynamic = "force-dynamic";

export function POST(req: Request) {
  return handleMuse(req, liveMuseDeps);
}

export function GET(req: Request) {
  return handleMuse(req, liveMuseDeps);
}

export function DELETE(req: Request) {
  return handleMuse(req, liveMuseDeps);
}

// Every other method goes through the same gate too, so the endpoint is a
// plain 404 when closed whatever is asked (Next would otherwise answer
// OPTIONS, PUT and PATCH itself).
export function OPTIONS(req: Request) {
  return handleMuse(req, liveMuseDeps);
}

export function PUT(req: Request) {
  return handleMuse(req, liveMuseDeps);
}

export function PATCH(req: Request) {
  return handleMuse(req, liveMuseDeps);
}

export function HEAD(req: Request) {
  return handleMuse(req, liveMuseDeps);
}
