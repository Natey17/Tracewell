/**
 * Tests for the eval's own scenarios: every planted failure must be caught by
 * the real detectors, and the planted field must actually set the culprit
 * apart (or, for decoys, must NOT set it apart). If these fail, the eval
 * would be grading the agent on a broken test.
 */
import { describe, it, expect } from "vitest";
import { config } from "../src/config";
import { detectStuckOrders } from "../src/scanner/detectors/stuckOrders";
import { detectBlockedBacklog } from "../src/scanner/detectors/blockedBacklog";
import { detectSyncFailureSpike } from "../src/scanner/detectors/syncFailureSpike";
import { testPrisma } from "../test/helpers";
import { SCENARIOS, Builder } from "./scenarios";
import { baselineInvestigate } from "./baseline";

async function seed(id: string) {
  const sc = SCENARIOS.find((s) => s.id === id)!;
  const b = new Builder(sc.seed);
  const exp = sc.build(b);
  await b.write(testPrisma);
  return { sc, exp };
}

describe("eval scenarios", () => {
  it("has 30 scenarios with unique ids and seeds", () => {
    expect(SCENARIOS).toHaveLength(30);
    expect(new Set(SCENARIOS.map((s) => s.id)).size).toBe(30);
    expect(new Set(SCENARIOS.map((s) => s.seed)).size).toBe(30);
  });

  it.each(SCENARIOS.map((s) => s.id))("%s raises the incident it is meant to test", async (id) => {
    const { sc } = await seed(id);
    const anomalies = [
      ...(await detectStuckOrders(config.stuckOrderThresholdMinutes)),
      ...(await detectBlockedBacklog()),
      ...(await detectSyncFailureSpike()),
    ];
    expect(anomalies.map((a) => a.type)).toContain(sc.investigate);
  });

  it("currency scenarios: the culprit is the only non-USD order", async () => {
    for (const id of ["currency-mxn", "currency-eur", "currency-jpy", "currency-gbp"]) {
      const { exp } = await seed(id);
      const nonUsd = await testPrisma.order.findMany({ where: { currency: { not: "USD" } } });
      expect(nonUsd.map((o) => o.sequenceNumber)).toEqual([exp.culpritSeq]);
    }
  });

  it("amount scenarios: the culprit's amount is outside every healthy order's range", async () => {
    const { exp } = await seed("amount-high-1");
    const culprit = await testPrisma.order.findUnique({ where: { sequenceNumber: exp.culpritSeq! } });
    const maxOther = await testPrisma.order.aggregate({ _max: { amountCents: true }, where: { sequenceNumber: { not: exp.culpritSeq! } } });
    expect(culprit!.amountCents).toBeGreaterThan(maxOther._max.amountCents! * 10);

    const zero = await seed("amount-zero-1");
    const zeros = await testPrisma.order.findMany({ where: { amountCents: 0 } });
    expect(zeros.map((o) => o.sequenceNumber)).toEqual([zero.exp.culpritSeq]);
  });

  it("decoy scenarios: healthy settled orders share the decoy field", async () => {
    const eur = await seed("decoy-eur-but-amount");
    expect(await testPrisma.order.count({ where: { currency: "EUR", status: "SYNCED" } })).toBeGreaterThanOrEqual(15);
    expect((await testPrisma.order.findUnique({ where: { sequenceNumber: eur.exp.culpritSeq! } }))!.currency).toBe("EUR");

    await seed("decoy-email-but-currency");
    expect(await testPrisma.order.count({ where: { customerEmail: { endsWith: "@localhost" }, status: "SYNCED" } })).toBeGreaterThanOrEqual(10);
    expect(await testPrisma.order.count({ where: { currency: "JPY" } })).toBe(1);
  });

  it("unknowable scenarios: nothing about the stuck order's fields stands out", async () => {
    const { exp } = await seed("unknowable-1");
    const culprit = (await testPrisma.order.findUnique({ where: { sequenceNumber: exp.culpritSeq! } }))!;
    expect(culprit.currency).toBe("USD");
    expect(culprit.amountCents).toBeGreaterThanOrEqual(1999);
    expect(culprit.amountCents).toBeLessThanOrEqual(89999);
    expect(culprit.externalId).toMatch(/^ext_[A-Za-z0-9]{12}$/);
    expect(culprit.customerEmail).toMatch(/^[^@\s]+@[^@\s]+\.[a-z]+$/);
  });

  it("is deterministic: the same seed builds the same culprit", async () => {
    const a = await seed("email-no-domain");
    const first = await testPrisma.order.findMany({ orderBy: { sequenceNumber: "asc" }, select: { externalId: true, amountCents: true } });
    const b = await seed("email-no-domain");
    const second = await testPrisma.order.findMany({ orderBy: { sequenceNumber: "asc" }, select: { externalId: true, amountCents: true } });
    expect(b.exp.culpritSeq).toBe(a.exp.culpritSeq);
    expect(second).toEqual(first);
  });

  it("hard combination: EUR and large amounts are each normal, never together", async () => {
    const { exp } = await seed("hard-combination");
    const culprit = (await testPrisma.order.findUnique({ where: { sequenceNumber: exp.culpritSeq! } }))!;
    expect(await testPrisma.order.count({ where: { currency: "EUR", status: "SYNCED" } })).toBeGreaterThan(20);
    expect(await testPrisma.order.count({ where: { amountCents: { gt: culprit.amountCents }, status: "SYNCED" } })).toBeGreaterThan(5);
    expect(await testPrisma.order.count({ where: { currency: "EUR", amountCents: { gt: 30000 }, status: "SYNCED" } })).toBe(0);
  });

  it("hard duplicate: a synced twin with the same email and amount was placed 3 minutes earlier", async () => {
    const { exp } = await seed("hard-duplicate-1");
    const culprit = (await testPrisma.order.findUnique({ where: { sequenceNumber: exp.culpritSeq! } }))!;
    const twins = await testPrisma.order.findMany({ where: { customerEmail: culprit.customerEmail, amountCents: culprit.amountCents, status: "SYNCED" } });
    expect(twins).toHaveLength(1);
    expect(culprit.placedAt.getTime() - twins[0].placedAt.getTime()).toBeCloseTo(3 * 60_000, -4);
  });

  it("hard sequence gap: the missing sequence number has no order", async () => {
    const { exp } = await seed("hard-sequence-gap");
    expect(await testPrisma.order.findUnique({ where: { sequenceNumber: exp.culpritSeq! } })).toBeNull();
    expect(await testPrisma.order.findUnique({ where: { sequenceNumber: exp.culpritSeq! + 1 } })).not.toBeNull();
  });

  it.each(["hard-metadata-3ds", "hard-combination", "hard-duplicate-1", "hard-sequence-gap"])(
    "%s defeats the field-by-field baseline, which says it can't tell",
    async (id) => {
      const { sc } = await seed(id);
      const anomalies = [...(await detectStuckOrders(config.stuckOrderThresholdMinutes)), ...(await detectBlockedBacklog())];
      const incident = anomalies.find((a) => a.type === sc.investigate)!;
      const report = await baselineInvestigate(testPrisma, incident);
      expect(report.confidence).toBe("low");
    }
  );
});
