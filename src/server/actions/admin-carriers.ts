"use server";

import { randomBytes, randomUUID } from "node:crypto";
import { hashPassword } from "better-auth/crypto";
import { and, eq, inArray, like, ne, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { carrierSlug, createCarrierSchema, deletionBlockers, updateCarrierSchema } from "@/features/admin/carrier-schema";
import { validateTiers } from "@/features/moving/pricing";
import { log } from "@/lib/log";
import { getCarrierActivity, userHasOtherActivity } from "@/server/admin/carriers";
import { assertAdmin, getActor } from "@/server/actor";
import { auth } from "@/server/auth/auth";
import { db } from "@/server/db/client";
import { account, auditLog, carrierProfile, carrierRateTier, carrierServiceRates, invitation, member, organization, session, user } from "@/server/db/schema";
import { refreshCarrierActivation, safely } from "@/server/nurture";
import { consumeRateLimit } from "@/server/rate-limit";
import { ActionError, authedAction } from "./safe-action";

const SUSPEND_REASON = "Carrier company suspended by AllShip";

const adminAction = authedAction.use(async ({ next, ctx }) => {
  const actor = await getActor(ctx.user.id);
  assertAdmin(actor);
  return next({ ctx: { ...ctx, actor } });
});

const orgInput = z.object({ orgId: z.string().min(1).max(100) });

function uniqueConstraint(error: unknown): string | null {
  let current: unknown = error;
  for (let i = 0; i < 3 && current && typeof current === "object"; i++) {
    const e = current as { code?: string; constraint?: string; cause?: unknown };
    if (e.code === "23505") return e.constraint ?? "";
    current = e.cause;
  }
  return null;
}

async function usdotOwner(usdot: string, exceptOrgId?: string) {
  const [row] = await db
    .select({ legalName: carrierProfile.legalName })
    .from(carrierProfile)
    .where(exceptOrgId ? and(eq(carrierProfile.usdotNumber, usdot), ne(carrierProfile.orgId, exceptOrgId)) : eq(carrierProfile.usdotNumber, usdot))
    .limit(1);
  return row?.legalName ?? null;
}

function revalidateCarriers(orgId?: string) {
  revalidatePath("/admin", "layout");
  if (orgId) revalidatePath(`/admin/carriers/${orgId}`);
}

export const createCarrierAction = adminAction.inputSchema(createCarrierSchema).action(async ({ parsedInput: input, ctx }) => {
  if (!(await consumeRateLimit(`admin-create-carrier:${ctx.actor.userId}`, 50, 3600))) {
    throw new ActionError("You're creating carriers too quickly. Wait a few minutes.");
  }
  const usdot = input.usdotNumber || null;
  const [existingUser] = await db.select({ id: user.id }).from(user).where(eq(user.email, input.ownerEmail)).limit(1);
  if (existingUser) throw new ActionError(`An account with ${input.ownerEmail} already exists. Use a different owner email.`);
  if (usdot) {
    const taken = await usdotOwner(usdot);
    if (taken) throw new ActionError(`USDOT ${usdot} already belongs to ${taken}.`);
  }

  const orgId = randomUUID();
  const userId = randomUUID();
  const now = new Date();
  const passwordHash = await hashPassword(randomBytes(32).toString("hex"));
  const ownerName = `${input.ownerFirstName} ${input.ownerLastName}`;

  try {
    await db.transaction(async (tx) => {
      await tx.insert(user).values({
        id: userId,
        name: ownerName,
        email: input.ownerEmail,
        emailVerified: true,
        firstName: input.ownerFirstName,
        lastName: input.ownerLastName,
        phone: input.ownerPhone || null,
        accountType: "carrier",
        role: "user",
        onboardingCompletedAt: now,
      });
      await tx.insert(account).values({ id: randomUUID(), accountId: userId, providerId: "credential", userId, password: passwordHash });
      await tx.insert(organization).values({ id: orgId, name: input.dbaName || input.legalName, slug: carrierSlug(input.dbaName || input.legalName, orgId) });
      await tx.insert(member).values({ id: randomUUID(), organizationId: orgId, userId, role: "owner" });
      await tx.insert(carrierProfile).values({
        orgId,
        legalName: input.legalName,
        dbaName: input.dbaName || null,
        usdotNumber: usdot,
        mcNumber: input.mcNumber || null,
        phone: input.phone || null,
        website: input.website,
        yearsInBusiness: input.yearsInBusiness,
        serviceStates: [...new Set(input.serviceStates)].sort(),
        categories: [...new Set(input.categories)],
        equipment: input.equipment,
        about: input.about || null,
        fmcsaStatus: input.fmcsaStatus,
        fmcsaCheckedAt: input.fmcsaStatus === "pending" ? null : now,
        instantQuotes: input.instantQuotes,
        instantQuoteMinMiles: input.instantQuoteMinMiles,
        instantQuoteMaxMiles: input.instantQuoteMaxMiles,
        hidden: input.hidden,
      });
      await tx.insert(auditLog).values({
        actorId: ctx.actor.userId,
        action: "carrier.create",
        entity: "organization",
        entityId: orgId,
        diff: { legalName: input.legalName, usdot, ownerEmail: input.ownerEmail, fmcsaStatus: input.fmcsaStatus, hidden: input.hidden, signInLink: input.sendSignInLink },
      });
    });
  } catch (error) {
    const constraint = uniqueConstraint(error);
    if (constraint === "carrier_usdot_uq") throw new ActionError(`USDOT ${usdot} is already on AllShip.`);
    if (constraint === "user_email_uq") throw new ActionError(`An account with ${input.ownerEmail} already exists. Use a different owner email.`);
    if (constraint !== null) throw new ActionError("That company clashes with an existing record. Try again.");
    throw error;
  }

  let emailed = false;
  if (input.sendSignInLink) {
    try {
      await auth.api.requestPasswordReset({ body: { email: input.ownerEmail, redirectTo: "/reset-password" } });
      emailed = true;
    } catch (error) {
      log.error("carrier owner sign-in link failed", { scope: "admin", orgId, err: error });
    }
  }

  revalidateCarriers();
  return { orgId, emailed };
});

export const updateCarrierAction = adminAction.inputSchema(updateCarrierSchema).action(async ({ parsedInput: input, ctx }) => {
  const tiers = [...input.tiers].sort((a, b) => a.fromMiles - b.fromMiles);
  const issues = validateTiers(tiers);
  if (issues.length) throw new ActionError(`Rate tier ${issues[0]!.index + 1}: ${issues[0]!.message}.`);
  const usdot = input.usdotNumber || null;
  if (usdot) {
    const taken = await usdotOwner(usdot, input.orgId);
    if (taken) throw new ActionError(`USDOT ${usdot} already belongs to ${taken}.`);
  }

  let statusChanged: boolean;
  try {
    statusChanged = await db.transaction(async (tx) => {
      const [before] = await tx.select().from(carrierProfile).where(eq(carrierProfile.orgId, input.orgId)).limit(1).for("update");
      if (!before) throw new ActionError("This carrier no longer exists.");
      const changed = before.fmcsaStatus !== input.fmcsaStatus;
      const next = {
        legalName: input.legalName,
        dbaName: input.dbaName || null,
        usdotNumber: usdot,
        mcNumber: input.mcNumber || null,
        phone: input.phone || null,
        website: input.website,
        yearsInBusiness: input.yearsInBusiness,
        serviceStates: [...new Set(input.serviceStates)].sort(),
        categories: [...new Set(input.categories)],
        equipment: input.equipment,
        about: input.about || null,
        fmcsaStatus: input.fmcsaStatus,
        instantQuotes: input.instantQuotes,
        instantQuoteMinMiles: input.instantQuoteMinMiles,
        instantQuoteMaxMiles: input.instantQuoteMaxMiles,
        hidden: input.hidden,
      };
      const changes = Object.fromEntries(
        Object.entries(next).filter(([k, v]) => JSON.stringify(before[k as keyof typeof before] ?? null) !== JSON.stringify(v ?? null)),
      );
      await tx
        .update(carrierProfile)
        .set({ ...next, ...(changed ? { fmcsaCheckedAt: new Date() } : {}) })
        .where(eq(carrierProfile.orgId, input.orgId));
      await tx.update(organization).set({ name: input.dbaName || input.legalName }).where(eq(organization.id, input.orgId));
      await tx.delete(carrierRateTier).where(eq(carrierRateTier.orgId, input.orgId));
      if (tiers.length) await tx.insert(carrierRateTier).values(tiers.map((t) => ({ orgId: input.orgId, ...t })));
      await tx.insert(auditLog).values({
        actorId: ctx.actor.userId,
        action: "carrier.update",
        entity: "organization",
        entityId: input.orgId,
        diff: { fields: Object.keys(changes), ...(changed ? { status: input.fmcsaStatus } : {}), hidden: input.hidden, tiers: tiers.length },
      });
      return changed;
    });
  } catch (error) {
    if (uniqueConstraint(error) === "carrier_usdot_uq") throw new ActionError(`USDOT ${usdot} is already on AllShip.`);
    throw error;
  }

  if (statusChanged && input.fmcsaStatus === "verified") await safely("carrier verified", () => refreshCarrierActivation(input.orgId));
  revalidateCarriers(input.orgId);
  return { ok: true };
});

export const setCarrierHiddenAction = adminAction.inputSchema(orgInput.extend({ hidden: z.boolean() })).action(async ({ parsedInput: input, ctx }) => {
  const updated = await db.update(carrierProfile).set({ hidden: input.hidden }).where(eq(carrierProfile.orgId, input.orgId)).returning({ orgId: carrierProfile.orgId });
  if (!updated.length) throw new ActionError("This carrier no longer exists.");
  await db.insert(auditLog).values({ actorId: ctx.actor.userId, action: input.hidden ? "carrier.hide" : "carrier.unhide", entity: "organization", entityId: input.orgId, diff: { hidden: input.hidden } });
  revalidateCarriers(input.orgId);
  return { ok: true };
});

export const setCarrierSuspendedAction = adminAction
  .inputSchema(orgInput.extend({ suspended: z.boolean(), note: z.string().trim().max(500).optional() }))
  .action(async ({ parsedInput: input, ctx }) => {
    const affected = await db.transaction(async (tx) => {
      const members = await tx
        .select({ userId: member.userId, role: user.role })
        .from(member)
        .innerJoin(user, eq(user.id, member.userId))
        .where(eq(member.organizationId, input.orgId));
      const ids = members.filter((m) => m.role !== "admin" && m.userId !== ctx.actor.userId).map((m) => m.userId);
      if (ids.length === 0) return [];
      if (input.suspended) {
        await tx.update(user).set({ banned: true, banReason: SUSPEND_REASON, banExpires: null }).where(and(inArray(user.id, ids), sql`coalesce(${user.banned}, false) = false`));
        await tx.delete(session).where(inArray(session.userId, ids));
      } else {
        await tx.update(user).set({ banned: false, banReason: null, banExpires: null }).where(and(inArray(user.id, ids), like(user.banReason, `${SUSPEND_REASON}%`)));
      }
      await tx.insert(auditLog).values({
        actorId: ctx.actor.userId,
        action: input.suspended ? "carrier.suspend" : "carrier.unsuspend",
        entity: "organization",
        entityId: input.orgId,
        diff: { members: ids.length, note: input.note || null },
      });
      return ids;
    });
    if (affected.length === 0) throw new ActionError("This company has no members that can be changed.");
    revalidateCarriers(input.orgId);
    revalidatePath("/admin/users");
    return { members: affected.length };
  });

export const deleteCarrierAction = adminAction.inputSchema(orgInput.extend({ confirmName: z.string().trim().max(200) })).action(async ({ parsedInput: input, ctx }) => {
  const result = await db.transaction(async (tx) => {
    const [profile] = await tx
      .select({ legalName: carrierProfile.legalName, usdot: carrierProfile.usdotNumber })
      .from(carrierProfile)
      .where(eq(carrierProfile.orgId, input.orgId))
      .limit(1)
      .for("update");
    if (!profile) throw new ActionError("This carrier no longer exists.");
    if (input.confirmName.toLowerCase() !== profile.legalName.trim().toLowerCase()) throw new ActionError("Type the company's legal name to confirm.");
    const blockers = deletionBlockers(await getCarrierActivity(input.orgId, tx));
    if (blockers.length) throw new ActionError(`This carrier has ${blockers.join(", ")}, so it can't be deleted. Hide it from the marketplace or suspend it instead.`);

    const members = await tx
      .select({ userId: member.userId, orgRole: member.role, role: user.role })
      .from(member)
      .innerJoin(user, eq(user.id, member.userId))
      .where(eq(member.organizationId, input.orgId));

    await tx.delete(invitation).where(eq(invitation.organizationId, input.orgId));
    await tx.delete(carrierRateTier).where(eq(carrierRateTier.orgId, input.orgId));
    await tx.delete(carrierServiceRates).where(eq(carrierServiceRates.orgId, input.orgId));
    await tx.delete(carrierProfile).where(eq(carrierProfile.orgId, input.orgId));
    await tx.delete(member).where(eq(member.organizationId, input.orgId));
    await tx.update(session).set({ activeOrganizationId: null }).where(eq(session.activeOrganizationId, input.orgId));

    const removedUsers: string[] = [];
    for (const m of members) {
      if (m.orgRole !== "owner" || m.role === "admin" || m.userId === ctx.actor.userId) continue;
      if (await userHasOtherActivity(m.userId, input.orgId, tx)) continue;
      await tx.delete(session).where(eq(session.userId, m.userId));
      await tx.delete(account).where(eq(account.userId, m.userId));
      await tx.delete(user).where(eq(user.id, m.userId));
      removedUsers.push(m.userId);
    }

    await tx.delete(organization).where(eq(organization.id, input.orgId));
    await tx.insert(auditLog).values({
      actorId: ctx.actor.userId,
      action: "carrier.delete",
      entity: "organization",
      entityId: input.orgId,
      diff: { legalName: profile.legalName, usdot: profile.usdot, members: members.length, deletedUsers: removedUsers.length },
    });
    return { members: members.length, deletedUsers: removedUsers.length };
  });
  revalidateCarriers();
  revalidatePath("/admin/users");
  return result;
});
