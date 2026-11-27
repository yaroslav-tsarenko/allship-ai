import "server-only";
import { and, desc, eq } from "drizzle-orm";
import { assertAdmin, type Actor } from "@/server/actor";
import { db } from "@/server/db/client";
import { adminNote, auditLog, user } from "@/server/db/schema";

export const NOTE_ENTITIES = ["dispute", "load", "payment"] as const;
export type NoteEntity = (typeof NOTE_ENTITIES)[number];

export async function listAdminNotes(entity: NoteEntity, entityId: string) {
  return db
    .select({ id: adminNote.id, body: adminNote.body, createdAt: adminNote.createdAt, authorName: user.name })
    .from(adminNote)
    .leftJoin(user, eq(user.id, adminNote.authorId))
    .where(and(eq(adminNote.entity, entity), eq(adminNote.entityId, entityId)))
    .orderBy(desc(adminNote.createdAt))
    .limit(100);
}

export async function addAdminNote(actor: Actor, entity: NoteEntity, entityId: string, body: string) {
  assertAdmin(actor);
  const [row] = await db.insert(adminNote).values({ entity, entityId, authorId: actor.userId, body: body.trim().slice(0, 4000) }).returning({ id: adminNote.id });
  await db.insert(auditLog).values({ actorId: actor.userId, action: "admin_note.create", entity, entityId, diff: { noteId: row?.id } });
  return row;
}
