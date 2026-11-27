import "server-only";
import { getActor } from "@/server/actor";
import { db } from "@/server/db/client";
import { auditLog } from "@/server/db/schema";
import { ActionError, authedAction } from "./safe-action";

export const adminAction = authedAction.use(async ({ next, ctx }) => {
  const actor = await getActor(ctx.user.id);
  if (!actor.isAdmin) throw new ActionError("Admins with two-step verification only.");
  return next({ ctx: { ...ctx, actor } });
});

export async function audit(actorId: string, action: string, entity: string, entityId: string | null, diff: Record<string, unknown> = {}) {
  await db.insert(auditLog).values({ actorId, action, entity, entityId, diff });
}
