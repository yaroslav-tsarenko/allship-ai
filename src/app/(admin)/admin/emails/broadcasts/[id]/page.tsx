import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/ui/page-header";
import { env } from "@/env";
import { BroadcastControls } from "@/features/admin/broadcast-controls";
import { DataTable, EmptyRow, Td, Th, Toolbar, Tr } from "@/features/admin/data-table";
import { BackLink, Fields, Panel } from "@/features/admin/detail";
import { FilterChips } from "@/features/admin/filter-chips";
import { formatDateTime, hrefWith, humanize, oneOf, pageParam, param, type SearchParams } from "@/features/admin/format";
import { Pagination } from "@/features/admin/pagination";
import { StatusChip, type Tone } from "@/features/admin/status-chip";
import { audienceLabels, type BroadcastAudience } from "@/lib/broadcast-audience";
import { requireAdmin } from "@/server/auth/session";
import { getBroadcast, recipientStatuses } from "@/server/broadcasts/admin";
import { sentInLast24h } from "@/server/broadcasts/process";

export const metadata: Metadata = { title: "Broadcast" };

const statusTone: Record<string, Tone> = { sending: "warning", completed: "success", cancelled: "neutral", queued: "info", sent: "success", skipped: "neutral", failed: "danger" };

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function BroadcastPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SearchParams> }) {
  await requireAdmin();
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  if (!uuidPattern.test(id)) notFound();
  const status = oneOf(param(sp, "status"), ["all", ...recipientStatuses] as const, "all");
  const page = pageParam(sp);
  const [data, sentToday] = await Promise.all([getBroadcast(id, { status: status === "all" ? undefined : status, page }), sentInLast24h(new Date())]);
  if (!data) notFound();
  const { broadcast: b, counts } = data;
  const base = `/admin/emails/broadcasts/${b.id}`;
  const current = { status: status === "all" ? undefined : status };
  const done = counts.sent + counts.skipped + counts.failed;
  const pct = counts.total > 0 ? Math.round((done / counts.total) * 100) : 0;
  const sending = b.status === "sending";
  const excluded = Object.entries(b.excluded).filter(([, n]) => n > 0);

  return (
    <div className="flex flex-col gap-4">
      <div>
        <BackLink href="/admin/emails/broadcasts" label="Broadcasts" />
        <PageHeader
          title={b.subject}
          description={
            <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <StatusChip label={humanize(b.status)} tone={statusTone[b.status] ?? "neutral"} />
              <span>
                Started {formatDateTime(b.createdAt)}
                {data.createdByName ? ` by ${data.createdByName}` : ""}
                {b.completedAt ? ` · ${b.status === "cancelled" ? "Cancelled" : "Finished"} ${formatDateTime(b.completedAt)}` : ""}
              </span>
            </span>
          }
          actions={<BroadcastControls id={b.id} sending={sending} queued={counts.queued} />}
        />
      </div>

      <Panel title="Progress" description={sending ? `Refreshes every 30 seconds. ${sentToday.toLocaleString("en-US")} of ${env.BROADCAST_DAILY_CAP.toLocaleString("en-US")} broadcast emails used in the last 24 hours; sending runs 8 a.m. to 8 p.m. Central.` : undefined}>
        <div className="flex flex-col gap-4">
          <div className="h-2 overflow-hidden rounded-full bg-surface-container-highest" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label="Broadcast progress">
            <div className="h-full rounded-full bg-primary transition-[width]" style={{ width: `${pct}%` }} />
          </div>
          <Fields
            items={[
              { label: "Recipients", value: counts.total.toLocaleString("en-US") },
              { label: "Sent", value: counts.sent.toLocaleString("en-US") },
              { label: "Queued", value: (counts.queued + counts.sending).toLocaleString("en-US") },
              { label: "Skipped", value: counts.skipped.toLocaleString("en-US") },
              { label: "Failed", value: counts.failed.toLocaleString("en-US") },
              { label: "Done", value: `${pct}%` },
            ]}
          />
        </div>
      </Panel>

      <div className="grid gap-4 large:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
        <DataTable
          label="Recipients"
          minWidth={640}
          toolbar={
            <Toolbar>
              <FilterChips
                label="Recipient status"
                value={status}
                options={["all", ...recipientStatuses].map((s) => ({
                  value: s,
                  label: s === "all" ? "All" : humanize(s),
                  count: s === "all" ? counts.total : counts[s as (typeof recipientStatuses)[number]],
                  href: hrefWith(base, current, { status: s === "all" ? undefined : s, page: undefined }),
                }))}
              />
            </Toolbar>
          }
          footer={<Pagination page={data.page} pageCount={data.pageCount} total={data.total} hrefFor={(p) => hrefWith(base, current, { page: p > 1 ? String(p) : undefined })} />}
        >
          <thead>
            <tr>
              <Th>Recipient</Th>
              <Th>Status</Th>
              <Th>Updated</Th>
            </tr>
          </thead>
          <tbody>
            {data.recipients.map((r) => (
              <Tr key={r.id}>
                <Td className="max-w-[320px]">
                  <span className="block truncate text-on-surface">{r.email}</span>
                  <span className="block truncate text-body-sm text-on-surface-variant">
                    {r.firstName ?? "No first name"}
                    {r.error ? ` · ${humanize(r.error)}` : ""}
                  </span>
                </Td>
                <Td>
                  <StatusChip label={humanize(r.status)} tone={statusTone[r.status] ?? "neutral"} />
                </Td>
                <Td className="whitespace-nowrap text-on-surface-variant">{formatDateTime(r.sentAt ?? r.updatedAt)}</Td>
              </Tr>
            ))}
            {data.recipients.length === 0 && <EmptyRow colSpan={3} title="No recipients here" detail="Try another status." />}
          </tbody>
        </DataTable>

        <div className="flex min-w-0 flex-col gap-4">
          <Panel title="Message">
            <Fields
              items={[
                { label: "Audience", value: audienceLabels[b.audience as BroadcastAudience] ?? b.audience },
                { label: "Preview text", value: b.preheader },
                { label: "Button", value: b.ctaLabel && b.ctaUrl ? `${b.ctaLabel} → ${b.ctaUrl}` : null },
              ]}
            />
            <p className="mt-5 border-t border-outline-variant pt-4 text-body-md whitespace-pre-line text-on-surface-variant">{b.body}</p>
          </Panel>
          {excluded.length > 0 && (
            <Panel title="Left out when queued">
              <Fields items={excluded.map(([k, n]) => ({ label: humanize(k), value: n.toLocaleString("en-US") }))} />
            </Panel>
          )}
        </div>
      </div>
    </div>
  );
}
