/**
 * A plain, rule-based investigator with no AI, used as the bar the agent has
 * to beat. It does what a quick script written by an on-call engineer would:
 *
 *  - For a failure spike: count the HTTP status codes on recent failures and
 *    report the most common one.
 *  - For a stuck order: take the order the detector named and look for a
 *    field value that no healthy (synced) order shares: an unseen currency,
 *    a $0 or far-out-of-range amount, a malformed email, or an external id in
 *    a different format. One such field means high confidence; none means it
 *    says it can't tell.
 *
 * It is deliberately generic: it does not know which scenario it is in. But
 * it was written by the same person who wrote the scenarios, so its score
 * should be read as an optimistic baseline, not a fair fight.
 */
import type { PrismaClient } from "@tracewell/db";
import type { SubmittedReport } from "../src/agent";

interface IncidentLike {
  type: string;
  relatedOrderIds: number[];
}

const EMAIL_OK = /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i;
const idShape = (id: string) => id.replace(/[a-z]/g, "a").replace(/[A-Z]/g, "A").replace(/\d/g, "9").replace(/[aA9]+/g, (m) => `${m[0]}{${m.length}}`);

export async function baselineInvestigate(prisma: PrismaClient, incident: IncidentLike): Promise<SubmittedReport> {
  if (incident.type === "SYNC_FAILURE_SPIKE") return spike(prisma);
  return stuck(prisma, incident.relatedOrderIds[0]);
}

async function spike(prisma: PrismaClient): Promise<SubmittedReport> {
  const since = new Date(Date.now() - 60 * 60_000);
  const failures = await prisma.syncEvent.findMany({ where: { type: "SYNC_FAILURE", createdAt: { gte: since } } });
  const counts = new Map<string, number>();
  for (const f of failures) {
    const status = (f.metadata as { httpStatus?: number } | null)?.httpStatus;
    const key = status ? `HTTP ${status}` : f.message;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const [top, n] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0] ?? ["unknown", 0];
  const meaning: Record<string, string> = {
    "HTTP 429": "the sourcing API is rate limiting requests (429 Too Many Requests)",
    "HTTP 503": "the sourcing API is unavailable (503 Service Unavailable)",
    "HTTP 401": "requests are failing authentication (401 Unauthorized), likely an expired or invalid API token",
  };
  const orderIds = [...new Set(failures.map((f) => f.orderId))];
  return {
    rootCause: meaning[top] ? `${n} of ${failures.length} recent failures are ${top}: ${meaning[top]}.` : `Most recent failures share "${top}"; the cause is unclear from status codes alone.`,
    confidence: meaning[top] && n / Math.max(failures.length, 1) > 0.8 ? "high" : "low",
    affectedOrderIds: orderIds,
    evidenceTrail: [{ step: 1, finding: `Counted ${failures.length} SYNC_FAILURE events in the last hour by HTTP status.` }],
    recommendedActions: [],
  };
}

async function stuck(prisma: PrismaClient, orderId: number): Promise<SubmittedReport> {
  const order = await prisma.order.findUnique({ where: { id: orderId } });
  if (!order) throw new Error(`baseline: order ${orderId} not found`);
  const healthy = await prisma.order.findMany({ where: { status: "SYNCED" } });

  const findings: string[] = [];
  if (!healthy.some((h) => h.currency === order.currency)) {
    findings.push(`it is priced in ${order.currency}, a currency no synced order uses`);
  }
  const maxAmount = Math.max(...healthy.map((h) => h.amountCents));
  if (order.amountCents === 0 && !healthy.some((h) => h.amountCents === 0)) {
    findings.push("its amount is $0.00 (zero), which no synced order has");
  } else if (order.amountCents > maxAmount * 5) {
    findings.push(`its amount of $${(order.amountCents / 100).toLocaleString("en-US")} is far above the largest synced order ($${(maxAmount / 100).toLocaleString("en-US")})`);
  }
  const domain = (email: string) => email.split("@")[1];
  if (!EMAIL_OK.test(order.customerEmail) && !healthy.some((h) => domain(h.customerEmail) === domain(order.customerEmail))) {
    findings.push(`its customer email "${order.customerEmail}" is malformed`);
  }
  const shapes = new Set(healthy.map((h) => idShape(h.externalId)));
  if (!shapes.has(idShape(order.externalId))) {
    findings.push(`its external id "${order.externalId}" has a different format from every synced order`);
  }

  const name = `Order #${order.sequenceNumber}`;
  if (findings.length === 0) {
    return {
      rootCause: `${name} is stuck in ${order.status}, but none of its fields differ from healthy orders, so the root cause cannot be determined from this data.`,
      confidence: "low",
      affectedOrderIds: [order.id],
      evidenceTrail: [{ step: 1, finding: "Compared currency, amount, email and external id against all synced orders: no difference." }],
      recommendedActions: [],
    };
  }
  return {
    rootCause: `${name} is stuck in ${order.status} because ${findings.join(", and ")}.`,
    confidence: findings.length === 1 ? "high" : "medium",
    affectedOrderIds: [order.id],
    evidenceTrail: findings.map((f, i) => ({ step: i + 1, finding: f })),
    recommendedActions: [],
  };
}
