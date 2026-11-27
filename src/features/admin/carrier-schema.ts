import { z } from "zod";
import { loadCategories } from "@/server/db/schema/enums";

export const MAX_QUOTE_MILES = 6000;
export const MAX_EQUIPMENT = 30;
export const MAX_TIERS = 20;

export const adminFmcsaStatuses = ["verified", "manual_review", "pending"] as const;
export const editableFmcsaStatuses = ["unverified", "pending", "verified", "failed", "manual_review"] as const;

export function parseList(text: string, max = MAX_EQUIPMENT) {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of text.split(/[,\n]/)) {
    const item = raw.trim().replace(/\s+/g, " ");
    const key = item.toLowerCase();
    if (!item || seen.has(key)) continue;
    seen.add(key);
    out.push(item);
    if (out.length >= max) break;
  }
  return out;
}

export function normalizeWebsite(value: string) {
  const v = value.trim();
  if (!v) return null;
  const withScheme = /^https?:\/\//i.test(v) ? v : `https://${v}`;
  try {
    const url = new URL(withScheme);
    if (!url.hostname.includes(".") || /\s/.test(v)) return undefined;
    return url.toString().replace(/\/$/, "");
  } catch {
    return undefined;
  }
}

export function carrierSlug(name: string, suffix: string) {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/, "");
  return `${base || "carrier"}-${suffix.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 8)}`;
}

export function dollarsToCents(value: string) {
  const v = value.replace(/[$,\s]/g, "");
  if (!v) return 0;
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
}

export type CarrierActivity = { bids: number; loads: number; payments: number; payouts: number };

const plural = (n: number, one: string, many: string) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

export function deletionBlockers(activity: CarrierActivity) {
  const out: string[] = [];
  if (activity.bids > 0) out.push(plural(activity.bids, "bid", "bids"));
  if (activity.loads > 0) out.push(plural(activity.loads, "load", "loads"));
  if (activity.payments > 0) out.push(plural(activity.payments, "payment", "payments"));
  if (activity.payouts > 0) out.push(plural(activity.payouts, "payout", "payouts"));
  return out;
}

const phone = z
  .string()
  .trim()
  .max(20)
  .regex(/^$|^\+?[0-9 ()-]{10,20}$/, "Enter a US phone number, for example (555) 123-4567");

const authorityNumber = (label: string, prefix: RegExp) =>
  z
    .string()
    .trim()
    .transform((v) => v.replace(prefix, ""))
    .pipe(z.string().regex(/^$|^\d{1,8}$/, `${label} numbers have up to 8 digits`));

const website = z
  .string()
  .max(200)
  .transform((v, ctx) => {
    const url = normalizeWebsite(v);
    if (url === undefined) {
      ctx.addIssue({ code: "custom", message: "Enter a website like example.com" });
      return z.NEVER;
    }
    return url;
  });

const miles = z.number().int("Use whole miles").min(0, "Use 0 or more").max(MAX_QUOTE_MILES, `Up to ${MAX_QUOTE_MILES} miles`);

const companyShape = {
  legalName: z.string().trim().min(2, "Enter the company's legal name").max(120),
  dbaName: z.string().trim().max(120),
  usdotNumber: authorityNumber("USDOT", /^(usdot|dot)[-\s#]*/i),
  mcNumber: authorityNumber("MC", /^mc[-\s#]*/i),
  phone,
  website,
  yearsInBusiness: z.number().int("Use whole years").min(0).max(200).nullable(),
  serviceStates: z.array(z.string().regex(/^[A-Z]{2}$/)).max(60),
  categories: z.array(z.enum(loadCategories)).max(loadCategories.length),
  equipment: z.array(z.string().trim().min(1).max(60)).max(MAX_EQUIPMENT),
  about: z.string().trim().max(2000),
  instantQuotes: z.boolean(),
  instantQuoteMinMiles: miles,
  instantQuoteMaxMiles: miles,
  hidden: z.boolean(),
};

const milesOrder = <T extends { instantQuoteMinMiles: number; instantQuoteMaxMiles: number }>(v: T, ctx: z.RefinementCtx) => {
  if (v.instantQuoteMaxMiles < v.instantQuoteMinMiles) ctx.addIssue({ code: "custom", path: ["instantQuoteMaxMiles"], message: "Must be at or above the minimum" });
};

export const createCarrierSchema = z
  .object({
    ...companyShape,
    fmcsaStatus: z.enum(adminFmcsaStatuses),
    ownerFirstName: z.string().trim().min(1, "Enter a first name").max(60),
    ownerLastName: z.string().trim().min(1, "Enter a last name").max(60),
    ownerEmail: z.string().trim().toLowerCase().max(200).pipe(z.email("Enter a valid email")),
    ownerPhone: phone,
    sendSignInLink: z.boolean(),
  })
  .superRefine(milesOrder);

export const tierSchema = z.object({
  fromMiles: z.number().int().min(0).max(MAX_QUOTE_MILES),
  toMiles: z.number().int().min(0).max(MAX_QUOTE_MILES),
  ratePerCuFtCents: z.number().int().min(1).max(100_000),
});

export const updateCarrierSchema = z
  .object({
    orgId: z.string().min(1).max(100),
    ...companyShape,
    fmcsaStatus: z.enum(editableFmcsaStatuses),
    tiers: z.array(tierSchema).max(MAX_TIERS),
  })
  .superRefine(milesOrder);

export type CreateCarrierInput = z.input<typeof createCarrierSchema>;
export type UpdateCarrierInput = z.input<typeof updateCarrierSchema>;
