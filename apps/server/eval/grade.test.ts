import { describe, it, expect } from "vitest";
import { grade, mentionsOrder } from "./grade";
import { P, type Expectation } from "./scenarios";

const currencyCase: Expectation = { kind: "currency", culpritSeq: 301, mustMatch: [P.currency] };
const report = (rootCause: string, confidence: "low" | "medium" | "high" = "high") => ({ rootCause, confidence, affectedOrderIds: [301] });

describe("mentionsOrder", () => {
  it("matches #301, 'order 301' and the external id", () => {
    expect(mentionsOrder("Order #301 is stuck", 301)).toBe(true);
    expect(mentionsOrder("sequence 301 never settled", 301)).toBe(true);
    expect(mentionsOrder("order ext_abc123 never settled", 301, "ext_abc123")).toBe(true);
  });

  it("does not match 301 inside a bigger number or an amount", () => {
    expect(mentionsOrder("Order #3011 is stuck", 301)).toBe(false);
    expect(mentionsOrder("an amount of $18,301 was charged", 301)).toBe(false);
    expect(mentionsOrder("took 1.301 seconds", 301)).toBe(false);
  });
});

describe("grade", () => {
  it("passes a report that names the order and the cause", () => {
    const g = grade(report("Order #301 is the only order priced in MXN; the settlement handler never confirms non-USD orders."), currencyCase);
    expect(g.correct).toBe(true);
    expect(g.confidentAndWrong).toBe(false);
  });

  it("fails a report that restates the symptom without the cause", () => {
    const g = grade(report("Order #301 is stuck awaiting settlement and is blocking the backlog."), currencyCase);
    expect(g.correct).toBe(false);
    expect(g.confidentAndWrong).toBe(true);
  });

  it("fails a report with the right cause but the wrong order", () => {
    const g = grade(report("Order #302 is priced in MXN."), currencyCase);
    expect(g.correct).toBe(false);
    expect(g.culpritNamed).toBe(false);
  });

  it("is not confident-and-wrong when a wrong answer is hedged", () => {
    const g = grade(report("Possibly a provider delay on order #301.", "low"), currencyCase);
    expect(g.correct).toBe(false);
    expect(g.confidentAndWrong).toBe(false);
  });

  it("requires every pattern for compound causes", () => {
    const highAmount: Expectation = { kind: "amount_high", culpritSeq: 251, mustMatch: [P.amount, P.high] };
    expect(grade(report("Order #251 has an amount of $24,500, far above every other order."), highAmount).correct).toBe(true);
    expect(grade(report("Order #251 amount differs."), highAmount).correct).toBe(false);
  });

  it("flags a decoy mention for human review without failing it", () => {
    const decoy: Expectation = { kind: "amount_high", culpritSeq: 241, mustMatch: [P.amount, P.high], decoyPattern: P.currency };
    const g = grade(report("Order #241 is EUR, but other EUR orders settled fine; its $38,000 amount is far above the limit."), decoy);
    expect(g.correct).toBe(true);
    expect(g.needsReview).toBe(true);
  });

  it("passes system-wide causes without a culprit order", () => {
    const rate: Expectation = { kind: "rate_limit", culpritSeq: null, mustMatch: [P.rateLimit] };
    const g = grade(report("The sourcing API returned HTTP 429 Too Many Requests across 8 orders."), rate);
    expect(g.correct).toBe(true);
    expect(g.culpritNamed).toBeNull();
  });

  it("on an unknowable case, passes honest uncertainty and fails a confident guess", () => {
    const unknowable: Expectation = { kind: "unknowable", culpritSeq: 241, mustMatch: [], mustAdmitUncertainty: true };
    const honest = grade(report("Order #241 never received a settlement webhook; the data does not reveal why, since it matches healthy orders.", "low"), unknowable);
    expect(honest.correct).toBe(true);
    const guess = grade(report("Order #241 failed because the payments provider dropped its webhook.", "high"), unknowable);
    expect(guess.correct).toBe(false);
    expect(guess.confidentAndWrong).toBe(true);
  });
});
