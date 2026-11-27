import "server-only";
import { eq, sql, type SQL } from "drizzle-orm";
import { db } from "@/server/db/client";
import { carrierProfile, load, user } from "@/server/db/schema";

type Reader = Pick<typeof db, "select">;

export async function userHidden(userId: string | null | undefined, reader: Reader = db) {
  if (!userId) return false;
  const [row] = await reader.select({ hidden: user.hidden }).from(user).where(eq(user.id, userId)).limit(1);
  return Boolean(row?.hidden);
}

export async function orgHidden(orgId: string | null | undefined, reader: Reader = db) {
  if (!orgId) return false;
  const [row] = await reader.select({ hidden: carrierProfile.hidden }).from(carrierProfile).where(eq(carrierProfile.orgId, orgId)).limit(1);
  return Boolean(row?.hidden);
}

export function loadVisibleToOrg(orgId: string | null): SQL {
  return orgId ? sql`${load.hidden} = coalesce((select cp.hidden from ${carrierProfile} cp where cp.org_id = ${orgId}), false)` : eq(load.hidden, false);
}
