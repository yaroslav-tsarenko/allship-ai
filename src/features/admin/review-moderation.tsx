"use client";

import { useAction } from "next-safe-action/hooks";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { TextArea } from "@/components/ui/text-area";
import { deleteReviewAction, setReviewHiddenAction, setReviewReplyAction } from "@/server/actions/admin-manage";

export function ReviewActions({ reviewId, hidden, reply, label }: { reviewId: string; hidden: boolean; reply: string | null; label: string }) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [draft, setDraft] = useState(reply ?? "");
  const [error, setError] = useState<string>();
  const hide = useAction(setReviewHiddenAction);
  const save = useAction(setReviewReplyAction);
  const remove = useAction(deleteReviewAction);

  const toggle = async () => {
    const res = await hide.executeAsync({ reviewId, hidden: !hidden });
    if (res?.serverError) return void toast.error(res.serverError);
    toast.success(hidden ? "Review is public again." : "Review hidden from public pages and ratings.");
    router.refresh();
  };

  const saveReply = async () => {
    const res = await save.executeAsync({ reviewId, reply: draft.trim() || undefined });
    if (res?.serverError) return void toast.error(res.serverError);
    if (res?.validationErrors) {
      const v = res.validationErrors as Record<string, { _errors?: string[] } | undefined>;
      return void setError(v.reply?._errors?.[0] ?? "Check the reply and try again.");
    }
    toast.success(draft.trim() ? "Reply saved." : "Reply removed.");
    setEditing(false);
    router.refresh();
  };

  const confirmDelete = async () => {
    const res = await remove.executeAsync({ reviewId });
    if (res?.serverError) return void toast.error(res.serverError);
    toast.success("Review deleted.");
    setDeleting(false);
    router.refresh();
  };

  return (
    <div className="flex flex-wrap justify-end gap-1">
      <Button size="sm" variant="text" onClick={toggle} loading={hide.isPending} aria-label={`${hidden ? "Unhide" : "Hide"} ${label}`}>
        {hidden ? "Unhide" : "Hide"}
      </Button>
      <Button
        size="sm"
        variant="text"
        aria-label={`Edit reply on ${label}`}
        onClick={() => {
          setDraft(reply ?? "");
          setError(undefined);
          setEditing(true);
        }}
      >
        Edit reply
      </Button>
      <Button size="sm" variant="text" onClick={() => setDeleting(true)} aria-label={`Delete ${label}`}>
        Delete
      </Button>
      <Dialog
        open={editing}
        onOpenChange={setEditing}
        title="Edit the carrier's reply"
        description="Shown under the review. Leave it empty to remove the reply."
        actions={
          <>
            <Button variant="text" onClick={() => setEditing(false)}>
              Cancel
            </Button>
            <Button onClick={saveReply} loading={save.isPending}>
              Save reply
            </Button>
          </>
        }
      >
        <TextArea
          label="Carrier reply"
          rows={4}
          maxLength={1000}
          showCount
          value={draft}
          error={error}
          onChange={(e) => {
            setDraft(e.target.value);
            setError(undefined);
          }}
        />
      </Dialog>
      <Dialog
        open={deleting}
        onOpenChange={setDeleting}
        title="Delete this review?"
        description="The review and the carrier's reply are removed for good and drop out of the carrier's rating. Hide it instead if you might need it later."
        actions={
          <>
            <Button variant="text" onClick={() => setDeleting(false)}>
              Keep review
            </Button>
            <Button variant="danger" onClick={confirmDelete} loading={remove.isPending}>
              Delete for good
            </Button>
          </>
        }
      />
    </div>
  );
}
