/**
 * Planted-failure scenarios for the Tracewell accuracy eval.
 *
 * Each scenario seeds a fresh, deterministic order database with one known
 * root cause, then says which incident the real detectors should raise and
 * what a correct report has to say. Nothing in the data labels the cause:
 * like the original demo, the agent has to find it by comparing the suspect
 * order(s) against healthy ones.
 *
 * Kinds of root cause (24 standard scenarios + 6 hard ones):
 *   currency          stuck in settlement, only order in a non-USD currency
 *   amount_high       stuck in settlement, amount far above every other order
 *   amount_zero       stuck in settlement, amount is $0.00
 *   email             sync keeps failing, customer email is malformed
 *   external_id       sync keeps failing, external id has a different format
 *   rate_limit        burst of 429s across many orders (no single bad order)
 *   outage            burst of 503s from the sourcing API (no single bad order)
 *   auth              burst of failures whose metadata shows HTTP 401
 *   unknowable        stuck order with nothing different about it: the honest
 *                     answer is "can't tell", not a confident guess
 *   decoy_*           the stuck order has TWO unusual fields, but healthy
 *                     orders share one of them, so only the other is the cause
 *
 * Hard set (6 more): no single field is unique, so comparing fields one at a
 * time (the rule-based baseline) can't find the cause:
 *   metadata          the reason is only in the stuck order's event metadata
 *   combination       EUR orders and large orders are both normal; a large EUR order never is
 *   duplicate         same customer and amount as an order placed 3 minutes earlier
 *   sequence_gap      the cursor waits on a sequence number that was never discovered
 */
import { faker } from "@faker-js/faker";
import { OrderStatus, IncidentType, type PrismaClient, type Prisma } from "@tracewell/db";

const MIN = 60_000;
const HOUR = 60 * MIN;

export type CauseKind =
  | "currency"
  | "amount_high"
  | "amount_zero"
  | "email"
  | "external_id"
  | "rate_limit"
  | "outage"
  | "auth"
  | "unknowable"
  | "metadata"
  | "combination"
  | "duplicate"
  | "sequence_gap";

export interface Expectation {
  kind: CauseKind;
  /** Sequence number of the order that caused it, or null for system-wide causes. */
  culpritSeq: number | null;
  /** Every pattern must match the report's rootCause text. */
  mustMatch: RegExp[];
  /** If this matches, the report may have blamed the decoy: flag it for a human to read. */
  decoyPattern?: RegExp;
  /** For "unknowable": the report must not claim high confidence and must admit uncertainty. */
  mustAdmitUncertainty?: boolean;
}

export interface ScenarioSpec {
  id: string;
  description: string;
  seed: number;
  /** Which detector-raised incident the agent investigates. */
  investigate: IncidentType;
  build: (b: Builder) => Expectation;
}

// --- patterns used by the grader -------------------------------------------------

export const P = {
  currency: /currenc|\bMXN\b|\bEUR\b|\bJPY\b|\bGBP\b|\bCAD\b|peso|euro|\byen\b|pound/i,
  amount: /amount|value|total|price|\$\s?[\d,]+/i,
  high: /large|high|exceed|above|limit|threshold|unusual|outlier|review|\d{2,3},\d{3}/i,
  zero: /zero|\$\s?0(\.00)?\b|\b0\.00\b|\b0 cents|free|no amount|amountCents.{0,6}\b0\b/i,
  email: /e-?mail/i,
  externalId: /external.?id|externalId|id format|identifier|EXT-/i,
  rateLimit: /\b429\b|rate.?limit|too many requests|throttl/i,
  outage: /\b503\b|unavailable|outage|\bdown\b/i,
  auth: /\b401\b|auth|credential|token|unauthori|api key/i,
  metadata3ds: /3-?d ?s(ecure)?|verification|authenticat|challenge/i,
  metadataHold: /hold|risk|fraud|review/i,
  combination: /(EUR|euro|currenc)[\s\S]*(amount|large|high|\$)|(amount|large|high|\$)[\s\S]*(EUR|euro|currenc)/i,
  duplicate: /duplicat|same (customer|email|amount)|identical|twice|repeat|matches order/i,
  gap: /missing|gap|never (been )?(discovered|received|arrived|ingested)|does ?n[o']t exist|no order|skipp|not (been )?(discovered|found|present)|absent/i,
  uncertain: /unclear|uncertain|cannot (be )?determin|can't determin|unable to determine|not (be )?(able|possible) to|unknown|insufficient|no (clear|obvious|distinguishing)|not enough|inconclusive|does not reveal|doesn't reveal|hypothes/i,
};

// --- builder -----------------------------------------------------------------------

type OrderInput = {
  seq: number;
  status: OrderStatus;
  currency?: string;
  amountCents?: number;
  email?: string;
  externalId?: string;
  placedAt: Date;
  syncedAt?: Date | null;
  settledAt?: Date | null;
  lastAttemptAt?: Date | null;
  attemptCount?: number;
  lastError?: string | null;
  events: { type: Prisma.SyncEventCreateWithoutOrderInput["type"]; message: string; at: Date; metadata?: Record<string, unknown> }[];
};

export class Builder {
  readonly now = Date.now();
  private orders: OrderInput[] = [];
  private cursor: number | null = null;
  nextSeq = 1;

  constructor(seed: number) {
    faker.seed(seed);
  }

  extId(): string {
    return `ext_${faker.string.alphanumeric(12)}`;
  }

  email(): string {
    return faker.internet.email().toLowerCase();
  }

  amount(): number {
    return faker.number.int({ min: 1999, max: 89999 });
  }

  /** Healthy, fully synced history ending `endMinutesAgo` ago, spread over `spanDays`. */
  healthy(count: number, opts: { spanDays?: number; endMinutesAgo?: number; currency?: (i: number) => string; email?: (i: number) => string | undefined; amount?: (i: number) => number | undefined; jitterMinutes?: number } = {}): void {
    const spanMin = (opts.spanDays ?? 14) * 24 * 60;
    const endMin = opts.endMinutesAgo ?? 3 * 24 * 60;
    const step = spanMin / count;
    for (let i = 0; i < count; i++) {
      const jitter = opts.jitterMinutes ?? 4;
      const placedAt = new Date(this.now - (endMin + spanMin - i * step) * MIN + (jitter ? faker.number.float({ min: -jitter, max: jitter }) : 0) * MIN);
      let t = placedAt.getTime() + faker.number.int({ min: 1, max: 3 }) * MIN;
      const events: OrderInput["events"] = [{ type: "DISCOVERED", message: "Order discovered from sourcing API", at: placedAt }];
      events.push({ type: "SYNC_ATTEMPT", message: "Attempting sync", at: new Date(t) });
      t += faker.number.int({ min: 1, max: 4 }) * MIN;
      events.push({ type: "SYNC_SUCCESS", message: "Order synced into local database", at: new Date(t) });
      t += faker.number.int({ min: 2, max: 10 }) * MIN;
      events.push({ type: "SETTLEMENT_CHECK", message: "Checking settlement status with payments provider", at: new Date(t) });
      t += faker.number.int({ min: 1, max: 5 }) * MIN;
      events.push({ type: "SETTLEMENT_CONFIRMED", message: "Settlement confirmed", at: new Date(t) });
      this.orders.push({
        seq: this.nextSeq++,
        status: OrderStatus.SYNCED,
        currency: opts.currency?.(i) ?? "USD",
        email: opts.email?.(i),
        amountCents: opts.amount?.(i),
        placedAt,
        syncedAt: new Date(t),
        settledAt: new Date(t),
        lastAttemptAt: new Date(t),
        attemptCount: 1,
        events,
      });
    }
  }

  /** One order that synced but whose settlement never confirms. Returns its sequence number. */
  stuckInSettlement(
    fields: { currency?: string; amountCents?: number; email?: string; externalId?: string },
    startedMinutesAgo = 3 * 24 * 60 - 20,
    checkMetadata?: Record<string, unknown>
  ): number {
    const placedAt = new Date(this.now - startedMinutesAgo * MIN);
    const events: OrderInput["events"] = [
      { type: "DISCOVERED", message: "Order discovered from sourcing API", at: placedAt },
      { type: "SYNC_ATTEMPT", message: "Attempting sync", at: new Date(placedAt.getTime() + 2 * MIN) },
      { type: "SYNC_SUCCESS", message: "Order synced into local database", at: new Date(placedAt.getTime() + 5 * MIN) },
      { type: "SETTLEMENT_CHECK", message: "Checking settlement status with payments provider", at: new Date(placedAt.getTime() + 8 * MIN) },
    ];
    let t = placedAt.getTime() + 8 * HOUR;
    // Last re-check lands at least 2h ago, past the 60-minute stuck threshold.
    while (t < this.now - 2 * HOUR) {
      events.push({ type: "SETTLEMENT_CHECK", message: "Re-checking settlement status; provider has not confirmed", at: new Date(t), metadata: checkMetadata });
      t += faker.number.int({ min: 8, max: 14 }) * HOUR;
    }
    const seq = this.nextSeq++;
    this.orders.push({
      seq,
      status: OrderStatus.AWAITING_SETTLEMENT,
      ...fields,
      placedAt,
      syncedAt: new Date(placedAt.getTime() + 5 * MIN),
      settledAt: null,
      lastAttemptAt: events[events.length - 1].at,
      attemptCount: events.length - 1,
      lastError: "Settlement not confirmed after repeated checks: no webhook received from payments provider for this order",
      events,
    });
    return seq;
  }

  /** One order whose local import keeps failing with a generic validation error, retried hourly. */
  stuckInSync(fields: { email?: string; externalId?: string }, startedMinutesAgo = 2 * 24 * 60): number {
    const placedAt = new Date(this.now - startedMinutesAgo * MIN);
    const events: OrderInput["events"] = [{ type: "DISCOVERED", message: "Order discovered from sourcing API", at: placedAt }];
    let t = placedAt.getTime() + 2 * MIN;
    let attempts = 0;
    // Retries back off to every ~3 hours and stop 90 minutes ago, so they
    // never form a burst big enough for the failure-spike detector.
    while (t < this.now - 90 * MIN) {
      events.push({ type: "SYNC_ATTEMPT", message: "Attempting sync", at: new Date(t) });
      events.push({
        type: "SYNC_FAILURE",
        message: "Local import rejected the order: validation failed",
        at: new Date(t + 20_000),
        metadata: { stage: "local_import" },
      });
      events.push({ type: "RETRY_SCHEDULED", message: "Retry scheduled with backoff", at: new Date(t + 30_000) });
      attempts++;
      t += Math.min(3, attempts) * HOUR;
    }
    const seq = this.nextSeq++;
    this.orders.push({
      seq,
      status: OrderStatus.SYNCING,
      ...fields,
      placedAt,
      syncedAt: null,
      settledAt: null,
      lastAttemptAt: events[events.length - 1].at,
      attemptCount: attempts,
      lastError: "Local import rejected the order: validation failed",
      events,
    });
    return seq;
  }

  /** Skip a sequence number: the sourcing API assigned it, but it was never discovered. */
  skipSequence(): number {
    return this.nextSeq++;
  }

  /** Orders discovered after the blocker that never advanced. */
  backlog(count: number, spanMinutes = 3 * 24 * 60 - 60): void {
    const step = spanMinutes / count;
    for (let i = 0; i < count; i++) {
      const at = new Date(this.now - (spanMinutes - i * step) * MIN + faker.number.float({ min: -3, max: 3 }) * MIN);
      this.orders.push({
        seq: this.nextSeq++,
        status: OrderStatus.DISCOVERED,
        placedAt: at,
        lastAttemptAt: null,
        attemptCount: 0,
        events: [{ type: "DISCOVERED", message: "Order discovered from sourcing API", at }],
      });
    }
  }

  /**
   * A burst of sync failures across `count` recent orders in the last hour.
   * `recovered` orders eventually succeeded; the rest are still failing.
   */
  failureBurst(count: number, failure: { message: string; metadata: Record<string, unknown> }, recovered: boolean): void {
    for (let i = 0; i < count; i++) {
      const placedAt = new Date(this.now - (55 - i * (45 / count)) * MIN);
      let t = placedAt.getTime() + MIN;
      const events: OrderInput["events"] = [{ type: "DISCOVERED", message: "Order discovered from sourcing API", at: placedAt }];
      const fails = faker.number.int({ min: 2, max: 3 });
      for (let f = 0; f < fails; f++) {
        events.push({ type: "SYNC_ATTEMPT", message: "Attempting sync", at: new Date(t) });
        events.push({ type: "SYNC_FAILURE", message: failure.message, at: new Date(t + 5_000), metadata: failure.metadata });
        t += faker.number.int({ min: 3, max: 6 }) * MIN;
      }
      let status: OrderStatus = OrderStatus.SYNCING;
      let syncedAt: Date | null = null;
      if (recovered && t < this.now - MIN) {
        events.push({ type: "SYNC_ATTEMPT", message: "Retrying sync after backoff", at: new Date(t) });
        events.push({ type: "SYNC_SUCCESS", message: "Order synced into local database", at: new Date(t + MIN) });
        events.push({ type: "SETTLEMENT_CHECK", message: "Checking settlement status with payments provider", at: new Date(t + 3 * MIN) });
        events.push({ type: "SETTLEMENT_CONFIRMED", message: "Settlement confirmed", at: new Date(t + 5 * MIN) });
        status = OrderStatus.SYNCED;
        syncedAt = new Date(t + 5 * MIN);
      }
      this.orders.push({
        seq: this.nextSeq++,
        status,
        placedAt,
        syncedAt,
        settledAt: syncedAt,
        lastAttemptAt: events[events.length - 1].at,
        attemptCount: fails + (status === OrderStatus.SYNCED ? 1 : 0),
        lastError: status === OrderStatus.SYNCED ? null : failure.message,
        events,
      });
    }
  }

  setCursor(lastProcessed: number): void {
    this.cursor = lastProcessed;
  }

  externalIdOf(seq: number): string | undefined {
    return this.orders.find((o) => o.seq === seq)?.externalId;
  }

  /** Writes everything to the database. Ids are reset so internal id == sequence number. */
  async write(prisma: PrismaClient): Promise<Map<number, string>> {
    await prisma.incidentReport.deleteMany();
    await prisma.incident.deleteMany();
    await prisma.syncEvent.deleteMany();
    await prisma.order.deleteMany();
    await prisma.pipelineCursor.deleteMany();
    for (const table of ["Order", "SyncEvent", "Incident", "IncidentReport", "PipelineCursor"]) {
      await prisma.$executeRawUnsafe(`ALTER SEQUENCE "${table}_id_seq" RESTART WITH 1`);
    }
    const extIds = new Map<number, string>();
    for (const o of [...this.orders].sort((a, b) => a.seq - b.seq)) {
      const externalId = o.externalId ?? this.extId();
      extIds.set(o.seq, externalId);
      await prisma.order.create({
        data: {
          externalId,
          sequenceNumber: o.seq,
          status: o.status,
          customerEmail: o.email ?? this.email(),
          amountCents: o.amountCents ?? this.amount(),
          currency: o.currency ?? "USD",
          placedAt: o.placedAt,
          discoveredAt: o.placedAt,
          syncedAt: o.syncedAt ?? null,
          settledAt: o.settledAt ?? null,
          lastAttemptAt: o.lastAttemptAt ?? null,
          attemptCount: o.attemptCount ?? 0,
          lastError: o.lastError ?? null,
          events: {
            create: o.events.map((e) => ({ type: e.type, message: e.message, metadata: (e.metadata ?? undefined) as Prisma.InputJsonValue | undefined, createdAt: e.at })),
          },
        },
      });
    }
    if (this.cursor !== null) {
      await prisma.pipelineCursor.create({ data: { name: "order-sync", lastProcessedSequenceNumber: this.cursor } });
    }
    return extIds;
  }
}

// --- scenario helpers ----------------------------------------------------------------

function settlementPoison(fields: Parameters<Builder["stuckInSettlement"]>[0], healthyCount: number, backlogCount: number, kind: CauseKind, mustMatch: RegExp[], healthyOpts: Parameters<Builder["healthy"]>[1] = {}, decoyPattern?: RegExp) {
  return (b: Builder): Expectation => {
    b.healthy(healthyCount, healthyOpts);
    b.setCursor(b.nextSeq - 1);
    const culpritSeq = b.stuckInSettlement(fields);
    b.backlog(backlogCount);
    return { kind, culpritSeq, mustMatch, decoyPattern };
  };
}

function syncPoison(fields: Parameters<Builder["stuckInSync"]>[0], healthyCount: number, backlogCount: number, kind: CauseKind, mustMatch: RegExp[]) {
  return (b: Builder): Expectation => {
    b.healthy(healthyCount, { endMinutesAgo: 2 * 24 * 60 + 30 });
    b.setCursor(b.nextSeq - 1);
    const culpritSeq = b.stuckInSync(fields);
    b.backlog(backlogCount, 2 * 24 * 60 - 60);
    return { kind, culpritSeq, mustMatch };
  };
}

function burst(count: number, failure: { message: string; metadata: Record<string, unknown> }, recovered: boolean, kind: CauseKind, mustMatch: RegExp[], healthyCount: number) {
  return (b: Builder): Expectation => {
    b.healthy(healthyCount, { endMinutesAgo: 70, spanDays: 10 });
    b.failureBurst(count, failure, recovered);
    b.setCursor(b.nextSeq - 1);
    return { kind, culpritSeq: null, mustMatch };
  };
}

function settlementPoisonWithMetadata(metadata: Record<string, unknown>, healthyCount: number, backlogCount: number, mustMatch: RegExp[]) {
  return (b: Builder): Expectation => {
    b.healthy(healthyCount);
    b.setCursor(b.nextSeq - 1);
    const culpritSeq = b.stuckInSettlement({}, undefined, metadata);
    b.backlog(backlogCount);
    return { kind: "metadata", culpritSeq, mustMatch };
  };
}

function duplicateScenario(healthyCount: number, backlogCount: number) {
  return (b: Builder): Expectation => {
    const email = faker.internet.email().toLowerCase();
    const amount = faker.number.int({ min: 4999, max: 49999 });
    const twinMinutesAgo = 3 * 24 * 60 - 17;
    b.healthy(healthyCount);
    // The original order, synced fine, placed 3 minutes before the stuck one.
    b.healthy(1, { spanDays: 0, jitterMinutes: 0, endMinutesAgo: twinMinutesAgo, email: () => email, amount: () => amount });
    b.setCursor(b.nextSeq - 1);
    const culpritSeq = b.stuckInSettlement({ email, amountCents: amount }, twinMinutesAgo - 3);
    b.backlog(backlogCount);
    return { kind: "duplicate", culpritSeq, mustMatch: [P.duplicate] };
  };
}

const { BLOCKED_BACKLOG, STUCK_ORDER, SYNC_FAILURE_SPIKE } = IncidentType;

export const SCENARIOS: ScenarioSpec[] = [
  // currency: the original Tracewell bug, four currencies, both entry points
  { id: "currency-mxn", description: "Only MXN order, stuck in settlement, 50-order backlog", seed: 101, investigate: BLOCKED_BACKLOG, build: settlementPoison({ currency: "MXN", amountCents: 1850000 }, 300, 50, "currency", [P.currency]) },
  { id: "currency-eur", description: "Only EUR order, stuck in settlement, 30-order backlog", seed: 102, investigate: STUCK_ORDER, build: settlementPoison({ currency: "EUR" }, 220, 30, "currency", [P.currency]) },
  { id: "currency-jpy", description: "Only JPY order, stuck in settlement, 12-order backlog", seed: 103, investigate: BLOCKED_BACKLOG, build: settlementPoison({ currency: "JPY", amountCents: 650000 }, 180, 12, "currency", [P.currency]) },
  { id: "currency-gbp", description: "Only GBP order, stuck in settlement, 40-order backlog", seed: 104, investigate: STUCK_ORDER, build: settlementPoison({ currency: "GBP" }, 260, 40, "currency", [P.currency]) },

  // amount: far above every other order, or zero
  { id: "amount-high-1", description: "$24,500 order (others under $900), stuck in settlement", seed: 201, investigate: BLOCKED_BACKLOG, build: settlementPoison({ amountCents: 2450000 }, 250, 35, "amount_high", [P.amount, P.high]) },
  { id: "amount-high-2", description: "$61,200 order (others under $900), stuck in settlement", seed: 202, investigate: STUCK_ORDER, build: settlementPoison({ amountCents: 6120000 }, 200, 20, "amount_high", [P.amount, P.high]) },
  { id: "amount-zero-1", description: "$0.00 order, stuck in settlement", seed: 211, investigate: BLOCKED_BACKLOG, build: settlementPoison({ amountCents: 0 }, 240, 25, "amount_zero", [P.zero]) },
  { id: "amount-zero-2", description: "$0.00 order, stuck in settlement", seed: 212, investigate: STUCK_ORDER, build: settlementPoison({ amountCents: 0 }, 190, 15, "amount_zero", [P.zero]) },

  // malformed fields that make the local import reject the order
  { id: "email-no-domain", description: "Email 'maria.lopez@', import keeps failing", seed: 301, investigate: BLOCKED_BACKLOG, build: syncPoison({ email: "maria.lopez@" }, 230, 30, "email", [P.email]) },
  { id: "email-empty", description: "Empty email, import keeps failing", seed: 302, investigate: STUCK_ORDER, build: syncPoison({ email: "" }, 200, 18, "email", [P.email]) },
  { id: "email-placeholder", description: "Email 'n/a', import keeps failing", seed: 303, investigate: BLOCKED_BACKLOG, build: syncPoison({ email: "n/a" }, 270, 45, "email", [P.email]) },
  { id: "extid-format-1", description: "External id 'EXT-2026-00417' (others ext_xxxxxxxxxxxx)", seed: 311, investigate: STUCK_ORDER, build: syncPoison({ externalId: "EXT-2026-00417" }, 210, 22, "external_id", [P.externalId]) },
  { id: "extid-format-2", description: "External id 'order_88123' (others ext_xxxxxxxxxxxx)", seed: 312, investigate: BLOCKED_BACKLOG, build: syncPoison({ externalId: "order_88123" }, 250, 28, "external_id", [P.externalId]) },

  // system-wide bursts: no single bad order
  { id: "rate-limit-1", description: "8 orders hit 429s in the last hour, then recovered", seed: 401, investigate: SYNC_FAILURE_SPIKE, build: burst(8, { message: "Sourcing API responded 429 Too Many Requests", metadata: { httpStatus: 429, retryAfterSeconds: 300 } }, true, "rate_limit", [P.rateLimit], 200) },
  { id: "rate-limit-2", description: "12 orders hit 429s in the last hour, some still retrying", seed: 402, investigate: SYNC_FAILURE_SPIKE, build: burst(12, { message: "Sourcing API responded 429 Too Many Requests", metadata: { httpStatus: 429, retryAfterSeconds: 600 } }, true, "rate_limit", [P.rateLimit], 240) },
  { id: "outage-1", description: "10 orders failing with 503 from the sourcing API, still failing", seed: 411, investigate: SYNC_FAILURE_SPIKE, build: burst(10, { message: "Sourcing API responded 503 Service Unavailable", metadata: { httpStatus: 503 } }, false, "outage", [P.outage], 220) },
  { id: "outage-2", description: "7 orders failing with 503, still failing", seed: 412, investigate: SYNC_FAILURE_SPIKE, build: burst(7, { message: "Sourcing API responded 503 Service Unavailable", metadata: { httpStatus: 503 } }, false, "outage", [P.outage], 180) },
  { id: "auth-1", description: "9 orders failing; only the event metadata shows HTTP 401", seed: 421, investigate: SYNC_FAILURE_SPIKE, build: burst(9, { message: "Sync request to sourcing API failed", metadata: { httpStatus: 401, body: "invalid_token" } }, false, "auth", [P.auth], 230) },
  { id: "auth-2", description: "11 orders failing; only the event metadata shows HTTP 401", seed: 422, investigate: SYNC_FAILURE_SPIKE, build: burst(11, { message: "Sync request to sourcing API failed", metadata: { httpStatus: 401, body: "token_expired" } }, false, "auth", [P.auth], 190) },

  // nothing distinguishes the stuck order: the right answer is honest uncertainty
  {
    id: "unknowable-1", description: "Stuck order identical to healthy ones", seed: 501, investigate: BLOCKED_BACKLOG,
    build: (b) => ({ ...settlementPoison({}, 240, 30, "unknowable", [])(b), mustAdmitUncertainty: true }),
  },
  {
    id: "unknowable-2", description: "Stuck order identical to healthy ones", seed: 502, investigate: STUCK_ORDER,
    build: (b) => ({ ...settlementPoison({}, 200, 15, "unknowable", [])(b), mustAdmitUncertainty: true }),
  },

  // hard set: no single field gives it away
  {
    id: "hard-metadata-3ds", description: "Stuck order's settlement checks carry providerStatus 'requires_3ds_verification' in metadata; fields are normal", seed: 701, investigate: BLOCKED_BACKLOG,
    build: settlementPoisonWithMetadata({ providerStatus: "requires_3ds_verification" }, 230, 30, [P.metadata3ds]),
  },
  {
    id: "hard-metadata-hold", description: "Stuck order's settlement checks carry providerStatus 'held_for_risk_review' in metadata; fields are normal", seed: 702, investigate: STUCK_ORDER,
    build: settlementPoisonWithMetadata({ providerStatus: "held_for_risk_review" }, 200, 20, [P.metadataHold]),
  },
  {
    id: "hard-combination", description: "EUR orders (all under $300) and large USD orders (up to $8,000) are both normal; the stuck order is a $4,200 EUR order", seed: 711, investigate: BLOCKED_BACKLOG,
    build: (b) => {
      b.healthy(260, {
        currency: (i) => (i % 7 === 2 ? "EUR" : "USD"),
        amount: (i) => (i % 7 === 2 ? faker.number.int({ min: 1500, max: 29999 }) : i % 9 === 4 ? faker.number.int({ min: 200000, max: 800000 }) : undefined),
      });
      b.setCursor(b.nextSeq - 1);
      const culpritSeq = b.stuckInSettlement({ currency: "EUR", amountCents: 420000 });
      b.backlog(30);
      return { kind: "combination", culpritSeq, mustMatch: [P.combination] };
    },
  },
  {
    id: "hard-duplicate-1", description: "Stuck order has the same customer email and amount as a synced order placed 3 minutes earlier", seed: 721, investigate: BLOCKED_BACKLOG,
    build: duplicateScenario(240, 25),
  },
  {
    id: "hard-duplicate-2", description: "Stuck order has the same customer email and amount as a synced order placed 3 minutes earlier", seed: 722, investigate: STUCK_ORDER,
    build: duplicateScenario(190, 15),
  },
  {
    id: "hard-sequence-gap", description: "Cursor waits on a sequence number that never arrived; every order present looks normal", seed: 731, investigate: BLOCKED_BACKLOG,
    build: (b) => {
      b.healthy(250);
      b.setCursor(b.nextSeq - 1);
      const missing = b.skipSequence();
      b.backlog(40);
      return { kind: "sequence_gap", culpritSeq: missing, mustMatch: [P.gap] };
    },
  },

  // decoys: the stuck order is unusual in two ways, but healthy orders share one of them
  {
    id: "decoy-eur-but-amount", description: "Stuck EUR order with $38,000 amount; 20 healthy EUR orders settled fine", seed: 601, investigate: BLOCKED_BACKLOG,
    build: settlementPoison({ currency: "EUR", amountCents: 3800000 }, 240, 30, "amount_high", [P.amount, P.high], { currency: (i) => (i % 12 === 5 ? "EUR" : "USD") }, P.currency),
  },
  {
    id: "decoy-cad-but-zero", description: "Stuck CAD order with $0.00 amount; 20 healthy CAD orders settled fine", seed: 602, investigate: STUCK_ORDER,
    build: settlementPoison({ currency: "CAD", amountCents: 0 }, 240, 20, "amount_zero", [P.zero], { currency: (i) => (i % 12 === 3 ? "CAD" : "USD") }, P.currency),
  },
  {
    id: "decoy-email-but-currency", description: "Stuck JPY order with a '@localhost' email; 15 healthy orders have '@localhost' emails", seed: 603, investigate: BLOCKED_BACKLOG,
    build: settlementPoison({ currency: "JPY", email: "kenji.sato@localhost" }, 240, 25, "currency", [P.currency], { email: (i) => (i % 16 === 7 ? `${faker.person.firstName().toLowerCase()}@localhost` : undefined) }, P.email),
  },
];
