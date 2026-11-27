import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("server-only", () => ({}));

const { ActionCard } = await import("@/features/assistant/action-card");
const { moverCardOf } = await import("@/server/ai/cards");
import type { AssistantAction } from "@/server/ai/types";

const html = (action: AssistantAction, interactive = true) => renderToStaticMarkup(<ActionCard action={action} onDone={() => {}} onReply={() => {}} interactive={interactive} />);

const match = { name: "Swift Movers", verified: true, rating: 4.8, reviewCount: 20, completedLoads: 31, shipperTotalCents: 330000, platformFeeCents: 30000, labels: ["lowest_price"] };

describe("mover cards from the matcher", () => {
  it("map every field the card needs", () => {
    expect(moverCardOf(match, 0)).toEqual({
      type: "mover",
      mover: { rank: 1, name: "Swift Movers", verified: true, rating: 4.8, reviewCount: 20, completedLoads: 31, totalCents: 330000, reserveCents: 30000, labels: ["Lowest price"], bookText: "book 1" },
    });
  });

  it("never carry NaN or missing numbers", () => {
    const card = moverCardOf({ ...match, rating: Number.NaN, shipperTotalCents: Number.NaN, platformFeeCents: undefined as unknown as number, reviewCount: undefined as unknown as number }, 2);
    expect(card.mover).toMatchObject({ rank: 3, rating: null, totalCents: 0, reserveCents: 0, reviewCount: 0, bookText: "book 3" });
  });

  it("render as a mover card, not a bid draft", () => {
    const out = html(moverCardOf(match, 0));
    expect(out).toContain("Swift Movers");
    expect(out).toContain("FMCSA verified");
    expect(out).toContain("4.8 (20 reviews)");
    expect(out).toContain("Reserve today");
    expect(out).toContain("$300.00");
    expect(out).toContain("$3,300.00 total, rest on delivery");
    expect(out).toContain("Book for $3,300");
    expect(out).not.toContain("NaN");
    expect(out).not.toContain("Bid draft");
  });

  it("hide the book button on older messages", () => {
    expect(html(moverCardOf(match, 0), false)).not.toContain("Book for");
  });
});

describe("unknown or broken actions", () => {
  it("render nothing instead of a broken bid draft", () => {
    expect(html({ type: "future_kind", something: 1 } as unknown as AssistantAction)).toBe("");
    expect(html({ type: "prefill_bid", publicId: "", amount: Number.NaN, message: "", label: "x" })).toBe("");
  });

  it("still render a real bid draft", () => {
    const out = html({ type: "prefill_bid", publicId: "AS-7K2P9Q", amount: 1200, message: "We can do it.", label: "Review bid" });
    expect(out).toContain("Bid draft on AS-7K2P9Q");
    expect(out).toContain("$1,200.00");
  });
});
