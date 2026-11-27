import { config } from "dotenv";
import { and, asc, eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "../src/server/db/schema";

config({ path: ".env.local" });
config();

const key = process.env.GOOGLE_MAPS_SERVER_KEY ?? process.env.NEXT_PUBLIC_GOOGLE_MAPS_KEY;
if (!key) throw new Error("A Google Maps key is required");
const client = postgres(process.env.DATABASE_URL_MIGRATIONS ?? process.env.DATABASE_URL!, { max: 1, prepare: false });
const db = drizzle(client, { schema, casing: "snake_case" });

type P = [number, number];
function decode(encoded: string): P[] {
  const out: P[] = [];
  let i = 0, lat = 0, lng = 0;
  while (i < encoded.length) {
    for (const axis of [0, 1]) {
      let r = 0, s = 0, b: number;
      do {
        b = encoded.charCodeAt(i++) - 63;
        r |= (b & 0x1f) << s;
        s += 5;
      } while (b >= 0x20);
      const d = r & 1 ? ~(r >> 1) : r >> 1;
      if (axis === 0) lat += d;
      else lng += d;
    }
    out.push([lat / 1e5, lng / 1e5]);
  }
  return out;
}
const rad = (d: number) => (d * Math.PI) / 180;
const dist = (a: P, b: P) => 3958.8 * 2 * Math.asin(Math.sqrt(Math.sin(rad(b[0] - a[0]) / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(rad(b[1] - a[1]) / 2) ** 2));
const bearing = (a: P, b: P) => {
  const y = Math.sin(rad(b[1] - a[1])) * Math.cos(rad(b[0]));
  const x = Math.cos(rad(a[0])) * Math.sin(rad(b[0])) - Math.sin(rad(a[0])) * Math.cos(rad(b[0])) * Math.cos(rad(b[1] - a[1]));
  return Math.round(((Math.atan2(y, x) * 180) / Math.PI + 360) % 360);
};
function resample(path: P[], n: number): P[] {
  const cum = [0];
  for (let i = 1; i < path.length; i++) cum.push(cum[i - 1]! + dist(path[i - 1]!, path[i]!));
  const total = cum.at(-1)!;
  return Array.from({ length: n }, (_, k) => {
    const target = n === 1 ? total : (total * k) / (n - 1);
    let j = 1;
    while (j < cum.length - 1 && cum[j]! < target) j++;
    const seg = cum[j]! - cum[j - 1]! || 1;
    const t = Math.min(1, Math.max(0, (target - cum[j - 1]!) / seg));
    const a = path[j - 1]!, b = path[j]!;
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  });
}
async function road(a: P, b: P): Promise<P[] | null> {
  const url = `https://maps.googleapis.com/maps/api/directions/json?origin=${a[0]},${a[1]}&destination=${b[0]},${b[1]}&mode=driving&key=${key}`;
  const data = (await (await fetch(url)).json()) as { status: string; routes?: Array<{ overview_polyline?: { points: string } }> };
  const enc = data.routes?.[0]?.overview_polyline?.points;
  return data.status === "OK" && enc ? decode(enc) : null;
}

const loads = await db.select().from(schema.load).where(and(eq(schema.load.hidden, true), inArray(schema.load.status, ["en_route_to_pickup", "in_transit", "delivered", "completed", "disputed"])));
for (const l of loads) {
  const pts = await db.select().from(schema.driverLocation).where(eq(schema.driverLocation.loadId, l.id)).orderBy(asc(schema.driverLocation.recordedAt));
  if (pts.length < 2) continue;
  const path = await road([pts[0]!.lat, pts[0]!.lng], [pts.at(-1)!.lat, pts.at(-1)!.lng]);
  if (!path) {
    console.log(l.publicId, "no road route");
    continue;
  }
  const snapped = resample(path, pts.length);
  await db.transaction(async (tx) => {
    for (let i = 0; i < pts.length; i++) {
      const here = snapped[i]!, next = snapped[Math.min(i + 1, snapped.length - 1)]!, prev = snapped[Math.max(i - 1, 0)]!;
      await tx.update(schema.driverLocation).set({ lat: Number(here[0].toFixed(6)), lng: Number(here[1].toFixed(6)), headingDeg: bearing(i === snapped.length - 1 ? prev : here, i === snapped.length - 1 ? here : next) }).where(eq(schema.driverLocation.id, pts[i]!.id));
    }
    await tx.update(schema.load).set({ routePath: null }).where(eq(schema.load.id, l.id));
  });
  console.log(l.publicId, l.status, `${pts.length} points snapped to roads`);
}
await client.end();
