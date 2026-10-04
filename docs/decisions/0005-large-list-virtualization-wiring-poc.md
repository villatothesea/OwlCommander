# 0005: 100k virtual-list wiring POC

Status: wired and build-verified; real directory performance benchmark is
pending.

The POC now renders 100,000 deterministic fixture rows with the frozen
component library's `v_virtual_list`. It provides only an item-size vector and
a range renderer: row elements are created from the range requested by the
viewport rather than eagerly materializing 100,000 GPUI elements.

The frozen component library's own headless interaction test verifies the
underlying behavior used here: after a scroll, newly visible rows are
registered and previously visible rows are released. This application POC
proves our call shape compiles against that exact frozen API; it does not claim
100k real filesystem entries, metadata updates, selection, sorting, watcher
changes, or frame-time budgets have passed.

Before phase B, run the `flat-100k` dataset benchmark described in
`benchmarks/README.md` and record first-visible-entry latency, scrolling,
range selection, sorting, peak memory, long frames, DPI, GPU and machine data.
