# Rust assessment — HealthForge

Standing law: assess Rust first; use Rust/WASM only where it clearly
improves speed, security, memory, or reliability, with measured benefit
and a safe JavaScript fallback.

## Candidates assessed (2026-12-16)

1. **Trend statistics** over large series (least-squares slope, average,
   range, 7-day moving average) — the only compute-shaped code.
2. **Backup validation** of up to 20,000 entries — linear scans with
   small constant factors; runs once per import, not per frame.

## Measurement

Synthetic daily series; JavaScript `core.js` in Node versus an equivalent
optimized native Rust program (`rustc -O`), 50–200 runs averaged. The UI
only ever charts 7/30/90 daily points; 20,000 is the entry cap and
100,000 is beyond any reachable state.

| Series | JS trendStats | JS movingAverage(7) | Rust trendStats | Rust movingAverage(7) |
| --- | --- | --- | --- | --- |
| 90 points (real UI maximum) | 0.24 ms | 0.11 ms | — | — |
| 20,000 points | 3.77 ms | 3.54 ms | 0.10 ms | 0.06 ms |
| 100,000 points | 15.89 ms | 22.94 ms | 0.42 ms | 0.32 ms |

Rust is roughly 40–70× faster in raw throughput, as expected. But the
absolute JavaScript cost at the real UI maximum (90 points) is about
0.1–0.25 ms — under 2% of one 60 fps frame — and even the unreachable
100,000-point case finishes inside a single frame budget without jank
because it runs once per view change, not per frame.

## Decision: defer Rust, JavaScript stays authoritative

- No measured user-visible benefit: chart animation, not statistics,
  dominates frame time, and it is already rAF-driven and cancellable.
- WASM in an Android WebView would need CSP `wasm-unsafe-eval`, a larger
  APK, marshalling copies across the boundary for every series, and a
  second implementation kept in parity — cost and attack surface without
  a measured gain.
- The JavaScript path remains the single implementation, unit-tested
  directly; there is no fallback divergence to manage.

Revisit if HealthForge gains heavy local work (for example on-device
signal processing from imported sensor files or multi-year minute-level
series), then benchmark a like-for-like Rust core with the JavaScript path
kept as fallback.
