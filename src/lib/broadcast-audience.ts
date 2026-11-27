export const broadcastAudiences = ["all", "shippers", "carriers", "newsletter", "custom"] as const;
export type BroadcastAudience = (typeof broadcastAudiences)[number];

export const audienceLabels: Record<BroadcastAudience, string> = {
  all: "All users",
  shippers: "Shippers",
  carriers: "Carriers",
  newsletter: "Newsletter subscribers",
  custom: "Custom list",
};

export const MAX_CUSTOM_EMAILS = 5000;

const emailPattern = /^[^\s@<>(),;:"[\]]+@[^\s@<>(),;:"[\]]+\.[a-z]{2,}$/i;

export const normalizeEmail = (email: string) => email.trim().toLowerCase();

export function parseEmailList(raw: string) {
  const valid: string[] = [];
  const invalid: string[] = [];
  const seen = new Set<string>();
  for (const token of raw.split(/[\s,;]+/)) {
    const cleaned = token.replace(/^<|>$/g, "").trim();
    if (!cleaned) continue;
    const email = normalizeEmail(cleaned);
    if (!emailPattern.test(email)) {
      invalid.push(cleaned);
      continue;
    }
    if (seen.has(email)) continue;
    seen.add(email);
    valid.push(email);
  }
  return { valid, invalid };
}

export type AudienceCandidate = { email: string; userId: string | null; firstName: string | null; hidden?: boolean; banned?: boolean };
export type ExclusionReason = "hidden" | "banned" | "deleted" | "suppressed" | "opted_out" | "duplicate" | "invalid";
export type AudienceExclusions = { suppressed: ReadonlySet<string>; optedOutUserIds: ReadonlySet<string>; hiddenEmails?: ReadonlySet<string> };

export const isDeletedEmail = (email: string) => email.endsWith("@deleted.allship.invalid");

export function filterAudience(candidates: AudienceCandidate[], exclusions: AudienceExclusions) {
  const recipients: { email: string; userId: string | null; firstName: string | null }[] = [];
  const excluded: Record<ExclusionReason, number> = { hidden: 0, banned: 0, deleted: 0, suppressed: 0, opted_out: 0, duplicate: 0, invalid: 0 };
  const seen = new Set<string>();
  for (const c of candidates) {
    const email = normalizeEmail(c.email);
    let reason: ExclusionReason | null = null;
    if (!emailPattern.test(email)) reason = "invalid";
    else if (seen.has(email)) reason = "duplicate";
    else if (c.hidden || exclusions.hiddenEmails?.has(email)) reason = "hidden";
    else if (isDeletedEmail(email)) reason = "deleted";
    else if (c.banned) reason = "banned";
    else if (exclusions.suppressed.has(email)) reason = "suppressed";
    else if (c.userId && exclusions.optedOutUserIds.has(c.userId)) reason = "opted_out";
    if (reason) {
      excluded[reason]++;
      continue;
    }
    seen.add(email);
    recipients.push({ email, userId: c.userId, firstName: c.firstName });
  }
  return { recipients, excluded };
}

export function batchAllowance({ batchSize, dailyCap, sentLast24h }: { batchSize: number; dailyCap: number; sentLast24h: number }) {
  return Math.max(0, Math.min(batchSize, dailyCap - sentLast24h));
}
