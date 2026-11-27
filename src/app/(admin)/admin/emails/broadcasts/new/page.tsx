import type { Metadata } from "next";
import { PageHeader } from "@/components/ui/page-header";
import { BroadcastComposer } from "@/features/admin/broadcast-composer";
import { BackLink } from "@/features/admin/detail";
import { requireAdmin } from "@/server/auth/session";

export const metadata: Metadata = { title: "New broadcast" };

export default async function NewBroadcastPage() {
  await requireAdmin();
  return (
    <div>
      <BackLink href="/admin/emails/broadcasts" label="Broadcasts" />
      <PageHeader title="New broadcast" description="Write the message, check who gets it, send yourself a test, then start sending." />
      <BroadcastComposer />
    </div>
  );
}
