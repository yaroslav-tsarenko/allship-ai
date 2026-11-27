"use client";

import { useAction } from "next-safe-action/hooks";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Icon } from "@/components/ui/icon";
import { deleteIcon, lockIcon, visibilityIcon, visibilityOffIcon } from "@/components/ui/icons.generated";
import { TextArea } from "@/components/ui/text-area";
import { TextField } from "@/components/ui/text-field";
import { deleteCarrierAction, setCarrierHiddenAction, setCarrierSuspendedAction } from "@/server/actions/admin-carriers";

type Mode = "delete" | "suspend" | "unsuspend" | null;

export function CarrierManageActions({ orgId, legalName, hidden, suspended, blockers }: { orgId: string; legalName: string; hidden: boolean; suspended: boolean; blockers: string[] }) {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>(null);
  const [confirmName, setConfirmName] = useState("");
  const [note, setNote] = useState("");
  const hide = useAction(setCarrierHiddenAction);
  const suspend = useAction(setCarrierSuspendedAction);
  const remove = useAction(deleteCarrierAction);

  const openMode = (m: Mode) => {
    setMode(m);
    setConfirmName("");
    setNote("");
  };

  const toggleHidden = async (next: boolean) => {
    const res = await hide.executeAsync({ orgId, hidden: next });
    if (res?.serverError) return void toast.error(res.serverError);
    toast(next ? "Hidden from the marketplace." : "Visible in the marketplace again.");
    if (mode === "delete") setMode(null);
    router.refresh();
  };

  const runSuspend = async (next: boolean) => {
    const res = await suspend.executeAsync({ orgId, suspended: next, note: note.trim() || undefined });
    if (res?.serverError) return void toast.error(res.serverError);
    toast(next ? `Suspended ${res?.data?.members ?? 0} member accounts.` : `Reactivated ${res?.data?.members ?? 0} member accounts.`);
    setMode(null);
    router.refresh();
  };

  const runDelete = async () => {
    const res = await remove.executeAsync({ orgId, confirmName });
    if (res?.serverError) return void toast.error(res.serverError);
    const removed = res?.data?.deletedUsers ?? 0;
    toast.success(removed ? `Deleted ${legalName} and ${removed === 1 ? "the owner's unused account" : `${removed} unused owner accounts`}.` : `Deleted ${legalName}.`);
    setMode(null);
    router.push("/admin/carriers");
  };

  const blocked = blockers.length > 0;
  const nameMatches = confirmName.trim().toLowerCase() === legalName.trim().toLowerCase();

  return (
    <>
      <div className="flex flex-wrap gap-2">
        <Button variant="outlined" onClick={() => toggleHidden(!hidden)} loading={hide.isPending} leading={<Icon icon={hidden ? visibilityIcon : visibilityOffIcon} size={18} />}>
          {hidden ? "Show in marketplace" : "Hide from marketplace"}
        </Button>
        <Button variant="outlined" onClick={() => openMode(suspended ? "unsuspend" : "suspend")} leading={<Icon icon={lockIcon} size={18} />}>
          {suspended ? "Reactivate" : "Suspend"}
        </Button>
        <Button variant="text" className="text-error" onClick={() => openMode("delete")} leading={<Icon icon={deleteIcon} size={18} />}>
          Delete carrier
        </Button>
      </div>

      <Dialog
        open={mode === "suspend" || mode === "unsuspend"}
        onOpenChange={(o) => !o && setMode(null)}
        title={mode === "unsuspend" ? "Reactivate this carrier?" : "Suspend this carrier?"}
        description={
          mode === "unsuspend" ? (
            <>Members suspended with the company can sign in again. <span className="text-on-surface">{legalName}</span></>
          ) : (
            <>Every member is signed out and blocked from signing in. Loads, bids and payments stay as they are. <span className="text-on-surface">{legalName}</span></>
          )
        }
        actions={
          <>
            <Button variant="text" onClick={() => setMode(null)}>
              Cancel
            </Button>
            <Button variant={mode === "suspend" ? "danger" : "filled"} onClick={() => runSuspend(mode === "suspend")} loading={suspend.isPending}>
              {mode === "unsuspend" ? "Reactivate" : "Suspend"}
            </Button>
          </>
        }
      >
        <TextArea label="Internal note (optional)" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} showCount rows={3} supportingText="Saved to the audit log." />
      </Dialog>

      <Dialog
        open={mode === "delete"}
        onOpenChange={(o) => !o && setMode(null)}
        title={blocked ? "This carrier can't be deleted" : "Delete this carrier?"}
        description={
          blocked ? (
            <>
              <span className="text-on-surface">{legalName}</span> has {blockers.join(", ")}. Records tied to money and loads have to stay. Hide the company from the marketplace or suspend its members instead.
            </>
          ) : (
            <>
              Removes the company, its profile, rate tiers and memberships. Owner accounts with no other activity are deleted too. This can&rsquo;t be undone.
            </>
          )
        }
        actions={
          blocked ? (
            <>
              <Button variant="text" onClick={() => setMode(null)}>
                Close
              </Button>
              {!hidden && (
                <Button variant="outlined" onClick={() => toggleHidden(true)} loading={hide.isPending}>
                  Hide from marketplace
                </Button>
              )}
              {!suspended && (
                <Button variant="danger" onClick={() => setMode("suspend")}>
                  Suspend
                </Button>
              )}
            </>
          ) : (
            <>
              <Button variant="text" onClick={() => setMode(null)}>
                Cancel
              </Button>
              <Button variant="danger" onClick={runDelete} loading={remove.isPending} disabled={!nameMatches}>
                Delete carrier
              </Button>
            </>
          )
        }
      >
        {!blocked && (
          <TextField label="Type the legal name to confirm" autoComplete="off" value={confirmName} onChange={(e) => setConfirmName(e.target.value)} supportingText={legalName} />
        )}
      </Dialog>
    </>
  );
}
