"use client";

import { useAction } from "next-safe-action/hooks";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog } from "@/components/ui/dialog";
import { Icon } from "@/components/ui/icon";
import { addIcon } from "@/components/ui/icons.generated";
import { TextField } from "@/components/ui/text-field";
import { createCarrierAction } from "@/server/actions/admin-carriers";
import { blankCompany, companyPayload, CompanyFields, issuesToErrors, type CompanyDraft, type FieldErrors } from "./carrier-fields";
import { adminFmcsaStatuses, createCarrierSchema } from "./carrier-schema";

const blankOwner = { ownerFirstName: "", ownerLastName: "", ownerEmail: "", ownerPhone: "", sendSignInLink: true };

export function CreateCarrierDialog() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [company, setCompany] = useState<CompanyDraft>(blankCompany);
  const [owner, setOwner] = useState(blankOwner);
  const [errors, setErrors] = useState<FieldErrors>({});
  const { executeAsync, isPending } = useAction(createCarrierAction);

  const reset = () => {
    setCompany(blankCompany);
    setOwner(blankOwner);
    setErrors({});
  };

  const patchCompany = (patch: Partial<CompanyDraft>) => {
    setCompany((c) => ({ ...c, ...patch }));
    setErrors({});
  };

  const patchOwner = (patch: Partial<typeof blankOwner>) => {
    setOwner((o) => ({ ...o, ...patch }));
    setErrors({});
  };

  const submit = async () => {
    const parsed = createCarrierSchema.safeParse({ ...companyPayload(company), fmcsaStatus: company.fmcsaStatus, ...owner });
    if (!parsed.success) {
      setErrors(issuesToErrors(parsed.error.issues));
      return void toast.error("Check the highlighted fields.");
    }
    const res = await executeAsync({ ...companyPayload(company), fmcsaStatus: parsed.data.fmcsaStatus, ...owner });
    if (res?.serverError) return void toast.error(res.serverError);
    if (res?.validationErrors || !res?.data) return void toast.error("Check the form and try again.");
    toast.success(
      owner.sendSignInLink
        ? res.data.emailed
          ? `Created ${parsed.data.legalName}. A link to set a password was sent to ${parsed.data.ownerEmail}.`
          : `Created ${parsed.data.legalName}, but the email to the owner failed.`
        : `Created ${parsed.data.legalName}.`,
    );
    setOpen(false);
    reset();
    router.push(`/admin/carriers/${encodeURIComponent(res.data.orgId)}`);
  };

  return (
    <>
      <Button onClick={() => setOpen(true)} leading={<Icon icon={addIcon} size={18} />}>
        New carrier
      </Button>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) reset();
        }}
        className="max-w-[720px]"
        title="New carrier"
        description="Creates the company, its owner account and the carrier profile. The owner signs in through the emailed link or a password reset."
        actions={
          <>
            <Button variant="text" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button onClick={submit} loading={isPending}>
              Create carrier
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-6">
          <CompanyFields value={company} onChange={patchCompany} errors={errors} statusOptions={adminFmcsaStatuses} />
          <fieldset className="flex flex-col gap-4">
            <legend className="mb-3 text-title-md text-on-surface">Owner</legend>
            <div className="grid gap-4 medium:grid-cols-2">
              <TextField label="First name" required value={owner.ownerFirstName} error={errors.ownerFirstName} onChange={(e) => patchOwner({ ownerFirstName: e.target.value })} />
              <TextField label="Last name" required value={owner.ownerLastName} error={errors.ownerLastName} onChange={(e) => patchOwner({ ownerLastName: e.target.value })} />
              <TextField label="Email" type="email" required autoComplete="off" value={owner.ownerEmail} error={errors.ownerEmail} onChange={(e) => patchOwner({ ownerEmail: e.target.value })} />
              <TextField label="Phone" type="tel" value={owner.ownerPhone} error={errors.ownerPhone} onChange={(e) => patchOwner({ ownerPhone: e.target.value })} />
            </div>
            <Checkbox
              label="Email the owner a link to set their password and sign in"
              checked={owner.sendSignInLink}
              onCheckedChange={(v) => patchOwner({ sendSignInLink: v === true })}
            />
          </fieldset>
        </div>
      </Dialog>
    </>
  );
}
