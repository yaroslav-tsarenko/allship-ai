import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/ui/page-header";
import { DataTable, EmptyRow, Mono, RowLink, Td, Th, Tr } from "@/features/admin/data-table";
import { BackLink, Fields, Panel, Timeline } from "@/features/admin/detail";
import { formatDate, formatDateTime, humanize } from "@/features/admin/format";
import { StatusChip, toneFor } from "@/features/admin/status-chip";
import { UserActions } from "@/features/admin/user-actions";
import { formatUsd } from "@/lib/money";
import { deletionBlockedBy, getUserDetail } from "@/server/admin/users";
import { requireAdmin } from "@/server/auth/session";

export const metadata: Metadata = { title: "User" };

function auditTitle(action: string, diff: Record<string, unknown> | null) {
  const subject = typeof diff?.subject === "string" ? diff.subject : null;
  switch (action) {
    case "user.email":
      return subject ? `Emailed “${subject}”` : "Sent an email";
    case "user.make_admin":
      return "Made admin";
    case "user.remove_admin":
      return "Removed admin role";
    case "user.ban":
      return "Banned";
    case "user.unban":
      return "Unbanned";
    case "user.password_reset_sent":
      return "Sent a password reset link";
    case "user.update":
      return "Edited profile";
    case "user.create":
      return "Created the account";
    default:
      return humanize(action);
  }
}

const emailStream = (sequence: string) => (sequence === "admin_message" ? "Admin message" : sequence === "broadcast" ? "Broadcast" : humanize(sequence));

export default async function UserDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requireAdmin();
  const { id } = await params;
  const data = await getUserDetail(decodeURIComponent(id));
  if (!data) notFound();
  const { user: u, counts } = data;
  const isSelf = session.user.id === u.id;

  return (
    <div>
      <BackLink href="/admin/users" label="Users" />
      <PageHeader
        title={u.name}
        description={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span>{u.email}</span>
            {u.role === "admin" && <StatusChip label="Admin" tone="info" />}
            {u.banned && <StatusChip label="Banned" tone="danger" />}
            {u.hidden && <StatusChip label="Showcase" tone="neutral" />}
          </span>
        }
        actions={
          <UserActions
            user={{ id: u.id, name: u.name, email: u.email, firstName: u.firstName, lastName: u.lastName, phone: u.phone, role: u.role, banned: Boolean(u.banned) }}
            isSelf={isSelf}
            deleteBlockers={deletionBlockedBy(counts)}
          />
        }
      />

      <div className="grid gap-4 large:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
        <div className="flex min-w-0 flex-col gap-4">
          <Panel title="Profile">
            <Fields
              items={[
                { label: "Name", value: u.name },
                { label: "Email", value: u.email },
                { label: "Phone", value: u.phone },
                { label: "Account type", value: humanize(u.accountType) },
                { label: "Platform role", value: u.role === "admin" ? "Admin" : "User" },
                { label: "Email confirmed", value: u.emailVerified ? "Yes" : "No" },
                { label: "Two-step verification", value: u.twoFactorEnabled ? "On" : "Off" },
                { label: "Access", value: u.banned ? `Banned${u.banReason ? `: ${u.banReason}` : ""}${u.banExpires ? ` until ${formatDate(u.banExpires)}` : ""}` : "Active" },
                { label: "Joined", value: formatDateTime(u.createdAt) },
                { label: "Onboarding", value: u.onboardingCompletedAt ? `Finished ${formatDate(u.onboardingCompletedAt)}` : "Not finished" },
                { label: "Email status", value: data.suppression ? `${humanize(data.suppression.reason)} (${data.suppression.scope === "all" ? "all email" : "marketing"})` : "Receiving email" },
                { label: "User ID", value: u.id, mono: true },
              ]}
            />
          </Panel>

          <DataTable label="Recent loads" minWidth={560} toolbar={<h2 className="px-6 pt-5 pb-3 text-title-lg">Recent loads</h2>}>
            <thead>
              <tr>
                <Th>Load</Th>
                <Th>Status</Th>
                <Th>Created</Th>
              </tr>
            </thead>
            <tbody>
              {data.recentLoads.map((l) => (
                <Tr key={l.id} interactive>
                  <Td className="max-w-[320px]">
                    <RowLink href={`/admin/loads/${l.publicId}`} className="font-mono text-body-md">
                      {l.publicId}
                    </RowLink>
                    <span className="block truncate text-body-sm text-on-surface-variant">{l.title}</span>
                  </Td>
                  <Td>
                    <StatusChip label={humanize(l.status)} tone={toneFor(l.status)} />
                  </Td>
                  <Td className="whitespace-nowrap text-on-surface-variant">{formatDate(l.createdAt)}</Td>
                </Tr>
              ))}
              {data.recentLoads.length === 0 && <EmptyRow colSpan={3} title="No loads" detail="Loads they post or drive show up here." />}
            </tbody>
          </DataTable>

          <DataTable label="Recent payments" minWidth={560} toolbar={<h2 className="px-6 pt-5 pb-3 text-title-lg">Recent payments</h2>}>
            <thead>
              <tr>
                <Th>Load</Th>
                <Th numeric>Amount</Th>
                <Th>Status</Th>
                <Th>Date</Th>
              </tr>
            </thead>
            <tbody>
              {data.recentPayments.map((p) => (
                <Tr key={p.id}>
                  <Td>
                    <Link href={`/admin/loads/${p.publicId}`} className="font-mono text-body-md text-on-surface hover:underline">
                      {p.publicId}
                    </Link>
                  </Td>
                  <Td numeric>
                    {formatUsd(p.amountCents)}
                    {p.refundedCents > 0 && <span className="block text-body-sm text-on-surface-variant">{formatUsd(p.refundedCents)} refunded</span>}
                  </Td>
                  <Td>
                    <StatusChip label={humanize(p.status)} tone={toneFor(p.status)} />
                  </Td>
                  <Td className="whitespace-nowrap text-on-surface-variant">{formatDate(p.createdAt)}</Td>
                </Tr>
              ))}
              {data.recentPayments.length === 0 && <EmptyRow colSpan={4} title="No payments" detail="Payments they make as a shipper show up here." />}
            </tbody>
          </DataTable>
        </div>

        <div className="flex min-w-0 flex-col gap-4">
          <Panel title="Marketplace">
            <Fields
              items={[
                { label: "Loads posted", value: counts.loads.toLocaleString("en-US") },
                { label: "Trips driven", value: counts.driverTrips.toLocaleString("en-US") },
                { label: "Bids placed", value: counts.bids.toLocaleString("en-US") },
                { label: "Payments", value: counts.payments.toLocaleString("en-US") },
              ]}
            />
            <div className="mt-5 border-t border-outline-variant pt-4">
              <h3 className="text-label-md text-on-surface-variant">Company</h3>
              {data.memberships.length === 0 ? (
                <p className="mt-0.5 text-body-lg text-on-surface">No company</p>
              ) : (
                <ul className="mt-1 flex flex-col gap-2">
                  {data.memberships.map((m) => (
                    <li key={m.orgId} className="flex flex-wrap items-center gap-2 text-body-lg">
                      {m.fmcsaStatus ? (
                        <Link href={`/admin/carriers/${encodeURIComponent(m.orgId)}`} className="text-on-surface hover:underline">
                          {m.orgName}
                        </Link>
                      ) : (
                        <span className="text-on-surface">{m.orgName}</span>
                      )}
                      <Mono className="capitalize">{m.role}</Mono>
                      {m.fmcsaStatus && <StatusChip label={humanize(m.fmcsaStatus)} tone={toneFor(m.fmcsaStatus)} />}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </Panel>

          <Panel title="Emails" description="The last 10 messages sent to this address." flush>
            {data.emails.length === 0 ? (
              <p className="px-6 pb-6 text-body-md text-on-surface-variant">Nothing logged yet.</p>
            ) : (
              <ul>
                {data.emails.map((e) => (
                  <li key={e.id} className="flex items-start gap-4 border-t border-outline-variant px-6 py-3">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-body-md text-on-surface" title={e.subject}>
                        {e.subject}
                      </p>
                      <p className="truncate text-body-sm text-on-surface-variant">
                        {emailStream(e.sequence)} · {formatDateTime(e.createdAt)}
                        {e.error ? ` · ${e.error}` : ""}
                      </p>
                    </div>
                    <StatusChip label={humanize(e.status)} tone={e.status === "sent" ? "success" : e.status === "failed" ? "danger" : "neutral"} />
                  </li>
                ))}
              </ul>
            )}
          </Panel>

          <Panel title="Audit history">
            <Timeline
              empty="No admin actions recorded for this user yet."
              items={data.audit.map((a) => ({
                id: a.id,
                title: auditTitle(a.action, a.diff),
                meta: `${a.actorName ?? a.actorEmail ?? "System"} · ${formatDateTime(a.createdAt)}`,
                body: typeof a.diff?.note === "string" && a.diff.note ? <q>{a.diff.note}</q> : undefined,
              }))}
            />
          </Panel>
        </div>
      </div>
    </div>
  );
}
