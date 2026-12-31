// POST /api/mcp: the Muse connector (supabase/muse_connector.sql). Checks, in
// order (as the Stone Staging connector):
//
//    1  the gate (production, server keys): 404
//    2  an Origin header that isn't ours (a web page calling): 403, never CORS
//    3  POST only: 405, Allow: POST
//    4  in memory, 240 a minute per address: 429
//    5  Authorization: Bearer <key> of the right shape, never in the address: 401
//    6  connector_use_key: known, not ended, unexpired, an admin NOW (read on
//       every request, never cached): 401 / 503
//    7  in memory, 120 a minute per key: 429
//    8  only now the body, at most 64 KB, declared and while reading: 413
//    9  JSON (else 400 parse error, the body never logged), not a batch: 400
//   10  the SDK, answering JSON (never an event stream), no-store
//   11  in each tool call: connector_begin_call (server.ts)
//
// The cookie session is never read. The SDK is given "hidden", never the key.
// Clients on the 2026-07-28 protocol go to createMcpHandler (legacy:
// "reject", JSON answers); 2025-era clients each get a fresh stateless
// transport with enableJsonResponse, so the answer is one JSON body that
// arrives only once the tool has finished.

import {
  WebStandardStreamableHTTPServerTransport,
  createMcpHandler,
  isLegacyRequest,
  type AuthInfo,
  type McpHttpHandler,
} from "@modelcontextprotocol/server";
import { IP_PER_MINUTE, KEY_PER_MINUTE, KEY_REFUSED, MAX_BODY, gateOpen, notFoundResponse } from "./config";
import { readBodyCapped, requestIp } from "./http";
import { KEY_IN_TEXT, KEY_RE, sha256Hex } from "./keys";
import { buildServer, type Caller, type MuseDeps } from "./server";

const NO_STORE = "no-store";

function jsonRpcError(status: number, code: number, message: string, headers: Record<string, string> = {}) {
  return Response.json(
    { jsonrpc: "2.0", id: null, error: { code, message } },
    { status, headers: { "Cache-Control": NO_STORE, ...headers } },
  );
}

/** 401 with our realm and no OAuth pointer (there is no sign-in to find). */
function unauthorized(message: string): Response {
  return Response.json(
    { error: "invalid_token", error_description: message },
    {
      status: 401,
      headers: { "WWW-Authenticate": 'Bearer realm="ashley-stone-homes"', "Cache-Control": NO_STORE },
    },
  );
}

function refusedLog(reason: string) {
  console.log(`[muse] refused reason=${reason}`);
}

/** The same response with Cache-Control: no-store, whatever the SDK set. */
function noStore(res: Response): Response {
  const headers = new Headers(res.headers);
  headers.set("Cache-Control", NO_STORE);
  headers.delete("Access-Control-Allow-Origin");
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

/** The request as the SDK should see it: the body we read, and an Accept it
 *  takes. Always set: this endpoint only ever answers plain JSON, and the SDK
 *  refuses anything but both types with 406. */
function forSdk(req: Request, body: string): Request {
  const headers = new Headers(req.headers);
  headers.set("accept", "application/json, text/event-stream");
  return new Request(req.url, { method: "POST", headers, body });
}

function originOf(url: string): string | null {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

const modernHandlers = new WeakMap<MuseDeps, McpHttpHandler>();

// Never the message: the SDK's error text can quote the body or a header (a
// name, even a key sent in the wrong header). The kind of error only.
const onerror = (e: Error) => console.error(`[muse] request rejected (${e.name})`);

function modernHandler(deps: MuseDeps): McpHttpHandler {
  const have = modernHandlers.get(deps);
  if (have) return have;
  const handler = createMcpHandler(
    ({ authInfo }) => {
      const caller = (authInfo?.extra as { caller?: Caller } | undefined)?.caller;
      if (!caller) throw new Error("no caller");
      return buildServer(caller, deps);
    },
    {
      legacy: "reject",
      responseMode: "json",
      maxSubscriptions: 0,
      maxRequestBodySize: MAX_BODY,
      onerror,
    },
  );
  modernHandlers.set(deps, handler);
  return handler;
}

async function legacyAnswer(req: Request, caller: Caller, deps: MuseDeps, authInfo: AuthInfo): Promise<Response> {
  const server = buildServer(caller, deps);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
    maxRequestBodySize: MAX_BODY,
  });
  transport.onerror = onerror;
  await server.connect(transport);
  try {
    return await transport.handleRequest(req, { authInfo });
  } finally {
    transport.close().catch(() => {});
    server.close().catch(() => {});
  }
}

export async function handleMuse(req: Request, getDeps: () => MuseDeps): Promise<Response> {
  // 1. The gate.
  if (!gateOpen()) return notFoundResponse();
  const deps = getDeps();

  // 2. A web page calling: only the app's own address, or this request's own.
  const origin = req.headers.get("origin");
  if (origin !== null && origin !== originOf(deps.origin()) && origin !== originOf(req.url)) {
    refusedLog("origin");
    return new Response("Forbidden", { status: 403, headers: { "Cache-Control": NO_STORE } });
  }

  // 3. Stateless: no stream to open (GET), no session to end (DELETE).
  if (req.method !== "POST") return jsonRpcError(405, -32000, "Method not allowed.", { Allow: "POST" });

  // 4. Per address.
  const ip = requestIp(req);
  if (!deps.allow(`muse-ip:${ip}`, IP_PER_MINUTE, 60_000)) {
    refusedLog("ip_limit");
    return jsonRpcError(429, -32000, "Too many requests.", { "Retry-After": "60" });
  }

  // 5. The key: the Authorization header only. One in the address is refused
  //    and never tried.
  if (KEY_IN_TEXT.test(decodeURIComponentSafe(new URL(req.url).search))) {
    refusedLog("key_in_address");
    return unauthorized(KEY_REFUSED.query);
  }
  const header = req.headers.get("authorization") ?? "";
  const bearer = /^bearer\s+(\S+)\s*$/i.exec(header);
  if (!bearer || !KEY_RE.test(bearer[1])) {
    refusedLog(header ? "bad_key_shape" : "no_key");
    return unauthorized(header ? KEY_REFUSED.unknown : KEY_REFUSED.missing);
  }

  // 6. Whose key, now.
  let check;
  try {
    check = await deps.store.useKey(sha256Hex(bearer[1]));
  } catch (e) {
    console.error(`[muse] key check failed (${e instanceof Error ? e.name : typeof e})`);
    return jsonRpcError(503, -32000, "The app couldn't check the key just now. Try again in a minute.", {
      "Retry-After": "60",
    });
  }
  if (!check.ok) {
    refusedLog(`key_${check.why}`);
    return unauthorized(check.why === "expired" ? KEY_REFUSED.expired : KEY_REFUSED.unknown);
  }

  // 7. Per key.
  if (!deps.allow(`muse-key:${check.keyId}`, KEY_PER_MINUTE, 60_000)) {
    refusedLog("key_limit");
    return jsonRpcError(429, -32000, "Too many requests.", { "Retry-After": "60" });
  }

  // 8. Only now the body (the request itself: nothing else reads it; the SDK
  //    gets a new Request built from the text).
  const body = await readBodyCapped(req, MAX_BODY);
  if (body === null) {
    refusedLog("too_large");
    return jsonRpcError(413, -32600, "Request body too large.");
  }

  // 9. One JSON message per request: each call is counted on its own. A
  //    leading byte-order mark is dropped first, as the SDK does. Not JSON:
  //    answered here, so the SDK never quotes the body into a log.
  let message: unknown;
  try {
    message = JSON.parse(body.replace(/^\uFEFF/, ""));
  } catch {
    refusedLog("not_json");
    return jsonRpcError(400, -32700, "Parse error");
  }
  if (Array.isArray(message)) return jsonRpcError(400, -32600, "Batch requests are not supported.");

  // 10. The SDK.
  const caller: Caller = { userId: check.userId, keyId: check.keyId };
  const authInfo: AuthInfo = { token: "hidden", clientId: "muse", scopes: [], extra: { caller } };
  const sdkReq = forSdk(req, body);
  try {
    const legacy = await isLegacyRequest(sdkReq, undefined, { maxRequestBodySize: MAX_BODY });
    const res = legacy
      ? await legacyAnswer(sdkReq, caller, deps, authInfo)
      : await modernHandler(deps).fetch(sdkReq, { authInfo });
    return noStore(res);
  } catch (e) {
    console.error(`[muse] request failed (${e instanceof Error ? e.name : typeof e})`);
    return jsonRpcError(500, -32603, "That didn't work just now.");
  }
}

function decodeURIComponentSafe(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}
