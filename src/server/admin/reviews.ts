import "server-only";
import { and, count, desc, eq, ilike, or, type SQL } from "drizzle-orm";
import { updateTag } from "next/cache";
import { ActionError } from "@/server/actions/safe-action";
import { assertAdmin, type Actor } from "@/server/actor";
import { db } from "@/server/db/client";
import { auditLog, load, organization, review, user } from "@/server/db/schema";
import { ADMIN_PAGE_SIZE, type Paged } from "@/server/admin/queries";
import { SHOWCASE_TAG } from "@/server/showcase/queries";

export type ReviewFilter = "all" | "visible" | "hidden";

export async function listReviews({ filter, q, page }: { filter: ReviewFilter; q?: string; page: number }) {
  const safePage = Number.isFinite(page) && page > 0 ? Math.floor(page) : 1;
  const conds: SQL[] = [];
  if (filter === "visible") conds.push(eq(review.hidden, false));
  if (filter === "hidden") conds.push(eq(review.hidden, true));
  if (q) {
    const term = `%${q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
    const search = or(ilike(load.publicId, term), ilike(organization.name, term), ilike(user.email, term), ilike(review.body, term));
    if (search) conds.push(search);
  }
  const where = conds.length ? and(...conds) : undefined;
  const [rows, [total], counts] = await Promise.all([
    db
      .select({
        id: review.id,
        rating: review.rating,
        body: review.body,
        carrierReply: review.carrierReply,
        carrierRepliedAt: review.carrierRepliedAt,
        hidden: review.hidden,
        createdAt: review.createdAt,
        publicId: load.publicId,
        loadTitle: load.title,
        carrierOrgId: review.carrierOrgId,
        carrierName: organization.name,
        shipperName: user.name,
        shipperEmail: user.email,
      })
      .from(review)
      .innerJoin(load, eq(load.id, review.loadId))
      .innerJoin(organization, eq(organization.id, review.carrierOrgId))
      .innerJoin(user, eq(user.id, review.shipperId))
      .where(where)
      .orderBy(desc(review.createdAt))
      .limit(ADMIN_PAGE_SIZE)
      .offset((safePage - 1) * ADMIN_PAGE_SIZE),
    db.select({ n: count() }).from(review).innerJoin(load, eq(load.id, review.loadId)).innerJoin(organization, eq(organization.id, review.carrierOrgId)).innerJoin(user, eq(user.id, review.shipperId)).where(where),
    db.select({ hidden: review.hidden, n: count() }).from(review).groupBy(review.hidden),
  ]);
  const hidden = counts.find((c) => c.hidden)?.n ?? 0;
  const visible = counts.find((c) => !c.hidden)?.n ?? 0;
  const result: Paged<(typeof rows)[number]> = { rows, total: total?.n ?? 0, page: safePage, pageCount: Math.max(1, Math.ceil((total?.n ?? 0) / ADMIN_PAGE_SIZE)) };
  return { ...result, counts: { all: hidden + visible, visible, hidden } satisfies Record<ReviewFilter, number> };
}

function refreshPublic() {
  updateTag(SHOWCASE_TAG);
  updateTag("reviews");
}

async function reviewOrThrow(id: string) {
  const [row] = await db.select().from(review).where(eq(review.id, id)).limit(1);
  if (!row) throw new ActionError("Review not found.");
  return row;
}

export async function setReviewHidden(actor: Actor, id: string, hidden: boolean) {
  assertAdmin(actor);
  const row = await reviewOrThrow(id);
  if (row.hidden === hidden) return;
  await db.update(review).set({ hidden }).where(eq(review.id, id));
  await db.insert(auditLog).values({ actorId: actor.userId, action: hidden ? "review.hide" : "review.unhide", entity: "review", entityId: id, diff: { carrierOrgId: row.carrierOrgId, rating: row.rating } });
  refreshPublic();
}

export async function setReviewReply(actor: Actor, id: string, reply: string | null) {
  assertAdmin(actor);
  const row = await reviewOrThrow(id);
  const next = reply?.trim() ? reply.trim().slice(0, 1000) : null;
  if (next === row.carrierReply) return;
  await db
    .update(review)
    .set({ carrierReply: next, carrierRepliedAt: next ? (row.carrierRepliedAt ?? new Date()) : null })
    .where(eq(review.id, id));
  await db.insert(auditLog).values({ actorId: actor.userId, action: "review.edit_reply", entity: "review", entityId: id, diff: { before: row.carrierReply, after: next } });
  refreshPublic();
}

export async function deleteReview(actor: Actor, id: string) {
  assertAdmin(actor);
  const row = await reviewOrThrow(id);
  await db.delete(review).where(eq(review.id, id));
  await db.insert(auditLog).values({
    actorId: actor.userId,
    action: "review.delete",
    entity: "review",
    entityId: id,
    diff: { loadId: row.loadId, carrierOrgId: row.carrierOrgId, shipperId: row.shipperId, rating: row.rating, body: row.body, carrierReply: row.carrierReply, hidden: row.hidden },
  });
  refreshPublic();
}
