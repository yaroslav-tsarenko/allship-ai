"use server";

import { APIError } from "better-auth/api";
import { and, count, eq, ne } from "drizzle-orm";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { adminEmailFields, checkCta } from "@/lib/admin-email-schema";
import { firstNameOf } from "@/lib/email-markdown";
import { deletionBlockedBy, userDeletionCounts } from "@/server/admin/users";
import { auth } from "@/server/auth/auth";
import { db } from "@/server/db/client";
import { member, user } from "@/server/db/schema";
import { renderAdminMessage, sendAdminMessage } from "@/server/email/admin-message";
import { consumeRateLimit } from "@/server/rate-limit";
import { adminAction, audit } from "./admin-action";
import { ActionError } from "./safe-action";

const inputSchema = z.object({
  email: z.email("Enter a valid email").trim().max(200),
  name: z.string().trim().min(1, "Enter a name").max(120),
  password: z.string().min(10, "Use at least 10 characters").max(128),
  accountType: z.enum(["shipper", "carrier"]),
  role: z.enum(["user", "admin"]),
  emailVerified: z.boolean(),
});

function authError(error: unknown, fallback: string): never {
  if (error instanceof APIError) throw new ActionError(error.message || fallback);
  throw error;
}

async function loadTarget(userId: string) {
  const [row] = await db
    .select({ id: user.id, email: user.email, name: user.name, firstName: user.firstName, lastName: user.lastName, phone: user.phone, role: user.role, banned: user.banned })
    .from(user)
    .where(eq(user.id, userId))
    .limit(1);
  if (!row) throw new ActionError("This user no longer exists.");
  return row;
}

const refresh = (userId: string) => {
  revalidatePath("/admin/users");
  revalidatePath(`/admin/users/${userId}`);
};

export const createUserAction = adminAction.inputSchema(inputSchema).action(async ({ parsedInput, ctx }) => {
  if (!(await consumeRateLimit(`admin-create-user:${ctx.actor.userId}`, 50, 3600))) {
    throw new ActionError("You're creating accounts too quickly. Wait a few minutes.");
  }

  try {
    const { user: created } = await auth.api.createUser({
      headers: await headers(),
      body: {
        email: parsedInput.email,
        name: parsedInput.name,
        password: parsedInput.password,
        role: parsedInput.role,
        data: { accountType: parsedInput.accountType, emailVerified: parsedInput.emailVerified },
      },
    });
    await audit(ctx.actor.userId, "user.create", "user", created.id, { email: created.email, role: parsedInput.role, accountType: parsedInput.accountType });
    revalidatePath("/admin/users");
    return { id: created.id, email: created.email };
  } catch (error) {
    authError(error, "Could not create the user.");
  }
});

const userId = z.string().trim().min(1).max(100);

export const updateUserProfileAction = adminAction
  .inputSchema(
    z.object({
      userId,
      firstName: z.string().trim().min(1, "Enter a first name").max(60),
      lastName: z.string().trim().max(60),
      phone: z
        .string()
        .trim()
        .max(32)
        .refine((v) => v === "" || /^\+?[0-9 ().-]{7,}$/.test(v), "Enter a valid phone number"),
    }),
  )
  .action(async ({ parsedInput, ctx }) => {
    const target = await loadTarget(parsedInput.userId);
    const next = { firstName: parsedInput.firstName, lastName: parsedInput.lastName || null, name: [parsedInput.firstName, parsedInput.lastName].filter(Boolean).join(" "), phone: parsedInput.phone || null };
    await db.update(user).set(next).where(eq(user.id, target.id));
    await audit(ctx.actor.userId, "user.update", "user", target.id, { before: { name: target.name, phone: target.phone }, after: { name: next.name, phone: next.phone } });
    refresh(target.id);
    return { ok: true };
  });

export const setUserRoleAction = adminAction.inputSchema(z.object({ userId, role: z.enum(["user", "admin"]) })).action(async ({ parsedInput, ctx }) => {
  const target = await loadTarget(parsedInput.userId);
  if (target.id === ctx.actor.userId && parsedInput.role !== "admin") throw new ActionError("You can't remove your own admin role. Ask another admin.");
  if ((target.role ?? "user") === parsedInput.role) return { ok: true };
  try {
    await auth.api.setRole({ headers: await headers(), body: { userId: target.id, role: parsedInput.role } });
  } catch (error) {
    authError(error, "Could not change the role.");
  }
  await audit(ctx.actor.userId, parsedInput.role === "admin" ? "user.make_admin" : "user.remove_admin", "user", target.id, { from: target.role ?? "user", to: parsedInput.role });
  refresh(target.id);
  return { ok: true };
});

export const setUserBanAction = adminAction
  .inputSchema(z.object({ userId, banned: z.boolean(), reason: z.string().trim().max(300).optional() }))
  .action(async ({ parsedInput, ctx }) => {
    const target = await loadTarget(parsedInput.userId);
    if (target.id === ctx.actor.userId) throw new ActionError("You can't ban yourself.");
    if (parsedInput.banned) {
      if (target.role === "admin") throw new ActionError("Remove the admin role before banning this account.");
      if (!parsedInput.reason || parsedInput.reason.length < 5) throw new ActionError("Add a reason of at least 5 characters.");
      try {
        await auth.api.banUser({ headers: await headers(), body: { userId: target.id, banReason: parsedInput.reason } });
      } catch (error) {
        authError(error, "Could not ban the user.");
      }
    } else {
      try {
        await auth.api.unbanUser({ headers: await headers(), body: { userId: target.id } });
      } catch (error) {
        authError(error, "Could not unban the user.");
      }
    }
    await audit(ctx.actor.userId, parsedInput.banned ? "user.ban" : "user.unban", "user", target.id, parsedInput.banned ? { note: parsedInput.reason } : {});
    refresh(target.id);
    return { ok: true };
  });

export const sendPasswordResetAction = adminAction.inputSchema(z.object({ userId })).action(async ({ parsedInput, ctx }) => {
  const target = await loadTarget(parsedInput.userId);
  if (target.banned) throw new ActionError("Unban the account before sending a reset link.");
  if (!(await consumeRateLimit(`admin-reset:${target.id}`, 3, 3600))) throw new ActionError("A reset link already went out several times this hour. Wait before sending another.");
  try {
    await auth.api.requestPasswordReset({ body: { email: target.email, redirectTo: "/reset-password" } });
  } catch (error) {
    authError(error, "Could not send the reset link.");
  }
  await audit(ctx.actor.userId, "user.password_reset_sent", "user", target.id, { email: target.email });
  refresh(target.id);
  return { email: target.email };
});

export const deleteUserAction = adminAction.inputSchema(z.object({ userId })).action(async ({ parsedInput, ctx }) => {
  const target = await loadTarget(parsedInput.userId);
  if (target.id === ctx.actor.userId) throw new ActionError("You can't delete your own account here.");
  if (target.role === "admin") throw new ActionError("Remove the admin role before deleting this account.");
  const blockers = deletionBlockedBy(await userDeletionCounts(target.id));
  if (blockers.length) throw new ActionError(`This account has ${blockers.join(", ")}, so it can't be deleted. Ban it instead.`);
  const owned = await db.select({ orgId: member.organizationId }).from(member).where(and(eq(member.userId, target.id), eq(member.role, "owner")));
  for (const o of owned) {
    const [others] = await db.select({ n: count() }).from(member).where(and(eq(member.organizationId, o.orgId), ne(member.userId, target.id)));
    const [owners] = await db.select({ n: count() }).from(member).where(and(eq(member.organizationId, o.orgId), eq(member.role, "owner"), ne(member.userId, target.id)));
    if ((others?.n ?? 0) > 0 && (owners?.n ?? 0) === 0) throw new ActionError("This user is the only owner of a company with teammates. Make someone else an owner, or ban the account instead.");
  }
  try {
    await auth.api.removeUser({ headers: await headers(), body: { userId: target.id } });
  } catch (error) {
    authError(error, "Could not delete the user.");
  }
  await audit(ctx.actor.userId, "user.delete", "user", target.id, { email: target.email, name: target.name });
  revalidatePath("/admin/users");
  return { ok: true };
});

export const sendUserEmailAction = adminAction.inputSchema(z.object({ ...adminEmailFields, userId }).superRefine(checkCta)).action(async ({ parsedInput, ctx }) => {
  const { userId: id, ...content } = parsedInput;
  const target = await loadTarget(id);
  if (!(await consumeRateLimit(`admin-user-email:${ctx.actor.userId}`, 60, 3600))) throw new ActionError("You're sending too many emails. Wait a few minutes.");
  let result;
  try {
    result = await sendAdminMessage(content, { email: target.email, userId: target.id, firstName: firstNameOf(target) }, { category: "transactional", tag: "admin-message", sequence: "admin_message", template: "admin_message", withUnsubscribe: false });
  } catch {
    throw new ActionError("The email provider rejected the message. Try again in a minute.");
  }
  await audit(ctx.actor.userId, "user.email", "user", target.id, { subject: content.subject, status: result.status });
  refresh(target.id);
  if (result.status === "suppressed") throw new ActionError("Not sent: this address hard-bounced earlier, so we stopped emailing it.");
  return { status: result.status, email: target.email };
});

export const previewAdminEmailAction = adminAction
  .inputSchema(z.object({ ...adminEmailFields, userId: userId.optional(), withUnsubscribe: z.boolean() }).superRefine(checkCta))
  .action(async ({ parsedInput, ctx }) => {
    const { userId: id, withUnsubscribe, ...content } = parsedInput;
    const target = id ? await loadTarget(id) : await loadTarget(ctx.actor.userId);
    return renderAdminMessage(content, { email: target.email, firstName: firstNameOf(target) }, withUnsubscribe);
  });
