# Preview & details

## Right preview dock

Select a file and the right dock shows a preview plus metadata (path, type,
size, timestamps, attributes, image dimensions). The dock is hidden by
default — toggle it from the Layout menu or `layout-toggle-right`.

Supported previews include images, text/code, PDF summaries, video
posters, Office documents, and fonts.

## Quick Look

`Ctrl+Shift+P` toggles a floating Quick Look window for the selected file
— handy when the dock is hidden.

## Details table

The bottom of the preview tab shows a property table (Path, Type, Size,
Location, Modified, Created, Dimensions, Attributes) with a **Properties**
button that opens the Windows shell property sheet.

## Preview tuning

Settings → Advanced → `preview.*` writes yazi.toml-compatible fields:

- `wrap` — wrap long preview lines
- `tab_size` — tab width in text previews
- `max_width` / `max_height` — downscale caps for image previews
- `image_filter` — stored for compatibility (the GPUI renderer currently
  uses its own sampler)
