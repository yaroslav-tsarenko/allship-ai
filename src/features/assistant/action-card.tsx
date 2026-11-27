"use client";

import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import {
  arrowForwardIcon,
  starIcon,
  verifiedIcon,
  gavelIcon,
  inventory2Icon,
  travelExploreIcon,
} from "@/components/ui/icons.generated";
import { categories } from "@/content/categories";
import { cn } from "@/lib/cn";
import { formatUsd } from "@/lib/money";
import type { AssistantAction, MoverCard, ResultCard } from "@/server/ai/types";
import { announcePrefill, storeBidPrefill, storeLoadPrefill } from "./prefill";

export function startTour(tourId: string) {
  window.dispatchEvent(new CustomEvent("allship:start-tour", { detail: { tourId } }));
}

const place = (s?: { city?: string; state?: string; postalCode?: string }) =>
  [s?.city, s?.state].filter(Boolean).join(", ") || s?.postalCode || "";

const finiteCents = (n: unknown) => (typeof n === "number" && Number.isFinite(n) ? n : null);

export function ActionCard({
  action,
  onDone,
  onReply,
  interactive = false,
}: {
  action: AssistantAction;
  onDone: (kind: "navigate" | "tour") => void;
  onReply?: (text: string) => void;
  interactive?: boolean;
}) {
  const router = useRouter();

  if (action.type === "mover") return <MoverCardView mover={action.mover} onReply={interactive ? onReply : undefined} />;

  if (action.type === "navigate") {
    if (!/^\/app(\/|$)/.test(action.href)) return null;
    return (
      <Button
        variant="tonal"
        size="sm"
        className="self-start"
        trailing={<Icon icon={arrowForwardIcon} size={18} />}
        onClick={() => {
          router.push(action.href);
          onDone("navigate");
        }}
      >
        {action.label}
      </Button>
    );
  }

  if (action.type === "start_tour") {
    return (
      <Button
        variant="tonal"
        size="sm"
        className="self-start"
        leading={<Icon icon={travelExploreIcon} size={18} />}
        onClick={() => {
          startTour(action.tourId);
          onDone("tour");
        }}
      >
        {action.label}
      </Button>
    );
  }

  if (action.type === "card") return <ResultCardView card={action.card} onOpen={() => onDone("navigate")} />;

  if (action.type === "reply") return null;

  if (action.type === "prefill_load") {
    const p = action.prefill;
    const category = categories.find((c) => c.key === p.category);
    const from = place(p.pickup);
    const to = place(p.dropoff);
    return (
      <div className="border-outline-variant bg-surface flex flex-col gap-3 rounded-md border p-4">
        <div className="flex items-start gap-3">
          <span className="bg-secondary-container text-on-secondary-container mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-sm">
            <Icon icon={inventory2Icon} size={20} />
          </span>
          <div className="min-w-0">
            <p className="text-label-md text-on-surface-variant">New load draft</p>
            <p className="text-title-sm text-on-surface">{p.title || category?.name || "Load"}</p>
            {(from || to) && (
              <p className="text-body-md text-on-surface-variant">
                {from || "Pickup to add"} → {to || "Delivery to add"}
              </p>
            )}
          </div>
        </div>
        <Button
          size="sm"
          className="self-start"
          trailing={<Icon icon={arrowForwardIcon} size={18} />}
          onClick={() => {
            storeLoadPrefill(p);
            if (!announcePrefill("load")) router.push("/app/loads/new?prefill=ai");
            onDone("navigate");
          }}
        >
          {action.label}
        </Button>
      </div>
    );
  }

  if (action.type !== "prefill_bid") return null;
  const bidCents = finiteCents(Math.round(Number(action.amount) * 100));
  if (bidCents === null || !action.publicId) return null;

  return (
    <div className="border-outline-variant bg-surface flex flex-col gap-3 rounded-md border p-4">
      <div className="flex items-start gap-3">
        <span className="bg-secondary-container text-on-secondary-container mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-sm">
          <Icon icon={gavelIcon} size={20} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-label-md text-on-surface-variant">Bid draft on {action.publicId}</p>
          <p className="text-title-md text-on-surface tabular-nums">
            {formatUsd(bidCents)}{" "}
            <span className="text-body-md text-on-surface-variant">you receive</span>
          </p>
          <p className="text-body-md text-on-surface-variant mt-1 line-clamp-3">{action.message}</p>
        </div>
      </div>
      <Button
        size="sm"
        className="self-start"
        trailing={<Icon icon={arrowForwardIcon} size={18} />}
        onClick={() => {
          storeBidPrefill(action.publicId, { amount: action.amount, message: action.message });
          if (!announcePrefill("bid", action.publicId))
            router.push(`/app/board/${action.publicId}?prefill=ai`);
          onDone("navigate");
        }}
      >
        {action.label}
      </Button>
    </div>
  );
}

function ResultCardView({ card, onOpen }: { card: ResultCard; onOpen: () => void }) {
  const router = useRouter();
  const href = card.href && /^\/app(\/|$)/.test(card.href) ? card.href : null;
  return (
    <div className="border-outline-variant bg-surface flex flex-col gap-2 rounded-md border p-4">
      <div className="min-w-0">
        {card.eyebrow && <p className="text-label-md text-on-surface-variant capitalize">{card.eyebrow}</p>}
        <p className="text-title-sm text-on-surface break-words">{card.title}</p>
        {card.subtitle && <p className="text-body-md text-on-surface-variant">{card.subtitle}</p>}
      </div>
      {card.lines && card.lines.length > 0 && (
        <ul className="text-body-sm text-on-surface-variant flex flex-col gap-0.5">
          {card.lines.map((line, i) => (
            <li key={i}>{line}</li>
          ))}
        </ul>
      )}
      {href && (
        <Button
          variant="tonal"
          size="sm"
          className="self-start"
          trailing={<Icon icon={arrowForwardIcon} size={18} />}
          onClick={() => {
            router.push(href);
            onOpen();
          }}
        >
          {card.hrefLabel ?? "Open"}
        </Button>
      )}
    </div>
  );
}

export function QuickReplies({
  replies,
  onReply,
}: {
  replies: Extract<AssistantAction, { type: "reply" }>[];
  onReply: (text: string) => void;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      {replies.map((r, i) => (
        <Button key={i} variant={r.tone === "primary" ? "filled" : "outlined"} size="sm" onClick={() => onReply(r.text)}>
          {r.label}
        </Button>
      ))}
    </div>
  );
}

function MoverCardView({ mover, onReply }: { mover: MoverCard; onReply?: (text: string) => void }) {
  const total = finiteCents(mover.totalCents);
  const reserve = finiteCents(mover.reserveCents);
  return (
    <div className="border-outline-variant bg-surface flex flex-col gap-3 rounded-md border p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-label-md text-on-surface-variant">
            #{mover.rank}
            {mover.labels.length > 0 && ` · ${mover.labels.join(", ")}`}
          </p>
          <p className="text-title-sm text-on-surface break-words">{mover.name}</p>
          <p className="text-body-sm text-on-surface-variant mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5">
            <span className={cn("inline-flex items-center gap-1", mover.verified ? "text-primary" : "text-on-surface-variant")}>
              <Icon icon={verifiedIcon} size={16} />
              {mover.verified ? "FMCSA verified" : "Verification in review"}
            </span>
            <span className="inline-flex items-center gap-1">
              <Icon icon={starIcon} size={16} />
              {mover.rating !== null && mover.reviewCount > 0 ? `${mover.rating.toFixed(1)} (${mover.reviewCount} review${mover.reviewCount === 1 ? "" : "s"})` : "New on AllShip"}
            </span>
            <span>
              {mover.completedLoads} completed load{mover.completedLoads === 1 ? "" : "s"}
            </span>
          </p>
        </div>
      </div>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <p>
          <span className="text-label-md text-on-surface-variant block">Reserve today</span>
          <span className="text-title-lg text-on-surface block tabular-nums">{reserve !== null ? formatUsd(reserve) : "—"}</span>
          <span className="text-body-sm text-on-surface-variant block">{total !== null ? `${formatUsd(total)} total, rest on delivery` : "Total shown on the load page"}</span>
        </p>
        {onReply && total !== null && (
          <Button size="sm" variant={mover.rank === 1 ? "filled" : "tonal"} onClick={() => onReply(mover.bookText)} aria-label={`Book ${mover.name} for ${formatUsd(total)} total`}>
            Book for {formatUsd(total, true)}
          </Button>
        )}
      </div>
    </div>
  );
}
