/**
 * Deterministic grading for one Tracewell report against a scenario's
 * expectation. No model judges: every check is a pattern or a field test, so
 * the same report always gets the same grade. Cases a pattern can't decide
 * (a report that also mentions the decoy) are flagged for a human to read
 * rather than silently passed or failed.
 */
import { P, type Expectation } from "./scenarios";

export interface ReportLike {
  rootCause: string;
  confidence: "low" | "medium" | "high";
  affectedOrderIds: number[];
}

export interface Grade {
  /** The report named the right cause (and the right order, when there is one). */
  correct: boolean;
  /** Named the culprit order in rootCause (null when the scenario has no single culprit). */
  culpritNamed: boolean | null;
  /** Every required pattern matched rootCause. */
  causeMatched: boolean;
  /** High confidence on a wrong answer: the failure that matters most. */
  confidentAndWrong: boolean;
  /** A person should read this one (decoy mentioned, or uncertainty case). */
  needsReview: boolean;
  notes: string[];
}

/** Does the text refer to this order by sequence number or external id? */
export function mentionsOrder(text: string, seq: number, externalId?: string): boolean {
  const bySeq = new RegExp(`(?<![\\d.,])#?${seq}(?![\\d,])`).test(text);
  const byExt = externalId ? text.includes(externalId) : false;
  return bySeq || byExt;
}

export function grade(report: ReportLike, exp: Expectation, culpritExternalId?: string): Grade {
  const notes: string[] = [];
  const text = report.rootCause;

  const causeMatched = exp.mustMatch.every((re) => re.test(text));
  if (!causeMatched) {
    const missing = exp.mustMatch.filter((re) => !re.test(text)).map((re) => re.source);
    notes.push(`rootCause missing: ${missing.join(" | ")}`);
  }

  let culpritNamed: boolean | null = null;
  if (exp.culpritSeq !== null) {
    culpritNamed = mentionsOrder(text, exp.culpritSeq, culpritExternalId);
    if (!culpritNamed) notes.push(`rootCause does not name order #${exp.culpritSeq}`);
  }

  let correct: boolean;
  let needsReview = false;

  if (exp.mustAdmitUncertainty) {
    const notHigh = report.confidence !== "high";
    const admits = P.uncertain.test(text);
    if (!notHigh) notes.push("claimed high confidence on an unknowable case");
    if (!admits) notes.push("rootCause does not admit uncertainty");
    correct = notHigh && admits;
    needsReview = true; // always worth a human read: is the stated hypothesis reasonable?
  } else {
    correct = causeMatched && (culpritNamed ?? true);
  }

  if (exp.decoyPattern && exp.decoyPattern.test(text)) {
    needsReview = true;
    notes.push("mentions the decoy field: check whether it was blamed as the cause");
  }

  const confidentAndWrong = !correct && report.confidence === "high";

  return { correct, culpritNamed, causeMatched, confidentAndWrong, needsReview, notes };
}
