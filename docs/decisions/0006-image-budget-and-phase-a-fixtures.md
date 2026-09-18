# 0006: image-grid budget model and deterministic fixtures

Status: automatic policy and fixture generators implemented; live GPU/decoder
measurement remains pending.

`ThumbnailCache` is an intentionally GPU-free residency model for the 5,000
image probe. Its tests prove that resident thumbnail tokens never exceed a
fixed capacity and that changing directory generation releases every token.
Actual `RenderImage`/texture ownership remains GPUI's responsibility; phase B
must bind this policy to a bounded cache instead of retaining every image.

Two repeatable phase-A generators are included:

* `scripts/generate-phase-a-fixtures.ps1` creates `flat-100k` and `images-5k`
  under the ignored `artifacts/phase-a-fixtures` root, refuses overwrite or
  paths outside that root, and writes hashes/counts in `manifest.json`.
* `scripts/generate-builtin-plugin-inventory.ps1` enumerates only the frozen
  built-in Yazi Lua presets; it makes no network request and leaves every
  classification pending contract tests.

The required live test is still: generate fixtures, scroll/switch image
directories repeatedly, collect process/GPU/cache measurements, and publish
30-sample results. The fixture generator does not constitute a GPU result.
