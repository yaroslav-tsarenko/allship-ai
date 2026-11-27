"use server";

import { revalidatePath, revalidateTag } from "next/cache";
import { z } from "zod";
import type { loadInputSchema } from "@/features/loads/schema";
import { policyText } from "@/lib/validation/text-policy";
import { getActor } from "@/server/actor";
import { adminChangeLoadStatus, adminDeleteLoad, adminUpdateLoad, searchShippers } from "@/server/admin/loads";
import { addAdminNote, NOTE_ENTITIES } from "@/server/admin/notes";
import { recordManualPayment, recordManualRefund } from "@/server/admin/payments";
import { deleteReview, setReviewHidden, setReviewReply } from "@/server/admin/reviews";
import { adminOpenDispute } from "@/server/disputes/service";
import { createLoadForShipper } from "@/server/loads/service";
import { ActionError, authedAction } from "./safe-action";

const adminAction = authedAction.use(async ({ next, ctx }) => {
  const actor = await getActor(ctx.user.id);
  if (!actor.isAdmin) throw new ActionError(ctx.user.role === "admin" ? "Turn on two-step verification to manage the marketplace." : "Admins only.");
  return next({ ctx: { ...ctx, actor } });
});

function refresh() {
  revalidatePath("/admin", "layout");
  revalidatePath("/app", "layout");
}

function refreshMarketplace() {
  refresh();
  revalidatePath("/loads");
  revalidateTag("open-loads", "max");
}

const reason = z.string().trim().min(5, "Give a reason in at least 5 characters").max(500);
const date = z.string().trim().max(10);

export const searchShippersAction = adminAction.inputSchema(z.object({ q: z.string().trim().max(200) })).action(async ({ parsedInput }) => searchShippers(parsedInput.q));

export const adminCreateLoadAction = adminAction
  .inputSchema(z.object({ shipperId: z.string().min(1).max(100), data: z.custom<z.input<typeof loadInputSchema>>() }))
  .action(async ({ parsedInput, ctx }) => {
    const row = await createLoadForShipper(ctx.actor, parsedInput.shipperId, parsedInput.data);
    refreshMarketplace();
    return { publicId: row.publicId };
  });

export const adminUpdateLoadAction = adminAction
  .inputSchema(
    z.object({
      loadId: z.uuid(),
      title: policyText({ label: "a short title", min: 4, max: 100, required: true, minMessage: "Give the load a short title" }),
      notes: policyText({ label: "notes", max: 2000, multiline: true }).optional(),
      targetPriceCents: z.number().int().min(0).max(100_000_000).nullable(),
      pickupStart: date,
      pickupEnd: date.optional(),
      dropoffStart: date,
      dropoffEnd: date.optional(),
    }),
  )
  .action(async ({ parsedInput: p, ctx }) => {
    const result = await adminUpdateLoad(ctx.actor, p.loadId, {
      title: p.title,
      notes: p.notes?.trim() || null,
      targetPriceCents: p.targetPriceCents,
      pickup: { windowStart: p.pickupStart, windowEnd: p.pickupEnd || undefined },
      dropoff: { windowStart: p.dropoffStart, windowEnd: p.dropoffEnd || undefined },
    });
    refreshMarketplace();
    return result;
  });

export const adminLoadStatusAction = adminAction
  .inputSchema(z.object({ loadId: z.uuid(), action: z.enum(["cancel", "reopen", "complete"]), reason }))
  .action(async ({ parsedInput, ctx }) => {
    await adminChangeLoadStatus(ctx.actor, parsedInput.loadId, parsedInput.action, parsedInput.reason);
    refreshMarketplace();
    return { ok: true };
  });

export const adminDeleteLoadAction = adminAction.inputSchema(z.object({ loadId: z.uuid(), reason })).action(async ({ parsedInput, ctx }) => {
  const result = await adminDeleteLoad(ctx.actor, parsedInput.loadId, parsedInput.reason);
  refreshMarketplace();
  return result;
});

export const adminOpenDisputeAction = adminAction
  .inputSchema(
    z.object({
      loadId: z.uuid(),
      onBehalfOf: z.enum(["shipper", "carrier"]),
      reason: z.enum(["damage", "not_delivered", "late", "missing_items", "overcharge", "no_show", "other"]),
      details: policyText({ label: "what happened", min: 30, max: 4000, multiline: true, required: true, contacts: false, minMessage: "Describe what happened in at least 30 characters." }),
    }),
  )
  .action(async ({ parsedInput, ctx }) => {
    const created = await adminOpenDispute(ctx.actor, parsedInput.loadId, parsedInput);
    refresh();
    return { id: created.id };
  });

export const addAdminNoteAction = adminAction
  .inputSchema(z.object({ entity: z.enum(NOTE_ENTITIES), entityId: z.string().min(1).max(100), body: z.string().trim().min(2, "Write a note").max(4000) }))
  .action(async ({ parsedInput, ctx }) => {
    await addAdminNote(ctx.actor, parsedInput.entity, parsedInput.entityId, parsedInput.body);
    revalidatePath("/admin", "layout");
    return { ok: true };
  });

export const recordManualPaymentAction = adminAction.inputSchema(z.object({ paymentId: z.uuid(), reason })).action(async ({ parsedInput, ctx }) => {
  await recordManualPayment(ctx.actor, parsedInput.paymentId, parsedInput.reason);
  refreshMarketplace();
  return { ok: true };
});

export const recordManualRefundAction = adminAction
  .inputSchema(z.object({ paymentId: z.uuid(), refundCents: z.number().int().min(1).max(100_000_000), reason }))
  .action(async ({ parsedInput, ctx }) => {
    await recordManualRefund(ctx.actor, parsedInput.paymentId, parsedInput.refundCents, parsedInput.reason);
    refresh();
    return { ok: true };
  });

export const setReviewHiddenAction = adminAction.inputSchema(z.object({ reviewId: z.uuid(), hidden: z.boolean() })).action(async ({ parsedInput, ctx }) => {
  await setReviewHidden(ctx.actor, parsedInput.reviewId, parsedInput.hidden);
  refresh();
  return { ok: true };
});

export const setReviewReplyAction = adminAction
  .inputSchema(z.object({ reviewId: z.uuid(), reply: policyText({ label: "the reply", max: 1000, multiline: true, contacts: false }).optional() }))
  .action(async ({ parsedInput, ctx }) => {
    await setReviewReply(ctx.actor, parsedInput.reviewId, parsedInput.reply ?? null);
    refresh();
    return { ok: true };
  });

export const deleteReviewAction = adminAction.inputSchema(z.object({ reviewId: z.uuid() })).action(async ({ parsedInput, ctx }) => {
  await deleteReview(ctx.actor, parsedInput.reviewId);
  refresh();
  return { ok: true };
});
