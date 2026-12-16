# Blackbird

Blackbird is a research proposal for a low-latency trading gateway that runs on a market participant’s machine. It asks **how much latency it costs an exchange to verify when the gateway recorded an order and whether the record has changed.**

Suppose two orders reach the exchange in the opposite order from which their gateways recorded them. Network delay could explain the reversal, but so could clock error. Blackbird studies what evidence a gateway can provide before an exchange uses those timestamps to compare orders.

## Proposed order path

1. **Establish trust.** The exchange checks the gateway’s remote attestation and binds the approved code to a session key held inside a trusted execution environment (TEE).
2. **Record the order.** When the order enters the TEE, the gateway reads the clock and authenticates the order payload, timestamp, session ID, and sequence number together.
3. **Verify at the exchange.** The gateway sends the record over an encrypted channel. The exchange verifies its authenticity and rejects altered records or previously accepted sequence numbers within the session.

The timestamp describes when the gateway observed the order. A participant could delay submission before that point. Even an authentic record can carry an inaccurate timestamp if the host supplies misleading time. The design therefore needs an independent check on clock error.

## Evaluation plan

Replay the same order stream at matched loads through three gateways. Use an ordinary gateway as the latency baseline, a basic TEE gateway to measure the cost of protection, and an optimized TEE gateway to test whether reducing I/O overhead helps while keeping the same checks.

| Question | Measurement |
| --- | --- |
| Can the exchange detect tampering and replay? | Count accepted and rejected records separately for valid, modified, and replayed orders. |
| How reliable is the timestamp? | Measure error against an independent reference clock during normal operation and injected clock drift. |
| What delay does verification add? | Compare median and p99 latency from order creation to completed exchange verification at each load. |

## Papers to revisit

| Paper | Reading question |
| --- | --- |
| [CloudEx](https://anirudhsk.github.io/papers/cloudex_hotos.pdf) · HotOS 2021 | Which fairness assumptions depend on trusting the participant’s gateway? |
| [Huygens](https://www.usenix.org/conference/nsdi18/presentation/geng) · NSDI 2018 | How close can two timestamps be before clock uncertainty makes their order ambiguous? |
| [Applications and Challenges in Securing Time](https://www.usenix.org/conference/cset19/presentation/anwar) · CSET 2019 | How can protected code detect a misleading time source? |
| [LightBox](https://arxiv.org/abs/1706.06261) · CCS 2019 | Which I/O optimizations could reduce per-order latency without waiting for a batch? |
