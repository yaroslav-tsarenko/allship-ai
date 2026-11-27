import type { Metadata } from "next";
import Link from "next/link";
import { LinkTabs } from "@/components/ui/tabs";
import { PageHeader } from "@/components/ui/page-header";
import { DataTable, EmptyRow, Td, Th, Toolbar, Tr } from "@/features/admin/data-table";
import { FilterChips } from "@/features/admin/filter-chips";
import { formatDate, hrefWith, oneOf, pageParam, param, type SearchParams } from "@/features/admin/format";
import { Pagination } from "@/features/admin/pagination";
import { ReviewActions } from "@/features/admin/review-moderation";
import { SearchBox } from "@/features/admin/search-box";
import { ShowcaseManager } from "@/features/admin/showcase/showcase-manager";
import type { PlacementKey } from "@/features/admin/showcase/schema";
import { StatusChip } from "@/features/admin/status-chip";
import { Stars } from "@/features/loads/review-form";
import { listReviews, type ReviewFilter } from "@/server/admin/reviews";
import { requireAdmin } from "@/server/auth/session";
import { listShowcase } from "@/server/showcase/admin";

export const metadata: Metadata = { title: "Reviews" };

const filters: { value: ReviewFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "visible", label: "Public" },
  { value: "hidden", label: "Hidden" },
];

async function CustomerReviews({ sp }: { sp: SearchParams }) {
  const filter = oneOf(param(sp, "status"), filters.map((f) => f.value), "all");
  const q = param(sp, "q");
  const page = pageParam(sp);
  const data = await listReviews({ filter, q, page });
  const current = { status: filter === "all" ? undefined : filter, q };

  return (
    <DataTable
      label="Customer reviews"
      minWidth={1100}
      toolbar={
        <Toolbar>
          <FilterChips label="Review visibility" value={filter} options={filters.map((f) => ({ ...f, count: data.counts[f.value], href: hrefWith("/admin/showcase", current, { status: f.value === "all" ? undefined : f.value }) }))} />
          <SearchBox action="/admin/showcase" label="Search reviews" placeholder="Load ID, carrier, email or text" value={q} keep={{ status: current.status }} />
        </Toolbar>
      }
      footer={<Pagination page={data.page} pageCount={data.pageCount} total={data.total} hrefFor={(p) => hrefWith("/admin/showcase", current, { page: p > 1 ? String(p) : undefined })} />}
    >
      <thead>
        <tr>
          <Th>Load</Th>
          <Th>Carrier</Th>
          <Th>Rating</Th>
          <Th>Review</Th>
          <Th>Carrier reply</Th>
          <Th>Date</Th>
          <Th>
            <span className="sr-only">Actions</span>
          </Th>
        </tr>
      </thead>
      <tbody>
        {data.rows.map((r) => (
          <Tr key={r.id} className={r.hidden ? "bg-surface-container-low" : undefined}>
            <Td className="max-w-[200px]">
              <Link href={`/admin/loads/${r.publicId}`} className="font-mono text-on-surface underline-offset-2 hover:underline">
                {r.publicId}
              </Link>
              <span className="block truncate text-body-sm text-on-surface-variant">{r.shipperEmail}</span>
              {r.hidden && <StatusChip label="Hidden" tone="neutral" className="mt-1" />}
            </Td>
            <Td className="max-w-[180px]">
              <Link href={`/admin/carriers/${r.carrierOrgId}`} className="block truncate text-on-surface underline-offset-2 hover:underline">
                {r.carrierName}
              </Link>
            </Td>
            <Td>
              <Stars rating={r.rating} size={16} />
              <span className="sr-only">{r.rating} of 5</span>
            </Td>
            <Td className="max-w-[320px] text-body-md whitespace-pre-line text-on-surface">{r.body || <span className="text-on-surface-variant">No text</span>}</Td>
            <Td className="max-w-[260px] text-body-md whitespace-pre-line text-on-surface-variant">{r.carrierReply || "—"}</Td>
            <Td className="whitespace-nowrap text-on-surface-variant">{formatDate(r.createdAt)}</Td>
            <Td className="text-right">
              <ReviewActions reviewId={r.id} hidden={r.hidden} reply={r.carrierReply} label={`review on ${r.publicId}`} />
            </Td>
          </Tr>
        ))}
        {data.rows.length === 0 && <EmptyRow colSpan={7} title={q ? `No reviews match “${q}”` : "No reviews yet"} detail="Shippers review carriers after a load is completed." />}
      </tbody>
    </DataTable>
  );
}

async function Testimonials() {
  const { testimonials, logos } = await listShowcase();
  return (
    <ShowcaseManager
      testimonials={testimonials.map((t) => ({
        id: t.id,
        quote: t.quote,
        authorName: t.authorName,
        authorDetail: t.authorDetail,
        rating: t.rating,
        sourceLabel: t.sourceLabel,
        sourceUrl: t.sourceUrl,
        reviewedAt: t.reviewedAt ? t.reviewedAt.toISOString().slice(0, 10) : null,
        audience: t.audience,
        placements: t.placements as PlacementKey[],
        published: t.published,
        sort: t.sort,
      }))}
      logos={logos.map((l) => ({ id: l.id, name: l.name, imageUrl: l.imageKey, href: l.href, relationship: l.relationship, published: l.published, sort: l.sort }))}
    />
  );
}

export default async function ShowcasePage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  await requireAdmin();
  const sp = await searchParams;
  const tab = param(sp, "tab") === "testimonials" ? "testimonials" : "customer";

  return (
    <div>
      <PageHeader
        title="Reviews"
        description={
          tab === "customer"
            ? "Reviews shippers left for carriers. Hidden reviews stay out of public pages, carrier ratings and bid cards."
            : "Testimonials and partner logos shown on the public site. Only genuine, verifiable reviews and logos of real partners may be published."
        }
      />
      <LinkTabs
        label="Review sections"
        className="mb-6"
        items={[
          { href: "/admin/showcase", label: "Customer reviews", active: tab === "customer" },
          { href: "/admin/showcase?tab=testimonials", label: "Testimonials", active: tab === "testimonials" },
        ]}
      />
      {tab === "customer" ? <CustomerReviews sp={sp} /> : <Testimonials />}
    </div>
  );
}
