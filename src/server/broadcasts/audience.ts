import "server-only";
import { and, eq, inArray, isNotNull, isNull, sql, type SQL } from "drizzle-orm";
import { filterAudience, type AudienceCandidate, type BroadcastAudience } from "@/lib/broadcast-audience";
import { firstNameOf } from "@/lib/email-markdown";
import { db } from "@/server/db/client";
import { emailSuppression, newsletterSubscriber, notificationPreference, user } from "@/server/db/schema";

const MARKETING_PREFERENCE = "product_news";

async function userCandidates(where?: SQL): Promise<AudienceCandidate[]> {
  const rows = await db.select({ id: user.id, email: user.email, firstName: user.firstName, name: user.name, hidden: user.hidden, banned: user.banned }).from(user).where(where);
  return rows.map((r) => ({ email: r.email, userId: r.id, firstName: firstNameOf(r), hidden: r.hidden, banned: Boolean(r.banned) }));
}

async function byEmail(emails: string[]) {
  const map = new Map<string, { id: string; firstName: string | null; hidden: boolean; banned: boolean }>();
  for (let i = 0; i < emails.length; i += 1000) {
    const chunk = emails.slice(i, i + 1000);
    const rows = await db.select({ id: user.id, email: user.email, firstName: user.firstName, name: user.name, hidden: user.hidden, banned: user.banned }).from(user).where(inArray(sql`lower(${user.email})`, chunk));
    for (const r of rows) map.set(r.email.toLowerCase(), { id: r.id, firstName: firstNameOf(r), hidden: r.hidden, banned: Boolean(r.banned) });
  }
  return map;
}

async function emailCandidates(emails: string[]): Promise<AudienceCandidate[]> {
  const users = await byEmail(emails.map((e) => e.toLowerCase()));
  return emails.map((email) => {
    const u = users.get(email.toLowerCase());
    return { email, userId: u?.id ?? null, firstName: u?.firstName ?? null, hidden: u?.hidden ?? false, banned: u?.banned ?? false };
  });
}

async function candidatesFor(audience: BroadcastAudience, customEmails: string[]) {
  switch (audience) {
    case "all":
      return userCandidates();
    case "shippers":
      return userCandidates(eq(user.accountType, "shipper"));
    case "carriers":
      return userCandidates(eq(user.accountType, "carrier"));
    case "newsletter": {
      const subs = await db.select({ email: newsletterSubscriber.email }).from(newsletterSubscriber).where(and(isNotNull(newsletterSubscriber.confirmedAt), isNull(newsletterSubscriber.unsubscribedAt)));
      return emailCandidates(subs.map((s) => s.email));
    }
    case "custom":
      return emailCandidates(customEmails);
  }
}

export async function resolveAudience(audience: BroadcastAudience, customEmails: string[] = []) {
  const [candidates, suppressed, optedOut] = await Promise.all([
    candidatesFor(audience, customEmails),
    db.select({ email: emailSuppression.email }).from(emailSuppression),
    db
      .select({ userId: notificationPreference.userId })
      .from(notificationPreference)
      .where(and(eq(notificationPreference.channel, "email"), eq(notificationPreference.type, MARKETING_PREFERENCE), eq(notificationPreference.enabled, false))),
  ]);
  return filterAudience(candidates, { suppressed: new Set(suppressed.map((s) => s.email.toLowerCase())), optedOutUserIds: new Set(optedOut.map((o) => o.userId)) });
}

export async function marketingBlockFor(email: string, userId: string | null) {
  const [suppression] = await db.select({ reason: emailSuppression.reason }).from(emailSuppression).where(eq(emailSuppression.email, email)).limit(1);
  if (suppression) return suppression.reason;
  const [account] = userId
    ? await db.select({ hidden: user.hidden, banned: user.banned }).from(user).where(eq(user.id, userId)).limit(1)
    : await db.select({ hidden: user.hidden, banned: user.banned }).from(user).where(eq(sql`lower(${user.email})`, email)).limit(1);
  if (account?.hidden) return "hidden";
  if (account?.banned) return "banned";
  if (!userId) return null;
  const [muted] = await db
    .select({ enabled: notificationPreference.enabled })
    .from(notificationPreference)
    .where(and(eq(notificationPreference.userId, userId), eq(notificationPreference.channel, "email"), eq(notificationPreference.type, MARKETING_PREFERENCE), eq(notificationPreference.enabled, false)))
    .limit(1);
  return muted ? "opted_out" : null;
}
