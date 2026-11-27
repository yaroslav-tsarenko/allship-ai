const labelText: Record<string, string> = { lowest_price: "Lowest price", top_rated: "Top rated" };

export function moverCardOf(m: { name: string; verified: boolean; rating: number | null; reviewCount: number; completedLoads: number; shipperTotalCents: number; platformFeeCents: number; labels: string[] }, index: number) {
  const finite = (n: unknown) => (typeof n === "number" && Number.isFinite(n) ? n : 0);
  return {
    type: "mover" as const,
    mover: {
      rank: index + 1,
      name: m.name || "Verified mover",
      verified: Boolean(m.verified),
      rating: typeof m.rating === "number" && Number.isFinite(m.rating) ? m.rating : null,
      reviewCount: finite(m.reviewCount),
      completedLoads: finite(m.completedLoads),
      totalCents: finite(m.shipperTotalCents),
      reserveCents: finite(m.platformFeeCents),
      labels: (m.labels ?? []).map((l) => labelText[l] ?? l.replace(/_/g, " ")),
      bookText: `book ${index + 1}`,
    },
  };
}
