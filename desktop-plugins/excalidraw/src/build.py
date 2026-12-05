#!/usr/bin/env python3
"""Build plugin.js: inline editor.html into plugin.src.js.

Run from the plugin folder: python3 src/build.py
"""
import json
import pathlib

src = pathlib.Path(__file__).resolve().parent
root = src.parent
html = (src / "editor.html").read_text()
code = (src / "plugin.src.js").read_text()
assert code.count("__EDITOR_HTML__") == 1
(root / "plugin.js").write_text(code.replace("__EDITOR_HTML__", json.dumps(html)))
print("wrote", root / "plugin.js", len(html), "bytes of editor HTML")
