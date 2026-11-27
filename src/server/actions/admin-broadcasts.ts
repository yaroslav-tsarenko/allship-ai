"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { adminEmailFields, checkCta } from "@/lib/admin-email-schema";
import { broadcastAudiences, MAX_CUSTOM_EMAILS, parseEmailList } from "@/lib/broadcast-audience";
import { firstNameOf } from "@/lib/email-markdown";
import { cancelBroadcast, createBroadcast } from "@/server/broadcasts/admin";
import { resolveAudience } from "@/server/broadcasts/audience";
import { db } from "@/server/db/client";
import { user } from "@/server/db/schema";
import { sendAdminMessage } from "@/server/email/admin-message";
import { consumeRateLimit } from "@/server/rate-limit";
import { adminAction, audit } from "./admin-action";
import { ActionError } from "./safe-action";

const audienceFields = { audience: z.enum(broadcastAudiences), customEmails: z.string().max(400_000).optional() };

function customList(audience: (typeof broadcastAudiences)[number], raw: string | undefined) {
  if (audience !== "custom") return { valid: [], invalid: [] };
  const parsed = parseEmailList(raw ?? "");
  if (parsed.valid.length === 0) throw new ActionError("Paste at least one valid email address.");
  if (parsed.valid.length > MAX_CUSTOM_EMAILS) throw new ActionError(`Custom lists are limited to ${MAX_CUSTOM_EMAILS.toLocaleString("en-US")} addresses.`);
  return parsed;
}

export const previewAudienceAction = adminAction.inputSchema(z.object(audienceFields)).action(async ({ parsedInput }) => {
  const list = customList(parsedInput.audience, parsedInput.customEmails);
  const { recipients, excluded } = await resolveAudience(parsedInput.audience, list.valid);
  return { count: recipients.length, excluded, invalid: list.invalid.slice(0, 20), invalidCount: list.invalid.length, sample: recipients.slice(0, 5).map((r) => r.email) };
});

export const sendBroadcastTestAction = adminAction.inputSchema(z.object(adminEmailFields).superRefine(checkCta)).action(async ({ parsedInput, ctx }) => {
  if (!(await consumeRateLimit(`admin-broadcast-test:${ctx.actor.userId}`, 20, 3600))) throw new ActionError("That's a lot of test emails. Wait a few minutes.");
  const [me] = await db.select({ email: user.email, firstName: user.firstName, name: user.name }).from(user).where(eq(user.id, ctx.actor.userId)).limit(1);
  if (!me) throw new ActionError("Your account was not found.");
  let result;
  try {
    result = await sendAdminMessage({ ...parsedInput, subject: `[Test] ${parsedInput.subject}` }, { email: me.email, userId: ctx.actor.userId, firstName: firstNameOf(me) }, { category: "transactional", tag: "broadcast-test", sequence: "broadcast_test", template: "broadcast_test", withUnsubscribe: true, log: false });
  } catch {
    throw new ActionError("The email provider rejected the test. Try again in a minute.");
  }
  if (result.status === "suppressed") throw new ActionError("Your own address is suppressed after a hard bounce, so the test was not sent.");
  return { email: me.email, status: result.status };
});

export const createBroadcastAction = adminAction
  .inputSchema(z.object({ ...adminEmailFields, ...audienceFields, expectedCount: z.number().int().min(1) }).superRefine(checkCta))
  .action(async ({ parsedInput, ctx }) => {
    if (!(await consumeRateLimit(`admin-broadcast-create:${ctx.actor.userId}`, 10, 3600))) throw new ActionError("You've started several broadcasts this hour. Wait before starting another.");
    const { audience, customEmails, expectedCount, ...content } = parsedInput;
    const list = customList(audience, customEmails);
    const created = await createBroadcast({ content, audience, customEmails: list.valid, createdBy: ctx.actor.userId });
    if (!created.ok) throw new ActionError("No one in this audience can receive marketing email right now.");
    await audit(ctx.actor.userId, "broadcast.create", "email_broadcast", created.id, { subject: content.subject, audience, recipients: created.total, expectedCount, excluded: created.excluded });
    revalidatePath("/admin/emails/broadcasts");
    return { id: created.id, total: created.total };
  });

export const cancelBroadcastAction = adminAction.inputSchema(z.object({ id: z.string().uuid() })).action(async ({ parsedInput, ctx }) => {
  const skipped = await cancelBroadcast(parsedInput.id);
  if (skipped === null) throw new ActionError("This broadcast has already finished.");
  await audit(ctx.actor.userId, "broadcast.cancel", "email_broadcast", parsedInput.id, { skipped });
  revalidatePath("/admin/emails/broadcasts");
  revalidatePath(`/admin/emails/broadcasts/${parsedInput.id}`);
  return { skipped };
});
