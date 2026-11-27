import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/env", () => ({ env: { NODE_ENV: "test", OPENAI_API_KEY: "test-key", OPENAI_MODEL: "gpt-4.1-mini" } }));

const dbState = vi.hoisted(() => ({ fail: false }));
vi.mock("@/server/db/client", () => {
  const chain: Record<string, unknown> = {};
  for (const key of ["select", "from", "where", "orderBy", "limit", "insert", "values", "returning", "update", "set"]) chain[key] = () => chain;
  chain.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => (dbState.fail ? Promise.reject(new Error("db down")).then(resolve, reject) : Promise.resolve([{ id: "row1", title: "Chat", role: "user", parts: [] }]).then(resolve, reject));
  return { db: chain };
});

const model = vi.hoisted(() => ({ create: vi.fn() }));
vi.mock("openai", () => ({ default: class { responses = { create: model.create }; } }));

const scripts = vi.hoisted(() => ({ runScript: vi.fn() }));
vi.mock("@/server/ai/scripts", () => ({ ...scripts, searchFaq: (q: string) => (q.includes("charge") ? [{ question: "How much does AllShip AI charge?", answer: "We charge a 10% fee.", score: 6 }] : []) }));
vi.mock("@/server/ai/tools", () => ({ openAiToolSpecs: () => [], runTool: vi.fn() }));

const { runAssistant } = await import("@/server/ai/run");
import type { Actor } from "@/server/actor";
import type { StreamEvent } from "@/server/ai/types";

const actor: Actor = { userId: "u1", name: "Sam Tester", email: "sam@example.com", accountType: "shipper", isAdmin: false, orgId: null, orgRole: null, carrierVerified: false, payoutsEnabled: false };

async function collect(text = "something unusual", fast = true) {
  const events: StreamEvent[] = [];
  for await (const e of runAssistant({ actor, threadId: null, text, page: null, fast })) events.push(e);
  return { events, text: events.flatMap((e) => (e.type === "text" ? [e.delta] : [])).join(""), done: events.find((e) => e.type === "done") };
}

async function* streamOf(...deltas: string[]) {
  for (const delta of deltas) yield { type: "response.output_text.delta", delta };
  yield { type: "response.completed", response: { output: [] } };
}

beforeEach(() => {
  vi.clearAllMocks();
  dbState.fail = false;
  scripts.runScript.mockResolvedValue(null);
});

describe("runAssistant never fails the user", () => {
  it("streams the model answer when it works", async () => {
    model.create.mockResolvedValue(streamOf("Hello ", "there."));
    const r = await collect();
    expect(r.text).toBe("Hello there.");
    expect(r.done).toMatchObject({ source: "openai" });
  });

  it("uses scripts without calling the model", async () => {
    scripts.runScript.mockResolvedValue({ intent: "help", text: "Here's what I can do", actions: [], tools: [], steps: [], plan: null, pending: null });
    const r = await collect("help");
    expect(model.create).not.toHaveBeenCalled();
    expect(r.done).toMatchObject({ source: "script" });
  });

  it("streams thinking steps, then the plan, then text and cards for scripts", async () => {
    scripts.runScript.mockResolvedValue({
      intent: "create_move.post",
      text: "Done. AS-NEW123 is posted.",
      actions: [{ type: "card", card: { title: "AS-NEW123" } }],
      tools: [],
      steps: ["Resolving 10001 → New York, NY", "Pricing 600 ft³ over 1,280 mi"],
      plan: { title: "Posting your move", items: [{ label: "Create the load", status: "done" }, { label: "Publish it", status: "done" }, { label: "Notify movers", status: "error" }] },
      pending: null,
    });
    const r = await collect("yes");
    const kinds = r.events.map((e) => e.type);
    expect(kinds.indexOf("step")).toBeLessThan(kinds.indexOf("text"));
    expect(kinds.lastIndexOf("step")).toBeLessThan(kinds.indexOf("text"));
    expect(kinds.indexOf("text")).toBeLessThan(kinds.indexOf("action"));
    const work = r.events.filter((e) => e.type === "step" && e.kind === "work");
    expect(work.map((e) => (e.type === "step" ? `${e.label}:${e.status}` : ""))).toEqual(["Understanding your request:running", "Understanding your request:done", "Resolving 10001 → New York, NY:running", "Resolving 10001 → New York, NY:done", "Pricing 600 ft³ over 1,280 mi:running", "Pricing 600 ft³ over 1,280 mi:done"]);
    const plan = r.events.flatMap((e) => (e.type === "step" && e.kind === "plan" ? [`${e.id}:${e.status}`] : []));
    expect(plan).toEqual(["p0:pending", "p1:pending", "p2:pending", "p0:running", "p0:done", "p1:running", "p1:done", "p2:running", "p2:error"]);
  });

  it("keeps a preview plan pending", async () => {
    scripts.runScript.mockResolvedValue({ intent: "create_move", text: "Post it?", actions: [], tools: [], steps: [], plan: { title: "Plan", items: [{ label: "Create the load", status: "pending" }] }, pending: null });
    const r = await collect("move");
    expect(r.events.filter((e) => e.type === "step" && e.kind === "plan").map((e) => (e.type === "step" ? e.status : ""))).toEqual(["pending"]);
  });

  it("paces thinking steps realistically when motion is allowed", async () => {
    scripts.runScript.mockResolvedValue({ intent: "help", text: "Here you go", actions: [], tools: [], steps: ["Checking your loads"], plan: null, pending: null });
    const started = Date.now();
    await collect("help", false);
    const ms = Date.now() - started;
    expect(ms).toBeGreaterThanOrEqual(480);
    expect(ms).toBeLessThan(3500);
  });

  it("falls back to a varied canned answer when the model throws", async () => {
    model.create.mockRejectedValue(new Error("429 quota exceeded"));
    const r = await collect();
    expect(r.events.some((e) => e.type === "error")).toBe(false);
    expect(r.text.length).toBeGreaterThan(40);
    expect(r.done).toMatchObject({ source: "offline" });
  });

  it("answers from the help center when the model is down", async () => {
    model.create.mockRejectedValue(new Error("401"));
    const r = await collect("how much do you charge");
    expect(r.text).toBe("We charge a 10% fee.");
  });

  it("falls back when the model returns nothing", async () => {
    model.create.mockResolvedValue(streamOf());
    const r = await collect();
    expect(r.text.length).toBeGreaterThan(40);
  });

  it("uses a canned answer when everything else fails", async () => {
    model.create.mockRejectedValue(new Error("timeout"));
    scripts.runScript.mockRejectedValue(new Error("script bug"));
    const r = await collect();
    expect(r.events.some((e) => e.type === "error")).toBe(false);
    expect(r.text.length).toBeGreaterThan(40);
    expect(r.events.some((e) => e.type === "action" && e.action.type === "reply")).toBe(true);
    expect(r.done).toBeDefined();
  });

  it("adds a note when the model stops mid-answer", async () => {
    model.create.mockResolvedValue(
      (async function* () {
        yield { type: "response.output_text.delta", delta: "Partial answer" };
        throw new Error("socket hang up");
      })(),
    );
    const r = await collect();
    expect(r.text).toContain("Partial answer");
    expect(r.text).toContain("ask again");
  });

  it("still answers when the database is down", async () => {
    dbState.fail = true;
    model.create.mockResolvedValue(streamOf("Still here."));
    const r = await collect();
    expect(r.text).toBe("Still here.");
    expect(r.done).toMatchObject({ type: "done" });
  });
});

describe("pacing helpers", () => {
  it("keeps each step between 250 and 700 ms and the total within about 3 s", async () => {
    const { stepDelays } = await import("@/server/ai/run");
    for (const n of [1, 2, 4, 6, 8]) {
      const delays = stepDelays(n);
      expect(delays).toHaveLength(n);
      for (const d of delays) {
        expect(d).toBeGreaterThanOrEqual(250);
        expect(d).toBeLessThanOrEqual(700);
      }
      if (n <= 7) expect(delays.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(3100);
    }
  });

  it("splits text into small chunks without losing anything", async () => {
    const { textChunks } = await import("@/server/ai/run");
    const text = "Done. AS-NEW123 is posted and verified movers can bid now.";
    expect(textChunks(text).join("")).toBe(text);
    expect(textChunks(text).length).toBeGreaterThan(2);
  });
});
