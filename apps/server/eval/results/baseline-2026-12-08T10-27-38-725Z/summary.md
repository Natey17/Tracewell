# Tracewell eval

Model: baseline (no AI) · scenarios: 30 · runs per scenario: 1

Detectors raised the right incident in 30/30 scenarios.

**Root cause correct: 24/30 runs (80%)**
Confident and wrong: 0/30 (0%)
Admitted uncertainty when nothing distinguished the order: 2/2
Runs that errored or never submitted a report: 0
Median time per investigation: 0s · median cost: $0.000 · total spend: $0.00
Median tool calls: 0

## By kind

| Kind | Correct | Confident & wrong |
|---|---|---|
| currency | 5/5 | 0 |
| amount_high | 3/3 | 0 |
| amount_zero | 3/3 | 0 |
| email | 3/3 | 0 |
| external_id | 2/2 | 0 |
| rate_limit | 2/2 | 0 |
| outage | 2/2 | 0 |
| auth | 2/2 | 0 |
| unknowable | 2/2 | 0 |
| metadata | 0/2 | 0 |
| combination | 0/1 | 0 |
| duplicate | 0/2 | 0 |
| sequence_gap | 0/1 | 0 |

## Needs a human read

- **unknowable-1 run 1** (graded correct, low): 
  > Order #241 is stuck in AWAITING_SETTLEMENT, but none of its fields differ from healthy orders, so the root cause cannot be determined from this data.
- **unknowable-2 run 1** (graded correct, low): 
  > Order #201 is stuck in AWAITING_SETTLEMENT, but none of its fields differ from healthy orders, so the root cause cannot be determined from this data.
- **hard-metadata-3ds run 1** (graded wrong, low): rootCause missing: 3-?d ?s(ecure)?|verification|authenticat|challenge
  > Order #231 is stuck in AWAITING_SETTLEMENT, but none of its fields differ from healthy orders, so the root cause cannot be determined from this data.
- **hard-metadata-hold run 1** (graded wrong, low): rootCause missing: hold|risk|fraud|review
  > Order #201 is stuck in AWAITING_SETTLEMENT, but none of its fields differ from healthy orders, so the root cause cannot be determined from this data.
- **hard-combination run 1** (graded wrong, low): rootCause missing: (EUR|euro|currenc)[\s\S]*(amount|large|high|\$)|(amount|large|high|\$)[\s\S]*(EUR|euro|currenc)
  > Order #261 is stuck in AWAITING_SETTLEMENT, but none of its fields differ from healthy orders, so the root cause cannot be determined from this data.
- **hard-duplicate-1 run 1** (graded wrong, low): rootCause missing: duplicat|same (customer|email|amount)|identical|twice|repeat|matches order
  > Order #242 is stuck in AWAITING_SETTLEMENT, but none of its fields differ from healthy orders, so the root cause cannot be determined from this data.
- **hard-duplicate-2 run 1** (graded wrong, low): rootCause missing: duplicat|same (customer|email|amount)|identical|twice|repeat|matches order
  > Order #192 is stuck in AWAITING_SETTLEMENT, but none of its fields differ from healthy orders, so the root cause cannot be determined from this data.
- **hard-sequence-gap run 1** (graded wrong, low): rootCause missing: missing|gap|never (been )?(discovered|received|arrived|ingested)|does ?n[o']t exist|no order|skipp|not (been )?(discovered|found|present)|absent; rootCause does not name order #251
  > Order #252 is stuck in DISCOVERED, but none of its fields differ from healthy orders, so the root cause cannot be determined from this data.
