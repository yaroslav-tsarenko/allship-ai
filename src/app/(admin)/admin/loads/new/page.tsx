import type { Metadata } from "next";
import { PageHeader } from "@/components/ui/page-header";
import { BackLink } from "@/features/admin/detail";
import { NewLoadForm } from "@/features/admin/new-load-form";
import { requireAdmin } from "@/server/auth/session";

export const metadata: Metadata = { title: "New load" };

export default async function NewLoadPage() {
  await requireAdmin();
  return (
    <div className="mx-auto max-w-[880px]">
      <BackLink href="/admin/loads" label="Loads" />
      <PageHeader title="New load" description="Post a load for a shipper account. It goes through the same checks as the shipper's own posting form." />
      <NewLoadForm />
    </div>
  );
}
