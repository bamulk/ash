// The MCP server Muse talks to, built fresh for every request (Muse repeats
// the whole handshake each time, so nothing is kept between requests). Every
// tool call is wrapped:
//
//   begin_call  -> refused (300 calls an hour): a tool error
//   run         -> the tool (tools.ts)
//   answer      -> one text block of JSON, with about_this_data
//   end_call    -> after the response
//
// The SDK checks the input against the schema before the wrapper runs, so a
// badly formed call is answered by the SDK and is neither counted nor logged.

import { McpServer } from "@modelcontextprotocol/server";
import { ABOUT_THIS_DATA, CALL_FAILED, CALL_LIMIT, CALL_UNCLEAR } from "./config";
import type { MuseStore } from "./store";
import { INSTRUCTIONS, TOOLS, type MuseTool, type ToolCtx } from "./tools";

/** Who is calling: from the key, checked in the database on this request. */
export type Caller = { userId: string; keyId: string };

export type MuseDeps = {
  store: MuseStore;
  /** Epoch ms. */
  now: () => number;
  /** In-memory first-line limiter: true = go ahead. */
  allow: (key: string, max: number, windowMs: number) => boolean;
  /** Keep the function alive for this promise after the response (next/server after). */
  after: (promise: Promise<unknown>) => void;
  /** revalidatePath (tests pass their own). */
  revalidate: (path: string) => void;
  /** The app's address, no trailing slash (appUrl()). */
  origin: () => string;
};

type McpText = { content: { type: "text"; text: string }[]; isError?: boolean };

const READ = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const WRITE = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false };

function answer(body: Record<string, unknown>): McpText {
  return { content: [{ type: "text", text: JSON.stringify({ ...body, about_this_data: ABOUT_THIS_DATA }) }] };
}

function toolError(message: string): McpText {
  return {
    content: [{ type: "text", text: JSON.stringify({ error: message, about_this_data: ABOUT_THIS_DATA }) }],
    isError: true,
  };
}

const errName = (e: unknown) => (e instanceof Error ? e.name : typeof e);

/** One line per call: never a key, hash, input, answer, name, address, email or phone. */
function logCall(tool: string, outcome: string, ms: number, caller: Caller) {
  console.log(
    `[muse] tool=${tool} outcome=${outcome} ms=${ms} user=${caller.userId.slice(0, 8)} key=${caller.keyId.slice(0, 8)}`,
  );
}

export async function runCall(tool: MuseTool, args: unknown, caller: Caller, deps: MuseDeps): Promise<McpText> {
  const started = deps.now();
  let begin;
  try {
    begin = await deps.store.beginCall(caller.keyId, tool.name);
  } catch (e) {
    console.error(`[muse] begin_call failed (${errName(e)})`);
    logCall(tool.name, "not_started", deps.now() - started, caller);
    return toolError(CALL_FAILED);
  }
  if (!begin.ok) {
    logCall(tool.name, "refused_limit", deps.now() - started, caller);
    return toolError(CALL_LIMIT);
  }
  const callId = begin.id;

  let outcome = "failed";
  let result: McpText;
  // A throw before the one write saved nothing; after it, maybe.
  let saved = false;
  try {
    const ctx: ToolCtx = {
      store: deps.store,
      userId: caller.userId,
      now: new Date(deps.now()),
      origin: deps.origin(),
      saving: () => {
        saved = true;
      },
      revalidate: (paths) => {
        for (const p of paths) {
          try {
            deps.revalidate(p);
          } catch (e) {
            // Never turns a saved change into an error.
            console.error(`[muse] revalidate failed (${errName(e)})`);
          }
        }
      },
    };
    const run = await tool.run(args as never, ctx);
    outcome = /^[a-z_]{2,40}$/.test(run.outcome) ? run.outcome : "ok";
    result = answer(run.answer);
  } catch (e) {
    console.error(`[muse] tool ${tool.name} failed (${errName(e)})`);
    outcome = saved ? "unclear" : "failed";
    result = toolError(saved ? CALL_UNCLEAR : CALL_FAILED);
  }
  deps.after(
    deps.store.endCall(callId, outcome).catch((e) => {
      console.error(`[muse] end_call failed (${errName(e)})`);
    }),
  );
  logCall(tool.name, outcome, deps.now() - started, caller);
  return result;
}

export function buildServer(caller: Caller, deps: MuseDeps): McpServer {
  // listChanged false: the tools never change, and a stateless endpoint has
  // no stream to announce a change on.
  const server = new McpServer(
    { name: "ashley-stone-homes", version: "1.0.0" },
    { instructions: INSTRUCTIONS, capabilities: { tools: { listChanged: false } } },
  );
  for (const tool of TOOLS) {
    server.registerTool(
      tool.name,
      {
        title: tool.title,
        description: tool.description,
        inputSchema: tool.input,
        annotations: tool.access === "read" ? READ : WRITE,
      },
      (args: unknown) => runCall(tool, args, caller, deps),
    );
  }
  return server;
}
