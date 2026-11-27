"use client";

import { useAction } from "next-safe-action/hooks";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Icon } from "@/components/ui/icon";
import { addIcon, deleteIcon, editIcon } from "@/components/ui/icons.generated";
import { TextField } from "@/components/ui/text-field";
import { validateTiers, type RateTier } from "@/features/moving/pricing";
import { updateCarrierAction } from "@/server/actions/admin-carriers";
import { companyPayload, CompanyFields, issuesToErrors, type CompanyDraft, type FieldErrors } from "./carrier-fields";
import { dollarsToCents, editableFmcsaStatuses, MAX_TIERS, updateCarrierSchema } from "./carrier-schema";

type TierDraft = { key: number; from: string; to: string; rate: string };

const toInt = (v: string) => (v.trim() === "" ? NaN : Number(v.trim()));

let nextKey = 1;

export function EditCarrierDialog({ orgId, initial, tiers: initialTiers }: { orgId: string; initial: CompanyDraft; tiers: RateTier[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [company, setCompany] = useState(initial);
  const [tiers, setTiers] = useState<TierDraft[]>([]);
  const [errors, setErrors] = useState<FieldErrors>({});
  const { executeAsync, isPending } = useAction(updateCarrierAction);

  const parsedTiers: RateTier[] = tiers.map((t) => ({ fromMiles: toInt(t.from), toMiles: toInt(t.to), ratePerCuFtCents: dollarsToCents(t.rate) }));
  const issues = validateTiers(parsedTiers);
  const issueFor = (i: number) => issues.find((x) => x.index === i)?.message;

  const start = () => {
    setCompany(initial);
    setTiers(initialTiers.map((t) => ({ key: nextKey++, from: String(t.fromMiles), to: String(t.toMiles), rate: (t.ratePerCuFtCents / 100).toFixed(2) })));
    setErrors({});
    setOpen(true);
  };

  const patch = (p: Partial<CompanyDraft>) => {
    setCompany((c) => ({ ...c, ...p }));
    setErrors({});
  };

  const addTier = () => {
    const last = parsedTiers.at(-1);
    const from = last && Number.isFinite(last.toMiles) ? last.toMiles + 1 : 0;
    setTiers((all) => [...all, { key: nextKey++, from: String(from), to: String(from + 499), rate: "" }]);
  };

  const submit = async () => {
    if (issues.length) return void toast.error("Fix the highlighted rate tiers first.");
    const payload = { orgId, ...companyPayload(company), fmcsaStatus: company.fmcsaStatus, tiers: parsedTiers };
    const parsed = updateCarrierSchema.safeParse(payload);
    if (!parsed.success) {
      setErrors(issuesToErrors(parsed.error.issues));
      return void toast.error("Check the highlighted fields.");
    }
    const res = await executeAsync({ ...payload, fmcsaStatus: parsed.data.fmcsaStatus });
    if (res?.serverError) return void toast.error(res.serverError);
    if (res?.validationErrors) return void toast.error("Check the form and try again.");
    toast.success("Company saved.");
    setOpen(false);
    router.refresh();
  };

  return (
    <>
      <Button variant="outlined" size="sm" onClick={start} leading={<Icon icon={editIcon} size={18} />}>
        Edit company
      </Button>
      <Dialog
        open={open}
        onOpenChange={setOpen}
        className="max-w-[720px]"
        title="Edit company"
        description="Changes apply right away and are saved to the audit log. Use Approve or Reject to change verification and notify the carrier."
        actions={
          <>
            <Button variant="text" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button onClick={submit} loading={isPending}>
              Save
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-6">
          <CompanyFields value={company} onChange={patch} errors={errors} statusOptions={editableFmcsaStatuses} />
          <fieldset className="flex flex-col gap-3">
            <legend className="mb-1 text-title-md text-on-surface">Rate per cubic foot by distance</legend>
            <p className="text-body-md text-on-surface-variant">Whole road miles, no overlaps. Used for instant quotes.</p>
            {tiers.length === 0 && <p className="rounded-sm bg-surface-container p-4 text-body-md text-on-surface-variant">No rate tiers. The carrier can&rsquo;t quote instantly until one is added.</p>}
            {tiers.map((t, i) => {
              const err = issueFor(i);
              const set = (p: Partial<TierDraft>) => setTiers((all) => all.map((x) => (x.key === t.key ? { ...x, ...p } : x)));
              return (
                <div key={t.key} role="group" aria-label={`Tier ${i + 1}`} className="grid grid-cols-2 items-start gap-3 medium:grid-cols-[1fr_1fr_1fr_auto]">
                  <TextField label="From, mi" inputMode="numeric" value={t.from} onChange={(e) => set({ from: e.target.value })} error={err ? " " : undefined} />
                  <TextField label="To, mi" inputMode="numeric" value={t.to} onChange={(e) => set({ to: e.target.value })} error={err ? " " : undefined} />
                  <TextField label="Rate per ft³" inputMode="decimal" leading="$" value={t.rate} onChange={(e) => set({ rate: e.target.value })} error={err} className="col-span-2 medium:col-span-1" />
                  <Button variant="text" onClick={() => setTiers((all) => all.filter((x) => x.key !== t.key))} aria-label={`Remove tier ${i + 1}`} className="col-span-2 justify-self-start medium:col-span-1 medium:mt-2">
                    <Icon icon={deleteIcon} size={20} />
                    Remove
                  </Button>
                </div>
              );
            })}
            <Button variant="tonal" onClick={addTier} className="self-start" disabled={tiers.length >= MAX_TIERS} leading={<Icon icon={addIcon} size={18} />}>
              Add tier
            </Button>
          </fieldset>
        </div>
      </Dialog>
    </>
  );
}
