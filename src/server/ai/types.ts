import type { TourId } from "@/features/tours/ids";
import type { AssignSlots, BidSlots, MoveSlots } from "./intents";

export type LoadPrefill = {
  category: string;
  title?: string;
  pickup?: { city?: string; state?: string; postalCode?: string; date?: string };
  dropoff?: { city?: string; state?: string; postalCode?: string; date?: string };
  details?: Record<string, unknown>;
  notes?: string;
  targetPrice?: number;
};

export type AssistantAction =
  | { type: "navigate"; href: string; label: string }
  | { type: "start_tour"; tourId: TourId; label: string }
  | { type: "prefill_load"; prefill: LoadPrefill; label: string }
  | { type: "prefill_bid"; publicId: string; amount: number; message: string; label: string }
  | { type: "reply"; text: string; label: string; tone?: "primary" | "neutral" }
  | { type: "card"; card: ResultCard }
  | { type: "mover"; mover: MoverCard };

export type MoverCard = {
  rank: number;
  name: string;
  verified: boolean;
  rating: number | null;
  reviewCount: number;
  completedLoads: number;
  totalCents: number;
  reserveCents: number;
  labels: string[];
  bookText: string;
};

export type StepStatus = "pending" | "running" | "done" | "error";
export type StepKind = "work" | "plan";
export type Step = { id: string; label: string; status: StepStatus };

export type ResultCard = { title: string; eyebrow?: string; subtitle?: string; lines?: string[]; href?: string; hrefLabel?: string };

export type QuoteOption = { orgId: string; name: string; carrierCents: number; shipperTotalCents: number; reserveCents?: number };

export type PendingAction = { stage: "collect" | "confirm"; ask?: string; at: string } & (
  | { kind: "create_move"; slots: MoveSlots; quotes?: QuoteOption[]; choice?: number }
  | { kind: "place_bid"; slots: BidSlots }
  | { kind: "assign_driver"; slots: AssignSlots & { driverId?: string } }
  | { kind: "accept_bid"; slots: { publicId: string; bidId: string } }
  | { kind: "trip_start"; slots: { publicId: string } }
);

export type AnswerSource = "script" | "openai" | "offline";

export type StoredPart =
  | { type: "text"; text: string }
  | { type: "tool"; name: string; summary: string }
  | { type: "action"; action: AssistantAction }
  | { type: "steps"; kind: StepKind; title?: string; items: Step[] }
  | { type: "meta"; source: AnswerSource; intent: string; pending: PendingAction | null };

export type StreamEvent =
  | { type: "thread"; threadId: string; title: string }
  | { type: "text"; delta: string }
  | { type: "tool"; name: string; label: string }
  | { type: "action"; action: AssistantAction }
  | { type: "step"; kind: StepKind; id: string; label: string; status: StepStatus; title?: string }
  | { type: "done"; messageId: string; offline: boolean; source?: AnswerSource }
  | { type: "error"; message: string };

export type PageContext = { path: string; title?: string; publicId?: string };
