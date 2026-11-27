"use client";

import { useAction } from "next-safe-action/hooks";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { cancelBroadcastAction } from "@/server/actions/admin-broadcasts";

export function BroadcastControls({ id, sending, queued }: { id: string; sending: boolean; queued: number }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const { executeAsync, isPending } = useAction(cancelBroadcastAction);

  useEffect(() => {
    if (!sending) return;
    const timer = setInterval(() => router.refresh(), 30_000);
    return () => clearInterval(timer);
  }, [sending, router]);

  if (!sending) return null;

  const cancel = async () => {
    const res = await executeAsync({ id });
    if (res?.serverError) return void toast.error(res.serverError);
    toast(`Cancelled. ${res?.data?.skipped.toLocaleString("en-US") ?? 0} queued emails won't go out.`);
    setOpen(false);
    router.refresh();
  };

  return (
    <>
      <Button variant="outlined" className="text-error" onClick={() => setOpen(true)}>
        Cancel broadcast
      </Button>
      <Dialog
        open={open}
        onOpenChange={setOpen}
        title="Cancel this broadcast?"
        description={`${queued.toLocaleString("en-US")} queued emails won't be sent. Emails already delivered stay delivered.`}
        actions={
          <>
            <Button variant="text" onClick={() => setOpen(false)}>
              Keep sending
            </Button>
            <Button variant="danger" onClick={cancel} loading={isPending}>
              Cancel broadcast
            </Button>
          </>
        }
      />
    </>
  );
}
