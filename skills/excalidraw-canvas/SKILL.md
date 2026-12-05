---
name: excalidraw-canvas
description: "Use when sketching a diagram. Write file, emit ::excalidraw."
version: 1.0.0
metadata:
  hermes:
    tags: [excalidraw, diagram, whiteboard, sketch, desktop-plugin]
---

# Excalidraw canvas (Hermes Desktop plugin)

## When to Use

The user asks for a diagram, flow, sketch, whiteboard, or architecture picture, or says "Excalidraw". Prefer this over Mermaid/SVG when the user may want to edit the result by hand.

The Hermes desktop app has a local plugin at `~/.hermes/desktop-plugins/excalidraw/`.
It gives an editable Excalidraw canvas in two places:

- Inline in chat: a paragraph `::excalidraw{file="name.excalidraw"}` renders the file as a live canvas. The user clicks it to edit. Edits save back to the file.
- Full page: sidebar **Excalidraw** (or ⌘K "Excalidraw: Open drawings"). It lists the drawings in the folder.

Drawings folder: `~/Documents/Excalidraw` (the folder the user granted to the plugin). If a directive shows "needs access", the user picks the folder once with **Choose folder…**.

## Procedure

1. Write the file with `write_file` to `~/Documents/Excalidraw/<kebab-name>.excalidraw`. Subfolders are OK.
2. Put the directive alone on its own line in the reply:
   `::excalidraw{file="<kebab-name>.excalidraw" title="Short title" height="480"}`
   - `file`: path relative to the drawings folder (absolute or `~/Documents/Excalidraw/...` also works).
   - `height`: 240–1000 px, default 480. `title`: optional header text.
3. Never put the directive mid-sentence. It must be the whole paragraph, or it renders as text.
4. To change a drawing later, edit the same file. An open canvas reloads it within ~3 s.

## File format: skeleton elements (preferred for new drawings)

The canvas converts "skeleton" elements (no `seed`) with Excalidraw's `convertToExcalidrawElements`. You only give type, id, position, size and labels:

```json
{
  "type": "excalidraw", "version": 2, "source": "hermes-excalidraw",
  "elements": [
    { "type": "rectangle", "id": "client", "x": 0, "y": 0, "width": 180, "height": 80,
      "backgroundColor": "#a5d8ff", "fillStyle": "solid", "roundness": { "type": 3 },
      "label": { "text": "Client" } },
    { "type": "diamond", "id": "check", "x": 300, "y": -10, "width": 160, "height": 100,
      "label": { "text": "Auth OK?" } },
    { "type": "ellipse", "id": "db", "x": 600, "y": 0, "width": 160, "height": 80,
      "label": { "text": "DB" } },
    { "type": "arrow", "id": "a1", "x": 180, "y": 40,
      "start": { "id": "client" }, "end": { "id": "check" }, "label": { "text": "HTTPS" } },
    { "type": "arrow", "id": "a2", "x": 460, "y": 40, "start": { "id": "check" }, "end": { "id": "db" } },
    { "type": "text", "id": "t1", "x": 0, "y": -60, "text": "Request flow", "fontSize": 28 }
  ],
  "appState": { "viewBackgroundColor": "#ffffff" },
  "files": {}
}
```

Rules:
- Give every element a unique, readable `id`. Arrows bind with `start: {id}` / `end: {id}`. The canvas routes a bound skeleton arrow edge to edge by itself (any direction), so its `x`/`y` can be rough. Do not add two arrows between the same pair of shapes: they overlap.
- Shapes: `rectangle`, `ellipse`, `diamond`, `text`, `arrow`, `line`, `frame` (`children: [ids]`, `name`).
- Optional style keys: `strokeColor`, `backgroundColor`, `fillStyle` (`solid`/`hachure`), `strokeStyle` (`dashed`), `strokeWidth`, `roughness` (0 = clean), `fontSize`.
- Layout: leave 100–150 px gaps. Left-to-right for flows, top-down for hierarchies. Keep under ~40 elements per drawing.
- Palette that reads well in light and dark: `#a5d8ff` blue, `#b2f2bb` green, `#ffec99` yellow, `#ffc9c9` red, `#d0bfff` violet.

## Editing a file the user already changed

After the user edits, the file holds full elements (with `seed`, `version`, …). To change it:
- Read it first. Keep the user's elements as they are.
- Append new skeleton elements to `elements`. A mixed file is supported: full elements keep their style, and skeletons convert. Arrows may bind to the user's element ids.
- To change a text, edit the bound text element (`containerId` points at its shape) and its `originalText`.
- Do not rewrite the whole file as a skeleton unless the user asks. That drops the user's styling.

## Pitfalls

- The editor loads React and Excalidraw from esm.sh. With no network, the canvas shows "Loading Excalidraw…".
- File size limit: 4 MiB (the plugin file door). Large embedded images fail to save; the plugin shows a toast.
- Plugin source: `src/plugin.src.js` + `src/editor.html`. Run `python3 src/build.py` in the plugin folder to rebuild `plugin.js`. Never edit `plugin.js` by hand. The app hot-reloads it on save.
