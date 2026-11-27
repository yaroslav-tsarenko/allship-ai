"use client";

import { useAction } from "next-safe-action/hooks";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import { assignDriverAction } from "@/server/actions/trips";

type Person = { userId: string; name: string; role: string; phone?: string | null; activeTrips?: number };

const roleLabel: Record<string, string> = { owner: "Owner", dispatcher: "Dispatcher", driver: "Driver" };
const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("") || "?";

export function AssignDriver({ loadId, people, currentDriverId, selfId }: { loadId: string; people: Person[]; currentDriverId: string | null; selfId: string }) {
  const router = useRouter();
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { executeAsync } = useAction(assignDriverAction);
  const sorted = [...people].sort(
    (a, b) => Number(b.userId === currentDriverId) - Number(a.userId === currentDriverId) || Number(a.role !== "driver") - Number(b.role !== "driver") || (a.activeTrips ?? 0) - (b.activeTrips ?? 0) || a.name.localeCompare(b.name),
  );

  const assign = async (person: Person) => {
    setError(null);
    setPending(person.userId);
    const result = await executeAsync({ loadId, driverId: person.userId });
    setPending(null);
    if (result?.serverError) return setError(result.serverError);
    toast(currentDriverId ? `Reassigned to ${person.name}. We emailed them the trip.` : `${person.name} is assigned. We emailed them the trip.`);
    router.refresh();
  };

  return (
    <div className="flex flex-col gap-2">
      <ul className="flex flex-col gap-2" aria-label="Your team">
        {sorted.map((p) => {
          const current = p.userId === currentDriverId;
          const busy = (p.activeTrips ?? 0) > (current ? 1 : 0);
          return (
            <li key={p.userId} className={cn("flex items-center gap-3 rounded-lg border px-3 py-3", current ? "border-primary bg-primary-container/30" : "border-outline-variant")}>
              <span aria-hidden="true" className="inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-secondary-container text-label-lg font-medium text-on-secondary-container">
                {initials(p.name)}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-body-lg text-on-surface">
                  {p.name}
                  {p.userId === selfId ? " (you)" : ""}
                </span>
                <span className="block truncate text-body-sm text-on-surface-variant">
                  {roleLabel[p.role] ?? p.role}
                  {p.phone ? ` · ${p.phone}` : ""}
                  {" · "}
                  <span className={busy ? "text-tertiary" : "text-success"}>{busy ? `On ${p.activeTrips} trip${p.activeTrips === 1 ? "" : "s"}` : "Available"}</span>
                </span>
              </span>
              {current ? (
                <span className="shrink-0 rounded-full bg-primary px-3 py-1.5 text-label-md font-medium text-on-primary">Assigned</span>
              ) : (
                <Button size="sm" variant={currentDriverId ? "tonal" : "filled"} loading={pending === p.userId} disabled={pending !== null} onClick={() => assign(p)} className="shrink-0">
                  {currentDriverId ? "Switch" : "Assign"}
                </Button>
              )}
            </li>
          );
        })}
      </ul>
      {error && (
        <p role="alert" className="text-body-md text-error">
          {error}
        </p>
      )}
    </div>
  );
}
