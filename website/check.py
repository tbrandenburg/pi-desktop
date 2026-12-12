"""Check the staged, public website using only the Python standard library."""
from html.parser import HTMLParser
from pathlib import Path
import re
import sys
import xml.etree.ElementTree as ET


class Page(HTMLParser):
    def __init__(self):
        super().__init__()
        self.references = []
        self.ids = set()

    def handle_starttag(self, tag, attrs):
        values = dict(attrs)
        if "id" in values:
            assert values["id"] not in self.ids, f"Duplicate ID: {values['id']}"
            self.ids.add(values["id"])
        for attr in ("src", "href"):
            if attr in values:
                self.references.append(values[attr])


root = Path(sys.argv[1]).resolve()
for name in ("index.html", "live-ui-demo/index.html"):
    path = root / name
    page = Page()
    page.feed(path.read_text(encoding="utf-8"))
    for ref in page.references:
        if ref.startswith("#"):
            assert ref[1:] in page.ids, f"Missing anchor {ref} in {name}"
        elif not ref.startswith(("https://", "mailto:")):
            target = (path.parent / ref).resolve()
            assert target.is_relative_to(root) and target.exists(), f"Missing or unsafe asset {ref}"
js = (root / "demo.js").read_text(encoding="utf-8")
page = Page()
page.feed((root / "index.html").read_text(encoding="utf-8"))
for element_id in re.findall(r'getElementById\("([^"]+)"\)', js):
    assert element_id in page.ids, f"Unknown element ID: {element_id}"
expected = {"default", "dashboard", "move-widget", "task-list", "live-status",
            "prompt-template", "composer-widget", "reset-ui"}
assert set(re.findall(r'^  \["[^"]+", "([^"]+)"', js, flags=re.M)) == expected
assert {p.stem for p in (root / "live-ui-demo").glob("*.svg")} == expected
for slug in expected:
    ET.parse(root / "live-ui-demo" / (slug + ".svg"))
assert (root / ".nojekyll").is_file()
print("Website HTML references, scenario assets, SVG XML and script element IDs validated.")
