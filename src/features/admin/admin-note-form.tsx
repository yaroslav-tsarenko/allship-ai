"use client";

import { useAction } from "next-safe-action/hooks";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { TextArea } from "@/components/ui/text-area";
import { addAdminNoteAction } from "@/server/actions/admin-manage";

export function AdminNoteForm({ entity, entityId }: { entity: "dispute" | "load" | "payment"; entityId: string }) {
  const router = useRouter();
  const [body, setBody] = useState("");
  const [error, setError] = useState<string>();
  const { executeAsync, isPending } = useAction(addAdminNoteAction);

  const submit = async () => {
    if (body.trim().length < 2) return void setError("Write a note");
    const res = await executeAsync({ entity, entityId, body: body.trim() });
    if (res?.serverError) return void toast.error(res.serverError);
    if (res?.validationErrors) return void setError("Check the note and try again.");
    setBody("");
    router.refresh();
  };

  return (
    <div className="flex flex-col gap-3">
      <TextArea
        label="Add an internal note"
        rows={3}
        maxLength={4000}
        value={body}
        error={error}
        supportingText="Only admins see notes."
        onChange={(e) => {
          setBody(e.target.value);
          setError(undefined);
        }}
      />
      <Button variant="tonal" className="self-start" onClick={submit} loading={isPending}>
        Save note
      </Button>
    </div>
  );
}
