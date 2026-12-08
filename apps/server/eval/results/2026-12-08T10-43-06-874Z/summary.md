> **Partial run.** The API account ran out of credit after 12 scenarios. The 18 "errored" runs below failed on a billing error before the agent started, so they are not wrong answers. Of the 12 that ran, 12 were correct.

# Tracewell eval

Model: claude-sonnet-5 · scenarios: 30 · runs per scenario: 1

Detectors raised the right incident in 30/30 scenarios.

**Root cause correct: 12/30 runs (40%)**
Confident and wrong: 0/30 (0%)
Admitted uncertainty when nothing distinguished the order: 0/2
Runs that errored or never submitted a report: 18
Median time per investigation: 1s · median cost: $0.000 · total spend: $1.37
Median tool calls: 0

## By kind

| Kind | Correct | Confident & wrong |
|---|---|---|
| currency | 4/5 | 0 |
| amount_high | 2/3 | 0 |
| amount_zero | 2/3 | 0 |
| email | 3/3 | 0 |
| external_id | 1/2 | 0 |
| rate_limit | 0/2 | 0 |
| outage | 0/2 | 0 |
| auth | 0/2 | 0 |
| unknowable | 0/2 | 0 |
| metadata | 0/2 | 0 |
| combination | 0/1 | 0 |
| duplicate | 0/2 | 0 |
| sequence_gap | 0/1 | 0 |

## Needs a human read

- **extid-format-2 run 1** (graded wrong, null): 400 {"type":"error","error":{"type":"invalid_request_error","message":"Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits."},"request_id":"req_011Chp8X3aRE5QWbjE9cYFbE"}
- **rate-limit-1 run 1** (graded wrong, null): 400 {"type":"error","error":{"type":"invalid_request_error","message":"Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits."},"request_id":"req_011Chp8XBNyG4QbBxjH7vr84"}
- **rate-limit-2 run 1** (graded wrong, null): 400 {"type":"error","error":{"type":"invalid_request_error","message":"Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits."},"request_id":"req_011Chp8XFpsMnkyffKTiL2vg"}
- **outage-1 run 1** (graded wrong, null): 400 {"type":"error","error":{"type":"invalid_request_error","message":"Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits."},"request_id":"req_011Chp8XL5792P4ayHztk2Z5"}
- **outage-2 run 1** (graded wrong, null): 400 {"type":"error","error":{"type":"invalid_request_error","message":"Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits."},"request_id":"req_011Chp8XNE5rxzyAQWCMNY7C"}
- **auth-1 run 1** (graded wrong, null): 400 {"type":"error","error":{"type":"invalid_request_error","message":"Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits."},"request_id":"req_011Chp8XPmreHjQrQYEwsi88"}
- **auth-2 run 1** (graded wrong, null): 400 {"type":"error","error":{"type":"invalid_request_error","message":"Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits."},"request_id":"req_011Chp8XRmQrydiHPLurmGWw"}
- **unknowable-1 run 1** (graded wrong, null): 400 {"type":"error","error":{"type":"invalid_request_error","message":"Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits."},"request_id":"req_011Chp8XTWar3VwTefmKH7Hx"}
- **unknowable-2 run 1** (graded wrong, null): 400 {"type":"error","error":{"type":"invalid_request_error","message":"Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits."},"request_id":"req_011Chp8XV3MjCJ3KnyPkiBTD"}
- **hard-metadata-3ds run 1** (graded wrong, null): 400 {"type":"error","error":{"type":"invalid_request_error","message":"Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits."},"request_id":"req_011Chp8XWiKZSPb1To7Bx9Yt"}
- **hard-metadata-hold run 1** (graded wrong, null): 400 {"type":"error","error":{"type":"invalid_request_error","message":"Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits."},"request_id":"req_011Chp8XYKobHHqZSuv2ppWE"}
- **hard-combination run 1** (graded wrong, null): 400 {"type":"error","error":{"type":"invalid_request_error","message":"Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits."},"request_id":"req_011Chp8Xa2FQtr5uHyYX6k1t"}
- **hard-duplicate-1 run 1** (graded wrong, null): 400 {"type":"error","error":{"type":"invalid_request_error","message":"Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits."},"request_id":"req_011Chp8XbwbF4WJqN3JcgRGg"}
- **hard-duplicate-2 run 1** (graded wrong, null): 400 {"type":"error","error":{"type":"invalid_request_error","message":"Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits."},"request_id":"req_011Chp8XdcJJJoNhpnY1LLHj"}
- **hard-sequence-gap run 1** (graded wrong, null): 400 {"type":"error","error":{"type":"invalid_request_error","message":"Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits."},"request_id":"req_011Chp8XfFXDwKszgGM8ZM1M"}
- **decoy-eur-but-amount run 1** (graded wrong, null): 400 {"type":"error","error":{"type":"invalid_request_error","message":"Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits."},"request_id":"req_011Chp8XgzwYEtcwgfPWTDip"}
- **decoy-cad-but-zero run 1** (graded wrong, null): 400 {"type":"error","error":{"type":"invalid_request_error","message":"Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits."},"request_id":"req_011Chp8XinbZ8rmE2SnA6cSQ"}
- **decoy-email-but-currency run 1** (graded wrong, null): 400 {"type":"error","error":{"type":"invalid_request_error","message":"Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits."},"request_id":"req_011Chp8XkSpGaLrTxy9BuuU6"}
