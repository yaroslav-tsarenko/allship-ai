"use client";

import { useAction } from "next-safe-action/hooks";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { SegmentedButton } from "@/components/ui/segmented-button";
import { SelectField } from "@/components/ui/select-field";
import { TextArea } from "@/components/ui/text-area";
import { TextField } from "@/components/ui/text-field";
import { disputeReasonLabels, type DisputeReasonValue } from "@/features/disputes/reasons";
import { adminDeleteLoadAction, adminLoadStatusAction, adminOpenDisputeAction, adminUpdateLoadAction } from "@/server/actions/admin-manage";
import { loadDateIssues, parseUsdToCents, type AdminLoadAction } from "./load-admin";

type ActionResult = { serverError?: string; validationErrors?: unknown } | undefined;

function ReasonDialog({
  trigger,
  title,
  description,
  confirmLabel,
  danger,
  pending,
  onConfirm,
  children,
}: {
  trigger: (open: () => void) => ReactNode;
  title: string;
  description: ReactNode;
  confirmLabel: string;
  danger?: boolean;
  pending: boolean;
  onConfirm: (reason: string) => Promise<boolean>;
  children?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string>();
  const confirm = async () => {
    if (reason.trim().length < 5) return void setError("Give a reason in at least 5 characters. It's saved in the audit log.");
    if (await onConfirm(reason.trim())) {
      setOpen(false);
      setReason("");
    }
  };
  return (
    <>
      {trigger(() => setOpen(true))}
      <Dialog
        open={open}
        onOpenChange={setOpen}
        title={title}
        description={description}
        actions={
          <>
            <Button variant="text" onClick={() => setOpen(false)}>
              Go back
            </Button>
            <Button variant={danger ? "danger" : "filled"} onClick={confirm} loading={pending}>
              {confirmLabel}
            </Button>
          </>
        }
      >
        {children}
        <TextArea
          label="Reason"
          required
          rows={3}
          maxLength={500}
          value={reason}
          error={error}
          onChange={(e) => {
            setReason(e.target.value);
            setError(undefined);
          }}
        />
      </Dialog>
    </>
  );
}

function handled(res: ActionResult) {
  if (res?.serverError) {
    toast.error(res.serverError);
    return false;
  }
  if (res?.validationErrors) {
    toast.error("Check the form and try again.");
    return false;
  }
  return true;
}

const statusCopy: Record<AdminLoadAction, { button: string; title: string; description: string; confirm: string; done: string; danger?: boolean }> = {
  cancel: { button: "Cancel load", title: "Cancel this load?", description: "Active bids are declined and any unpaid checkout is voided. The shipper sees the reason.", confirm: "Cancel load", done: "Load cancelled.", danger: true },
  reopen: { button: "Reopen for bids", title: "Reopen this load for bids?", description: "The load goes back on the marketplace with a fresh bidding window. Any previous carrier and accepted bid are cleared.", confirm: "Reopen", done: "Load is open for bids." },
  complete: { button: "Mark completed", title: "Mark this load completed?", description: "Use this when the shipper confirmed delivery outside the app. The carrier payout is released the same way as a shipper confirmation.", confirm: "Mark completed", done: "Load marked completed." },
};

export function LoadStatusActions({ loadId, actions }: { loadId: string; actions: AdminLoadAction[] }) {
  const router = useRouter();
  const { executeAsync, isPending } = useAction(adminLoadStatusAction);
  return (
    <>
      {actions.map((action) => {
        const copy = statusCopy[action];
        return (
          <ReasonDialog
            key={action}
            title={copy.title}
            description={copy.description}
            confirmLabel={copy.confirm}
            danger={copy.danger}
            pending={isPending}
            trigger={(open) => (
              <Button variant={copy.danger ? "outlined" : "tonal"} onClick={open}>
                {copy.button}
              </Button>
            )}
            onConfirm={async (reason) => {
              const ok = handled(await executeAsync({ loadId, action, reason }));
              if (ok) {
                toast.success(copy.done);
                router.refresh();
              }
              return ok;
            }}
          />
        );
      })}
    </>
  );
}

export function DeleteLoadButton({ loadId, publicId, blocker }: { loadId: string; publicId: string; blocker: string | null }) {
  const router = useRouter();
  const { executeAsync, isPending } = useAction(adminDeleteLoadAction);
  if (blocker) {
    return (
      <Button variant="text" disabled title={blocker}>
        Delete
      </Button>
    );
  }
  return (
    <ReasonDialog
      title={`Delete ${publicId}?`}
      description="The load, its bids, events, photos, conversations and messages, reviews and disputes are removed for good. Only the audit log keeps a record. This can't be undone."
      confirmLabel="Delete for good"
      danger
      pending={isPending}
      trigger={(open) => (
        <Button variant="text" onClick={open}>
          Delete
        </Button>
      )}
      onConfirm={async (reason) => {
        const ok = handled(await executeAsync({ loadId, reason }));
        if (ok) {
          toast.success(`${publicId} deleted.`);
          router.push("/admin/loads");
          router.refresh();
        }
        return ok;
      }}
    />
  );
}

type EditValues = { title: string; notes: string; targetPrice: string; pickupStart: string; pickupEnd: string; dropoffStart: string; dropoffEnd: string };

export function EditLoadButton({ loadId, initial }: { loadId: string; initial: EditValues }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [values, setValues] = useState(initial);
  const [errors, setErrors] = useState<Partial<Record<keyof EditValues, string>>>({});
  const { executeAsync, isPending } = useAction(adminUpdateLoadAction);
  const set = (patch: Partial<EditValues>) => {
    setValues((v) => ({ ...v, ...patch }));
    setErrors({});
  };

  const submit = async () => {
    const next: typeof errors = {};
    if (values.title.trim().length < 4) next.title = "Give the load a short title";
    const price = values.targetPrice.trim() ? parseUsdToCents(values.targetPrice) : null;
    if (values.targetPrice.trim() && price === null) next.targetPrice = "Enter an amount in dollars";
    for (const issue of loadDateIssues({ windowStart: values.pickupStart, windowEnd: values.pickupEnd || undefined }, { windowStart: values.dropoffStart, windowEnd: values.dropoffEnd || undefined })) next[issue.field] ??= issue.message;
    setErrors(next);
    if (Object.keys(next).length) return;
    const res = await executeAsync({
      loadId,
      title: values.title.trim(),
      notes: values.notes.trim() || undefined,
      targetPriceCents: price,
      pickupStart: values.pickupStart,
      pickupEnd: values.pickupEnd || undefined,
      dropoffStart: values.dropoffStart,
      dropoffEnd: values.dropoffEnd || undefined,
    });
    if (res?.validationErrors) {
      const v = res.validationErrors as Record<string, { _errors?: string[] } | undefined>;
      setErrors({ title: v.title?._errors?.[0], notes: v.notes?._errors?.[0] });
    }
    if (!handled(res)) return;
    toast.success(res?.data?.changed.length ? "Load updated." : "Nothing changed.");
    setOpen(false);
    router.refresh();
  };

  return (
    <>
      <Button
        variant="tonal"
        onClick={() => {
          setValues(initial);
          setErrors({});
          setOpen(true);
        }}
      >
        Edit
      </Button>
      <Dialog
        open={open}
        onOpenChange={setOpen}
        title="Edit load"
        description="Changes show to carriers right away and are recorded in the activity log."
        actions={
          <>
            <Button variant="text" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button onClick={submit} loading={isPending}>
              Save changes
            </Button>
          </>
        }
      >
        <TextField label="Title" required maxLength={100} value={values.title} error={errors.title} onChange={(e) => set({ title: e.target.value })} />
        <TextArea label="Notes for carriers" rows={3} maxLength={2000} value={values.notes} error={errors.notes} onChange={(e) => set({ notes: e.target.value })} />
        <TextField label="Target price (USD, optional)" inputMode="decimal" leading={<span className="text-body-lg">$</span>} value={values.targetPrice} error={errors.targetPrice} onChange={(e) => set({ targetPrice: e.target.value })} />
        <div className="grid gap-4 medium:grid-cols-2">
          <TextField label="Earliest pickup" type="date" required value={values.pickupStart} error={errors.pickupStart} onChange={(e) => set({ pickupStart: e.target.value })} />
          <TextField label="Latest pickup" type="date" value={values.pickupEnd} error={errors.pickupEnd} onChange={(e) => set({ pickupEnd: e.target.value })} />
          <TextField label="Earliest delivery" type="date" required value={values.dropoffStart} error={errors.dropoffStart} onChange={(e) => set({ dropoffStart: e.target.value })} />
          <TextField label="Latest delivery" type="date" value={values.dropoffEnd} error={errors.dropoffEnd} onChange={(e) => set({ dropoffEnd: e.target.value })} />
        </div>
      </Dialog>
    </>
  );
}

const reasonOptions = (Object.keys(disputeReasonLabels) as DisputeReasonValue[]).map((value) => ({ value, label: disputeReasonLabels[value] }));

export function OpenDisputeButton({ loadId, canCarrier, shipperOnly }: { loadId: string; canCarrier: boolean; shipperOnly: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [side, setSide] = useState<"shipper" | "carrier">("shipper");
  const [reason, setReason] = useState<DisputeReasonValue>(reasonOptions[0]!.value);
  const [details, setDetails] = useState("");
  const [error, setError] = useState<string>();
  const { executeAsync, isPending } = useAction(adminOpenDisputeAction);
  const carrierAllowed = canCarrier && !shipperOnly;

  const submit = async () => {
    if (details.trim().length < 30) return void setError("Describe what happened in at least 30 characters.");
    const res = await executeAsync({ loadId, onBehalfOf: carrierAllowed ? side : "shipper", reason, details: details.trim() });
    if (res?.validationErrors) {
      const v = res.validationErrors as Record<string, { _errors?: string[] } | undefined>;
      setError(v.details?._errors?.[0]);
    }
    if (!handled(res)) return;
    toast.success("Dispute opened. Both parties were notified.");
    setOpen(false);
    setDetails("");
    router.push(`/admin/disputes/${res?.data?.id}`);
  };

  return (
    <>
      <Button variant="outlined" onClick={() => setOpen(true)}>
        Open dispute
      </Button>
      <Dialog
        open={open}
        onOpenChange={setOpen}
        title="Open a dispute"
        description="The load moves to In dispute, the carrier payout is held, and both parties are notified that our team opened it."
        actions={
          <>
            <Button variant="text" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button variant="danger" onClick={submit} loading={isPending}>
              Open dispute
            </Button>
          </>
        }
      >
        {carrierAllowed ? (
          <SegmentedButton
            label="On behalf of"
            value={side}
            onChange={setSide}
            options={[
              { value: "shipper", label: "Shipper" },
              { value: "carrier", label: "Carrier" },
            ]}
          />
        ) : (
          <p className="text-body-md text-on-surface-variant">{shipperOnly ? "Delivered loads can only be disputed for the shipper." : "Opened on behalf of the shipper."}</p>
        )}
        <SelectField label="Reason" value={reason} options={reasonOptions} onChange={(e) => setReason(e.target.value as DisputeReasonValue)} />
        <TextArea
          label="What happened"
          required
          rows={4}
          maxLength={4000}
          value={details}
          error={error}
          supportingText="Shared with both parties. No phone numbers or emails."
          onChange={(e) => {
            setDetails(e.target.value);
            setError(undefined);
          }}
        />
      </Dialog>
    </>
  );
}
