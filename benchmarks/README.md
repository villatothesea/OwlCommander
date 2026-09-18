# Performance benchmark contract

This directory is part of the release contract, not a place for ad-hoc timing
notes. Before phase D begins, commit a benchmark runner, generated datasets,
and one baseline result using the fields below. A claim such as “P95 < 100 ms”
is invalid without the complete record.

## Required machine record

* Windows edition/build, power profile and active display DPI/refresh rate.
* CPU model, physical/logical cores, RAM capacity and free RAM.
* GPU model, driver version, VRAM capacity and renderer backend.
* System disk and benchmark-dataset disk type, filesystem and free space.
* Rust toolchain, `UPSTREAM_LOCK.json` hashes, build profile and executable hash.
* All non-default application settings, especially thumbnail/cache budgets.

## Dataset contract

Generate and version manifests, never private user files:

| Dataset | Required contents | Primary measurements |
|---|---|---|
| `flat-100k` | 100,000 mixed-name empty files plus 5,000 directories | first visible entries, scroll, sort, range selection |
| `images-5k` | 5,000 deterministic images across PNG/JPEG/WebP and varied dimensions | grid navigation, thumbnail decode, GPU/cache budget, cancellation |
| `tree-20k` | 20,000 entries across 8–12 levels | tree expansion, breadcrumbs, watcher reconciliation |
| `mixed-preview` | text/code/JSON/PDF/image/video/archive/font fixtures, including malformed and oversized inputs | preview latency, error containment, cancellation |
| `operations` | copy/move/rename/delete collision fixtures, local and mock provider paths | plan latency, progress, cancel/retry, watcher loop |

The generation script must print a manifest with file counts, byte totals, seed,
creation time and SHA-256. It must not download or use copyrighted inputs.

## Measurement protocol

1. Reboot or record the exact pre-run state; close unrelated GPU-heavy apps.
2. Run five warm-up iterations not included in results.
3. Run 30 measured iterations for each latency metric; collect monotonic start/end timestamps around the user-visible milestone.
4. P95 is the nearest-rank 95th percentile of the 30 samples after sorting ascending: index `ceil(0.95 × 30) - 1` (zero based).
5. Frame behavior is captured with GPUI instrumentation or an approved OS/GPU trace; record dropped/long frames, not only averages.
6. Record peak process private bytes, GPU committed memory and cache size during `images-5k`; record cancellation work discarded after a directory switch.
7. Publish raw samples and derived summary under `benchmarks/results/`.

## Initial acceptance thresholds

The thresholds in `docs/delivery-plan.md` apply only to the recorded machine and datasets above. A slower low-end support tier may be added later, but it requires separate measured thresholds; it cannot silently replace this baseline.
