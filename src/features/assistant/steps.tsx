"use client";

import { useState } from "react";
import { Icon } from "@/components/ui/icon";
import { checkIcon, closeIcon, keyboardArrowDownIcon } from "@/components/ui/icons.generated";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/cn";
import type { Step, StepStatus } from "@/server/ai/types";

function StatusIcon({ status, size = 16 }: { status: StepStatus; size?: number }) {
  if (status === "running") return <Spinner size={size - 2} className="text-primary" />;
  if (status === "done") return <Icon icon={checkIcon} size={size} className="text-primary" />;
  if (status === "error") return <Icon icon={closeIcon} size={size} className="text-error" />;
  return <span className="border-outline block rounded-full border" style={{ width: size - 4, height: size - 4 }} />;
}

export function WorkingSteps({ steps, live }: { steps: Step[]; live: boolean }) {
  const running = steps.some((s) => s.status === "running");
  const [open, setOpen] = useState<boolean | null>(null);
  const expanded = open ?? (live || running);
  if (steps.length === 0) return null;
  const visible = expanded ? steps : [];
  return (
    <div className="flex flex-col gap-1.5">
      <button
        type="button"
        onClick={() => setOpen(!expanded)}
        aria-expanded={expanded}
        className="text-label-lg text-on-surface-variant hover:text-on-surface flex w-fit cursor-pointer items-center gap-1.5 rounded-full py-0.5"
      >
        {running ? <Spinner size={14} className="text-primary" /> : <Icon icon={checkIcon} size={16} className="text-primary" />}
        <span className={cn(running && "animate-pulse motion-reduce:animate-none")}>{running ? "Working…" : `Worked through ${steps.length} step${steps.length === 1 ? "" : "s"}`}</span>
        <Icon icon={keyboardArrowDownIcon} size={18} className={cn("transition-transform duration-200 motion-reduce:transition-none", expanded && "rotate-180")} />
      </button>
      {visible.length > 0 && (
        <ol className="border-outline-variant ml-[7px] flex flex-col gap-1 border-l pl-3" aria-live="polite">
          {visible.map((step) => (
            <li key={step.id} className="text-body-md text-on-surface-variant animate-message-in flex items-center gap-2 motion-reduce:animate-none">
              <span className="flex size-4 shrink-0 items-center justify-center">
                <StatusIcon status={step.status} />
              </span>
              <span className={cn(step.status === "running" && "text-on-surface")}>
                {step.label}
                {step.status === "running" ? "…" : ""}
              </span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

export function PlanSteps({ title, steps }: { title?: string; steps: Step[] }) {
  if (steps.length === 0) return null;
  const finished = steps.every((s) => s.status === "done");
  return (
    <div className="border-outline-variant bg-surface-container-low animate-message-in flex flex-col gap-2 rounded-md border p-4 motion-reduce:animate-none">
      <p className="text-label-md text-on-surface-variant">{finished ? "Done" : (title ?? "Plan")}</p>
      <ol className="flex flex-col gap-1.5">
        {steps.map((step, i) => (
          <li key={step.id} className="text-body-md flex items-start gap-2.5">
            <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center">
              {step.status === "pending" ? <span className="text-label-md text-on-surface-variant tabular-nums">{i + 1}.</span> : <StatusIcon status={step.status} size={18} />}
            </span>
            <span className={cn(step.status === "pending" ? "text-on-surface-variant" : step.status === "error" ? "text-error" : "text-on-surface")}>{step.label}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}
