import "server-only";
import { asc, eq, sql } from "drizzle-orm";
import type { CarrierActivity } from "@/features/admin/carrier-schema";
import { db } from "@/server/db/client";
import { bid, carrierProfile, carrierRateTier, load, payment, payout } from "@/server/db/schema";

type Reader = Pick<typeof db, "select" | "execute">;

export async function getCarrierActivity(orgId: string, reader: Reader = db): Promise<CarrierActivity> {
  const [row] = await reader
    .select({
      bids: sql<number>`(select count(*)::int from ${bid} where ${bid.carrierOrgId} = ${orgId})`,
      loads: sql<number>`(select count(*)::int from ${load} where ${load.carrierOrgId} = ${orgId})`,
      payments: sql<number>`(select count(*)::int from ${payment} join ${bid} on ${bid.id} = ${payment.bidId} where ${bid.carrierOrgId} = ${orgId})`,
      payouts: sql<number>`(select count(*)::int from ${payout} where ${payout.carrierOrgId} = ${orgId})`,
    })
    .from(carrierProfile)
    .where(eq(carrierProfile.orgId, orgId))
    .limit(1);
  return { bids: Number(row?.bids ?? 0), loads: Number(row?.loads ?? 0), payments: Number(row?.payments ?? 0), payouts: Number(row?.payouts ?? 0) };
}

export async function getCarrierRateTiers(orgId: string) {
  return db
    .select({ fromMiles: carrierRateTier.fromMiles, toMiles: carrierRateTier.toMiles, ratePerCuFtCents: carrierRateTier.ratePerCuFtCents })
    .from(carrierRateTier)
    .where(eq(carrierRateTier.orgId, orgId))
    .orderBy(asc(carrierRateTier.fromMiles));
}

export async function userHasOtherActivity(userId: string, orgId: string, reader: Reader = db) {
  const { rows } = await reader.execute<{ active: boolean }>(sql`
    select (
      exists (select 1 from member where user_id = ${userId} and organization_id <> ${orgId})
      or exists (select 1 from load where shipper_id = ${userId} or driver_id = ${userId})
      or exists (select 1 from bid where created_by = ${userId})
      or exists (select 1 from payment where shipper_id = ${userId})
      or exists (select 1 from message where sender_id = ${userId})
      or exists (select 1 from dispute where opened_by = ${userId})
      or exists (select 1 from review where shipper_id = ${userId})
      or exists (select 1 from post where author_id = ${userId})
    ) as active
  `);
  return Boolean(rows[0]?.active);
}
