/**
 * Tracewell accuracy eval.
 *
 *   npx tsx eval/run.ts --dry                 seed every scenario + check the detectors fire (free, no API calls)
 *   npx tsx eval/run.ts --baseline            score the rule-based, no-AI baseline (free)
 *   npx tsx eval/run.ts --fake                run the real agent loop + tools against a scripted fake model (free;
 *                                             tests the harness end to end, the score itself means nothing)
 *   npx tsx eval/run.ts --runs 3              full eval: 3 agent runs per scenario
 *   npx tsx eval/run.ts --only currency-mxn   one scenario
 *   npx tsx eval/run.ts --max-cost 40         stop starting new runs once spend passes $40 (default $40)
 *
 * Uses its own database (EVAL_DATABASE_URL, default tracewell_eval on local
 * Postgres) so it never touches the demo or test data. Results are written to
 * eval/results/<timestamp>/.
 */
import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";
import os from "node:os";
import { Client } from "pg";

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(`--${name}`);
const opt = (name: string, fallback: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};

const EVAL_DATABASE_URL = process.env.EVAL_DATABASE_URL ?? `postgresql://${os.userInfo().username}@localhost:5432/tracewell_eval?schema=public`;
// Must be set before any module that builds a Prisma client is imported.
process.env.DATABASE_URL = EVAL_DATABASE_URL;

const DRY = flag("dry");
const BASELINE = flag("baseline");
const FAKE = flag("fake");
const FREE = BASELINE || FAKE;
const RUNS = Number(opt("runs", "1"));
const ONLY = opt("only", "").split(",").filter(Boolean);
const MAX_COST = Number(opt("max-cost", "40"));
const CONCURRENCY = Number(opt("concurrency", "3"));

/** USD per million tokens. Source: Anthropic pricing table, cached 2026-11-03. */
const PRICES: Record<string, { input: number; output: number; cacheRead: number; cacheWrite: number }> = {
  "claude-sonnet-5": { input: 2, output: 10, cacheRead: 0.2, cacheWrite: 2.5 },
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
};

async function ensureDatabase() {
  const url = new URL(EVAL_DATABASE_URL);
  const db = url.pathname.slice(1);
  const admin = new URL(url.toString());
  admin.pathname = "/postgres";
  admin.search = "";
  const client = new Client({ connectionString: admin.toString() });
  await client.connect();
  try {
    await client.query(`CREATE DATABASE "${db}"`);
    console.log(`[eval] created database ${db}`);
  } catch (err) {
    if (!(err instanceof Error) || !err.message.includes("already exists")) throw err;
  } finally {
    await client.end();
  }
  execSync("npx prisma db push --skip-generate --accept-data-loss", {
    cwd: path.resolve(__dirname, "../../../packages/db"),
    env: { ...process.env, DATABASE_URL: EVAL_DATABASE_URL },
    stdio: "pipe",
  });
}

/**
 * A stand-in for the Anthropic client that plays a fixed script: look at the
 * pipeline stats, read the suspect order, then submit `answer`. It drives the
 * real loop, real tools and real report validation without any API call.
 */
function fakeClient(answer: unknown, suspectOrderId: number | undefined): any {
  return {
    messages: {
      create: async ({ messages }: { messages: unknown[] }) => {
        const turn = (messages.length - 1) / 2;
        const usage = { input_tokens: 0, output_tokens: 0 };
        if (turn === 0) return { content: [{ type: "tool_use", id: "fake_1", name: "get_pipeline_stats", input: {} }], usage };
        if (turn === 1 && suspectOrderId) return { content: [{ type: "tool_use", id: "fake_2", name: "get_order", input: { orderId: suspectOrderId } }], usage };
        return { content: [{ type: "tool_use", id: "fake_3", name: "submit_incident_report", input: answer }], usage };
      },
    },
  };
}

function pct(n: number, d: number) {
  return d === 0 ? "n/a" : `${Math.round((n / d) * 100)}%`;
}

function median(xs: number[]) {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

async function main() {
  await ensureDatabase();

  const { getPrismaClient } = await import("@tracewell/db");
  const { config } = await import("../src/config");
  const { investigate, emptyInvestigationStats } = await import("../src/agent");
  const { detectStuckOrders } = await import("../src/scanner/detectors/stuckOrders");
  const { detectBlockedBacklog } = await import("../src/scanner/detectors/blockedBacklog");
  const { detectSyncFailureSpike } = await import("../src/scanner/detectors/syncFailureSpike");
  const { detectDataFlowGaps } = await import("../src/scanner/detectors/dataFlowGaps");
  const { SCENARIOS, Builder } = await import("./scenarios");
  const { grade } = await import("./grade");
  const { baselineInvestigate } = await import("./baseline");
  const { setAnthropicClient } = await import("../src/agent/client");

  const prisma = getPrismaClient();
  const model = BASELINE ? "baseline (no AI)" : FAKE ? "fake scripted model" : config.anthropicModel;
  const price = PRICES[model];
  if (!DRY && !FREE && !price) throw new Error(`No price on file for ${model}; add it to PRICES before a paid run`);
  if (!DRY && !FREE && !config.anthropicApiKey) throw new Error("ANTHROPIC_API_KEY is not set");

  const scenarios = ONLY.length ? SCENARIOS.filter((s) => ONLY.includes(s.id)) : SCENARIOS;
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const outDir = path.resolve(__dirname, "results", DRY ? `dry-${stamp}` : BASELINE ? `baseline-${stamp}` : FAKE ? `fake-${stamp}` : stamp);
  fs.mkdirSync(outDir, { recursive: true });

  const costOf = (s: ReturnType<typeof emptyInvestigationStats>) =>
    price
      ? (s.inputTokens * price.input + s.outputTokens * price.output + s.cacheReadInputTokens * price.cacheRead + s.cacheCreationInputTokens * price.cacheWrite) / 1e6
      : 0;

  let spent = 0;
  let stoppedForCost = false;
  const rows: any[] = [];

  for (const sc of scenarios) {
    const b = new Builder(sc.seed);
    const exp = sc.build(b);
    const extIds = await b.write(prisma);

    const anomalies = [
      ...(await detectStuckOrders(config.stuckOrderThresholdMinutes)),
      ...(await detectBlockedBacklog()),
      ...(await detectSyncFailureSpike()),
      ...(await detectDataFlowGaps(config.dataFlowGapThresholdMinutes)),
    ];
    const target = anomalies.find((a) => a.type === sc.investigate);
    const detected = anomalies.map((a) => a.type).join(", ") || "none";

    if (!target) {
      console.log(`[eval] ${sc.id}: DETECTION MISSED (wanted ${sc.investigate}, got ${detected})`);
      rows.push({ scenario: sc.id, kind: exp.kind, run: 0, detected: false, detectedTypes: detected });
      continue;
    }
    if (DRY) {
      console.log(`[eval] ${sc.id}: ok, ${sc.investigate} raised (all: ${detected}); culprit #${exp.culpritSeq ?? "none"}`);
      rows.push({ scenario: sc.id, kind: exp.kind, run: 0, detected: true, detectedTypes: detected });
      continue;
    }

    const incident = { type: target.type, severity: target.severity, title: target.title, summary: target.summary, relatedOrderIds: target.relatedOrderIds };

    if (FAKE) setAnthropicClient(fakeClient(await baselineInvestigate(prisma, incident), incident.relatedOrderIds[0]));

    // The agent only reads, so several runs can share one seeded database.
    const runOne = async (run: number) => {
      if (spent >= MAX_COST) {
        stoppedForCost = true;
        return;
      }
      const stats = emptyInvestigationStats();
      const started = Date.now();
      let report: any = null;
      let error: string | null = null;
      try {
        report = BASELINE ? await baselineInvestigate(prisma, incident) : await investigate(incident, stats);
      } catch (err) {
        error = err instanceof Error ? err.message : String(err);
      }
      const seconds = (Date.now() - started) / 1000;
      const cost = costOf(stats);
      spent += cost;
      const g = report ? grade(report, exp, exp.culpritSeq ? extIds.get(exp.culpritSeq) : undefined) : null;
      const row = {
        scenario: sc.id,
        kind: exp.kind,
        run,
        detected: true,
        error,
        correct: g?.correct ?? false,
        confidence: report?.confidence ?? null,
        confidentAndWrong: g?.confidentAndWrong ?? false,
        needsReview: g?.needsReview ?? false,
        notes: g?.notes ?? (error ? [error] : []),
        seconds,
        cost,
        ...stats,
        report,
      };
      rows.push(row);
      console.log(
        `[eval] ${sc.id} run ${run}: ${error ? "ERROR " + error : row.correct ? "CORRECT" : "WRONG"} (${row.confidence ?? "-"}) ${seconds.toFixed(0)}s $${cost.toFixed(3)} | total $${spent.toFixed(2)}`
      );
    };

    const queue = Array.from({ length: RUNS }, (_, i) => i + 1);
    await Promise.all(
      Array.from({ length: Math.min(CONCURRENCY, RUNS) }, async () => {
        while (queue.length) await runOne(queue.shift()!);
      })
    );
    fs.writeFileSync(path.join(outDir, "results.json"), JSON.stringify({ model, runsPerScenario: RUNS, rows }, null, 2));
  }

  fs.writeFileSync(path.join(outDir, "results.json"), JSON.stringify({ model, runsPerScenario: RUNS, rows }, null, 2));

  // --- summary -------------------------------------------------------------------
  const lines: string[] = [];
  const detectedCount = new Set(rows.filter((r) => r.detected).map((r) => r.scenario)).size;
  lines.push(`# Tracewell eval ${DRY ? "(dry run: detection only)" : ""}`.trim(), "");
  lines.push(`Model: ${model} · scenarios: ${scenarios.length} · runs per scenario: ${DRY ? 0 : RUNS}`, "");
  if (FAKE) lines.push("_Fake mode: this checks the harness end to end. The score is the baseline's answers replayed through the agent loop, not a model result._", "");
  lines.push(`Detectors raised the right incident in ${detectedCount}/${scenarios.length} scenarios.`, "");

  if (!DRY) {
    const graded = rows.filter((r) => r.detected && r.run > 0);
    const correct = graded.filter((r) => r.correct).length;
    const cw = graded.filter((r) => r.confidentAndWrong).length;
    const errors = graded.filter((r) => r.error).length;
    const unknowable = graded.filter((r) => r.kind === "unknowable");
    lines.push(`**Root cause correct: ${correct}/${graded.length} runs (${pct(correct, graded.length)})**`);
    lines.push(`Confident and wrong: ${cw}/${graded.length} (${pct(cw, graded.length)})`);
    lines.push(`Admitted uncertainty when nothing distinguished the order: ${unknowable.filter((r) => r.correct).length}/${unknowable.length}`);
    lines.push(`Runs that errored or never submitted a report: ${errors}`);
    lines.push(`Median time per investigation: ${median(graded.map((r) => r.seconds)).toFixed(0)}s · median cost: $${median(graded.map((r) => r.cost)).toFixed(3)} · total spend: $${spent.toFixed(2)}`);
    lines.push(`Median tool calls: ${median(graded.map((r) => r.toolCalls))}`);
    if (stoppedForCost) lines.push(`\n**Stopped early: spend passed the $${MAX_COST} cap.**`);
    lines.push("", "## By kind", "", "| Kind | Correct | Confident & wrong |", "|---|---|---|");
    const kinds = [...new Set(graded.map((r) => r.kind))];
    for (const k of kinds) {
      const rs = graded.filter((r) => r.kind === k);
      lines.push(`| ${k} | ${rs.filter((r) => r.correct).length}/${rs.length} | ${rs.filter((r) => r.confidentAndWrong).length} |`);
    }
    lines.push("", "## Needs a human read", "");
    for (const r of graded.filter((r) => r.needsReview || !r.correct)) {
      lines.push(`- **${r.scenario} run ${r.run}** (${r.correct ? "graded correct" : "graded wrong"}, ${r.confidence}): ${r.notes.join("; ")}`);
      if (r.report) lines.push(`  > ${r.report.rootCause.replace(/\n/g, " ")}`);
    }
  }
  fs.writeFileSync(path.join(outDir, "summary.md"), lines.join("\n") + "\n");
  // Fail CI if a scenario no longer raises the incident it is meant to test.
  if (detectedCount < scenarios.length) process.exitCode = 1;
  console.log("\n" + lines.join("\n"));
  console.log(`\n[eval] wrote ${outDir}`);
  await prisma.$disconnect();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
