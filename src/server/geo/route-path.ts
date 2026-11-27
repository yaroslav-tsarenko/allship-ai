import "server-only";
import { eq } from "drizzle-orm";
import { env } from "@/env";
import { log } from "@/lib/log";
import { db } from "@/server/db/client";
import { load } from "@/server/db/schema";

export type LatLng = [number, number];
type Point = { lat: number; lng: number };

export function decodePolyline(encoded: string): LatLng[] {
  const out: LatLng[] = [];
  let index = 0, lat = 0, lng = 0;
  while (index < encoded.length) {
    for (const axis of [0, 1]) {
      let result = 0, shift = 0, byte: number;
      do {
        byte = encoded.charCodeAt(index++) - 63;
        result |= (byte & 0x1f) << shift;
        shift += 5;
      } while (byte >= 0x20);
      const delta = result & 1 ? ~(result >> 1) : result >> 1;
      if (axis === 0) lat += delta;
      else lng += delta;
    }
    out.push([lat / 1e5, lng / 1e5]);
  }
  return out;
}

export function thinPath(path: LatLng[], max = 500): LatLng[] {
  if (path.length <= max) return path;
  const step = (path.length - 1) / (max - 1);
  return Array.from({ length: max }, (_, i) => path[Math.round(i * step)]!);
}

export async function fetchRoadPath(from: Point, to: Point, waypoints: Point[] = []): Promise<LatLng[] | null> {
  const key = env.GOOGLE_MAPS_SERVER_KEY ?? env.NEXT_PUBLIC_GOOGLE_MAPS_KEY;
  if (!key) return null;
  const url = new URL("https://maps.googleapis.com/maps/api/directions/json");
  url.searchParams.set("origin", `${from.lat},${from.lng}`);
  url.searchParams.set("destination", `${to.lat},${to.lng}`);
  if (waypoints.length) url.searchParams.set("waypoints", waypoints.map((w) => `via:${w.lat},${w.lng}`).join("|"));
  url.searchParams.set("mode", "driving");
  url.searchParams.set("key", key);
  try {
    const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(10_000) });
    const data = (await res.json()) as { status: string; routes?: Array<{ overview_polyline?: { points: string } }> };
    const encoded = data.routes?.[0]?.overview_polyline?.points;
    if (data.status !== "OK" || !encoded) {
      log.warn("directions failed", { scope: "geo", status: data.status });
      return null;
    }
    return thinPath(decodePolyline(encoded));
  } catch (err) {
    log.warn("directions request failed", { scope: "geo", err });
    return null;
  }
}

const coords = (stop: { lat?: number | null; lng?: number | null } | null | undefined): Point | null =>
  stop && typeof stop.lat === "number" && typeof stop.lng === "number" ? { lat: stop.lat, lng: stop.lng } : null;

export async function routePathFor(row: Pick<typeof load.$inferSelect, "id" | "pickup" | "dropoff" | "routePath">): Promise<LatLng[] | null> {
  if (row.routePath && row.routePath.length > 1) return row.routePath;
  const from = coords(row.pickup);
  const to = coords(row.dropoff);
  if (!from || !to) return null;
  const path = await fetchRoadPath(from, to);
  if (path) await db.update(load).set({ routePath: path }).where(eq(load.id, row.id));
  return path;
}
