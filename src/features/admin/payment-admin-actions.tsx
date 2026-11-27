"use client";

import { useAction } from "next-safe-action/hooks";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog } from "@/components/ui/dialog";
import { TextArea } from "@/components/ui/text-area";
import { TextField } from "@/components/ui/text-field";
import { formatUsd } from "@/lib/money";
import { recordManualPaymentAction, recordManualRefundAction } from "@/server/actions/admin-manage";
import { parseUsdToCents } from "./load-admin";

export function RecordManualPaymentButton({ paymentId, amountCents, hasProcessorPayment }: { paymentId: string; amountCents: number; hasProcessorPayment: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState<string>();
  const { executeAsync, isPending } = useAction(recordManualPaymentAction);

  const submit = async () => {
    if (reason.trim().length < 5) return void setError("Say how the money was received, in at least 5 characters.");
    if (!confirmed) return void setError("Confirm the money was received outside the app.");
    const res = await executeAsync({ paymentId, reason: reason.trim() });
    if (res?.serverError) return void toast.error(res.serverError);
    if (res?.validationErrors) return void toast.error("Check the form and try again.");
    toast.success("Payment recorded. The load is booked.");
    setOpen(false);
    router.refresh();
  };

  return (
    <>
      <Button variant="tonal" onClick={() => setOpen(true)}>
        Record manual payment
      </Button>
      <Dialog
        open={open}
        onOpenChange={setOpen}
        title={`Record ${formatUsd(amountCents)} as paid?`}
        description="Use this only for cash, check or other off-platform payments you already received. No card is charged. The load is booked with the accepted bid, the shipper gets the invoice, and the carrier is notified."
        actions={
          <>
            <Button variant="text" onClick={() => setOpen(false)}>
              Go back
            </Button>
            <Button onClick={submit} loading={isPending}>
              Record payment
            </Button>
          </>
        }
      >
        {hasProcessorPayment && (
          <p className="rounded-md bg-warning-container p-3 text-body-md text-on-warning-container">
            This payment already has a Stripe or Square checkout. Make sure it was not charged there too, or void it in that dashboard first.
          </p>
        )}
        <TextArea
          label="How was it paid?"
          required
          rows={3}
          maxLength={500}
          value={reason}
          error={error}
          supportingText="For example: cash on pickup, check #1042. Saved in the audit log."
          onChange={(e) => {
            setReason(e.target.value);
            setError(undefined);
          }}
        />
        <Checkbox label="I confirm the money was received outside the app" checked={confirmed} onCheckedChange={(v) => setConfirmed(v === true)} />
      </Dialog>
    </>
  );
}

export function RecordRefundButton({ paymentId, refundableCents }: { paymentId: string; refundableCents: number }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [errors, setErrors] = useState<{ amount?: string; reason?: string; confirm?: string }>({});
  const { executeAsync, isPending } = useAction(recordManualRefundAction);
  const cents = parseUsdToCents(amount);

  const submit = async () => {
    const next: typeof errors = {};
    if (cents === null || cents <= 0) next.amount = "Enter the refunded amount in USD";
    else if (cents > refundableCents) next.amount = `Can't be more than ${formatUsd(refundableCents)}`;
    if (reason.trim().length < 5) next.reason = "Give a reason in at least 5 characters.";
    if (!confirmed) next.confirm = "Confirm the refund was issued in the payment dashboard.";
    setErrors(next);
    if (Object.keys(next).length || cents === null) return;
    const res = await executeAsync({ paymentId, refundCents: cents, reason: reason.trim() });
    if (res?.serverError) return void toast.error(res.serverError);
    if (res?.validationErrors) return void toast.error("Check the form and try again.");
    toast.success(`Refund of ${formatUsd(cents)} recorded.`);
    setOpen(false);
    setAmount("");
    setReason("");
    setConfirmed(false);
    router.refresh();
  };

  return (
    <>
      <Button variant="outlined" onClick={() => setOpen(true)}>
        Record refund
      </Button>
      <Dialog
        open={open}
        onOpenChange={setOpen}
        title="Record a refund"
        description="This only updates AllShip's records: the payment's refunded amount, its status and the ledger. It does not send money back. Issue the real refund in the Square Dashboard (or Stripe) first. The load status and carrier payout are not changed."
        actions={
          <>
            <Button variant="text" onClick={() => setOpen(false)}>
              Go back
            </Button>
            <Button variant="danger" onClick={submit} loading={isPending}>
              Record refund
            </Button>
          </>
        }
      >
        <TextField
          label="Refunded amount (USD)"
          required
          inputMode="decimal"
          value={amount}
          error={errors.amount}
          leading={<span className="text-body-lg">$</span>}
          supportingText={`Up to ${formatUsd(refundableCents)}.`}
          onChange={(e) => {
            setAmount(e.target.value);
            setErrors((x) => ({ ...x, amount: undefined }));
          }}
        />
        <TextArea
          label="Reason"
          required
          rows={3}
          maxLength={500}
          value={reason}
          error={errors.reason}
          onChange={(e) => {
            setReason(e.target.value);
            setErrors((x) => ({ ...x, reason: undefined }));
          }}
        />
        <Checkbox label="I already issued this refund in the Square Dashboard or Stripe" checked={confirmed} error={errors.confirm} onCheckedChange={(v) => setConfirmed(v === true)} />
      </Dialog>
    </>
  );
}
