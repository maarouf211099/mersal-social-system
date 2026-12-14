import "server-only";
import { prisma } from "./prisma";

/** رقم القرار الجاي (ق-NN) */
export async function nextDecisionNo(): Promise<string> {
  const rows = await prisma.decision.findMany({ select: { no: true } });
  let max = 0;
  for (const r of rows) { const m = r.no.match(/(\d+)$/); if (m) max = Math.max(max, Number(m[1])); }
  return `ق-${String(max + 1).padStart(2, "0")}`;
}
