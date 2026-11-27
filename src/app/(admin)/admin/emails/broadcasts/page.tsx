import type { Metadata } from "next";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import { DataTable, EmptyRow, RowLink, Td, Th, Tr } from "@/features/admin/data-table";
import { BackLink } from "@/features/admin/detail";
import { formatDateTime, humanize } from "@/features/admin/format";
import { StatusChip, type Tone } from "@/features/admin/status-chip";
import { audienceLabels, type BroadcastAudience } from "@/lib/broadcast-audience";
import { requireAdmin } from "@/server/auth/session";
import { listBroadcasts } from "@/server/broadcasts/admin";

export const metadata: Metadata = { title: "Broadcasts" };

const broadcastTone: Record<string, Tone> = { sending: "warning", completed: "success", cancelled: "neutral" };

export default async function BroadcastsPage() {
  await requireAdmin();
  const rows = await listBroadcasts(50);

  return (
    <div>
      <BackLink href="/admin/emails" label="Emails" />
      <PageHeader
        title="Broadcasts"
        description="One-off announcements to users or newsletter subscribers. Each email is personalized and carries an unsubscribe link."
        actions={
          <Button asChild>
            <Link href="/admin/emails/broadcasts/new">New broadcast</Link>
          </Button>
        }
      />
      <DataTable label="Broadcasts" minWidth={900}>
        <thead>
          <tr>
            <Th>Subject</Th>
            <Th>Audience</Th>
            <Th>Status</Th>
            <Th numeric>Sent</Th>
            <Th numeric>Skipped</Th>
            <Th numeric>Failed</Th>
            <Th>Started</Th>
          </tr>
        </thead>
        <tbody>
          {rows.map((b) => (
            <Tr key={b.id} interactive>
              <Td className="max-w-[360px]">
                <RowLink href={`/admin/emails/broadcasts/${b.id}`} className="block truncate">
                  {b.subject}
                </RowLink>
                <span className="block truncate text-body-sm text-on-surface-variant">{b.createdByName ? `By ${b.createdByName}` : "—"}</span>
              </Td>
              <Td>{audienceLabels[b.audience as BroadcastAudience] ?? b.audience}</Td>
              <Td>
                <StatusChip label={humanize(b.status)} tone={broadcastTone[b.status] ?? "neutral"} />
              </Td>
              <Td numeric>
                {b.counts.sent.toLocaleString("en-US")}
                <span className="text-on-surface-variant"> / {b.counts.total.toLocaleString("en-US")}</span>
              </Td>
              <Td numeric>{b.counts.skipped.toLocaleString("en-US")}</Td>
              <Td numeric>{b.counts.failed.toLocaleString("en-US")}</Td>
              <Td className="whitespace-nowrap text-on-surface-variant">{formatDateTime(b.createdAt)}</Td>
            </Tr>
          ))}
          {rows.length === 0 && <EmptyRow colSpan={7} title="No broadcasts yet" detail="Compose one to announce a feature or share news with your users." />}
        </tbody>
      </DataTable>
    </div>
  );
}
