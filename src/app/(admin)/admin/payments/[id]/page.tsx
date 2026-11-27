import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/ui/page-header";
import { DataTable, EmptyRow, Mono, Td, Th, Tr } from "@/features/admin/data-table";
import { BackLink, Fields, Panel, Timeline } from "@/features/admin/detail";
import { formatDateTime, humanize } from "@/features/admin/format";
import { manualPaymentBlocker, REFUNDABLE_FROM, refundableCents } from "@/features/admin/load-admin";
import { RecordManualPaymentButton, RecordRefundButton } from "@/features/admin/payment-admin-actions";
import { StatusChip, toneFor } from "@/features/admin/status-chip";
import { formatUsd } from "@/lib/money";
import { getPaymentDetail } from "@/server/admin/payments";
import { requireAdmin } from "@/server/auth/session";
import { statusLabels } from "@/server/loads/transitions";

export const metadata: Metadata = { title: "Payment" };

export default async function PaymentDetailPage({ params }: { params: Promise<{ id: string }> }) {
  await requireAdmin();
  const { id } = await params;
  const data = await getPaymentDetail(id);
  if (!data) notFound();
  const p = data.payment;
  const canRecordPayment = manualPaymentBlocker(p, { status: data.loadStatus, acceptedBidId: data.acceptedBidId }, data.bidStatus) === null;
  const canRefund = REFUNDABLE_FROM.includes(p.status) && refundableCents(p) > 0;

  return (
    <div>
      <BackLink href="/admin/payments" label="Payments" />
      <PageHeader
        title={`${formatUsd(p.amountCents)} for ${data.publicId}`}
        description={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <StatusChip label={humanize(p.status)} tone={toneFor(p.status)} />
            <Link href={`/admin/loads/${data.publicId}`} className="font-mono text-body-md text-primary underline-offset-2 hover:underline">
              {data.publicId}
            </Link>
            <span>{data.loadTitle}</span>
          </span>
        }
        actions={
          <>
            {canRecordPayment && <RecordManualPaymentButton paymentId={p.id} amountCents={p.amountCents} hasProcessorPayment={Boolean(p.stripePaymentIntentId || p.squarePaymentId)} />}
            {canRefund && <RecordRefundButton paymentId={p.id} refundableCents={refundableCents(p)} />}
          </>
        }
      />

      <div className="grid gap-4 large:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
        <div className="flex min-w-0 flex-col gap-4">
          <Panel title="Amounts">
            <Fields
              items={[
                { label: "Shipper paid", value: formatUsd(p.amountCents), mono: true },
                { label: "Carrier share", value: formatUsd(p.carrierAmountCents), mono: true },
                { label: "Platform fee", value: formatUsd(p.platformFeeCents), mono: true },
                { label: "Accepted bid", value: formatUsd(data.bidCents), mono: true },
                { label: "Refunded", value: p.refundedCents ? formatUsd(p.refundedCents) : "—", mono: true },
                { label: "Left to refund", value: REFUNDABLE_FROM.includes(p.status) ? formatUsd(refundableCents(p)) : "—", mono: true },
                { label: "Currency", value: p.currency.toUpperCase() },
                { label: "Status", value: <StatusChip label={humanize(p.status)} tone={toneFor(p.status)} /> },
              ]}
            />
          </Panel>

          <DataTable label="Ledger entries" minWidth={640} toolbar={<h2 className="px-6 pt-5 pb-3 text-title-lg">Ledger</h2>}>
            <thead>
              <tr>
                <Th>Account</Th>
                <Th numeric>Amount</Th>
                <Th>Reference</Th>
                <Th>Memo</Th>
                <Th>Recorded</Th>
              </tr>
            </thead>
            <tbody>
              {data.ledger.map((e) => (
                <Tr key={e.id}>
                  <Td>{humanize(e.account)}</Td>
                  <Td numeric className={e.amountCents < 0 ? "font-mono text-error" : "font-mono"}>
                    {formatUsd(e.amountCents)}
                  </Td>
                  <Td className="max-w-[200px]">
                    <span className="block">{humanize(e.refType)}</span>
                    <Mono className="block truncate">{e.refId}</Mono>
                  </Td>
                  <Td className="max-w-[260px] text-on-surface-variant">{e.memo ?? "—"}</Td>
                  <Td className="whitespace-nowrap text-on-surface-variant">{formatDateTime(e.createdAt)}</Td>
                </Tr>
              ))}
              {data.ledger.length === 0 && <EmptyRow colSpan={5} title="No ledger entries" detail="Entries are written when the payment succeeds, is refunded, or is paid out." />}
            </tbody>
          </DataTable>

          {data.payouts.length > 0 && (
            <Panel title="Carrier payout">
              {data.payouts.map((po) => (
                <Fields
                  key={po.id}
                  items={[
                    { label: "Status", value: <StatusChip label={humanize(po.status)} tone={toneFor(po.status)} /> },
                    { label: "Amount", value: formatUsd(po.amountCents), mono: true },
                    { label: "Transfer", value: po.stripeTransferId, mono: true },
                    { label: "Paid", value: po.paidAt ? formatDateTime(po.paidAt) : null },
                    { label: "Releases after", value: po.releaseAfter ? formatDateTime(po.releaseAfter) : null },
                    { label: "Last error", value: po.failureReason },
                  ]}
                />
              ))}
            </Panel>
          )}
        </div>

        <div className="flex min-w-0 flex-col gap-4">
          <Panel title="References">
            <Fields
              items={[
                { label: "Shipper", value: <>{data.shipperName}<span className="block text-body-md text-on-surface-variant">{data.shipperEmail}</span></> },
                {
                  label: "Carrier",
                  value: data.carrierName ? (
                    <Link className="text-primary underline-offset-2 hover:underline" href={`/admin/carriers/${data.carrierOrgId}`}>
                      {data.carrierName}
                    </Link>
                  ) : null,
                },
                { label: "Load status", value: <StatusChip label={statusLabels[data.loadStatus]} tone={toneFor(data.loadStatus)} /> },
                { label: "Created", value: formatDateTime(p.createdAt) },
                { label: "Square payment", value: p.squarePaymentId, mono: true },
                { label: "Stripe payment intent", value: p.stripePaymentIntentId, mono: true },
                { label: "Stripe charge", value: p.stripeChargeId, mono: true },
                { label: "Payment ID", value: p.id, mono: true },
              ]}
            />
            {p.status === "succeeded" || p.status === "partially_refunded" || p.status === "refunded" ? (
              <p className="mt-4 text-body-md">
                <Link href={`/app/loads/${data.publicId}/invoice`} className="text-primary underline-offset-2 hover:underline">
                  Shipper invoice
                </Link>
                <span className="text-on-surface-variant"> · opens for the shipper&rsquo;s account</span>
              </p>
            ) : null}
            <p className="mt-4 rounded-md bg-surface-container-low p-3 text-body-sm text-on-surface-variant">
              Recording a payment or refund here only changes AllShip&rsquo;s records. Real refunds must also be issued in the Square Dashboard (or Stripe).
            </p>
          </Panel>

          <Panel title="Admin activity">
            <Timeline
              empty="No admin changes."
              items={data.audit.map((a) => ({
                id: a.id,
                title: humanize(a.action.replace(/^payment\./, "")),
                meta: `${a.actorName ?? "Unknown"} · ${formatDateTime(a.createdAt)}`,
                body: typeof a.diff?.reason === "string" ? <q>{a.diff.reason}</q> : undefined,
              }))}
            />
          </Panel>
        </div>
      </div>
    </div>
  );
}
