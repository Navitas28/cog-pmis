"""Build a single self-contained HTML file from README.md, with screenshots embedded."""

import base64
import re
import sys
from pathlib import Path

import markdown

root = Path(sys.argv[1])
src = (root / "README.md").read_text()
out = root / "RDash-Product-Walkthrough.html"

md = markdown.Markdown(extensions=["tables", "toc", "sane_lists"])
body = md.convert(src)

# Drop the inline "Contents" list; the sidebar replaces it.
body = re.sub(r'<h2 id="contents">.*?<hr />', "", body, count=1, flags=re.S)


def embed(match):
    alt, path = match.group(1), match.group(2)
    data = base64.b64encode((root / path).read_bytes()).decode()
    return (
        f'<figure><img loading="lazy" alt="{alt}" src="data:image/jpeg;base64,{data}">'
        f"<figcaption>{alt}</figcaption></figure>"
    )


body = re.sub(r'<p><img alt="([^"]*)" src="([^"]+)" /></p>', embed, body)

# Make inline-code screenshot paths quieter.
body = re.sub(r"\(<code>screens/[^<]+</code>\)", "", body)

# Wrap timestamps like `12:34` as badges.
body = re.sub(r"<code>(\d{2}:\d{2})</code>", r'<span class="ts">\1</span>', body)

toc_items = "".join(
    f'<a href="#{t["id"]}">{t["name"]}</a>'
    for t in md.toc_tokens[0]["children"]
    if t["id"] != "contents"
)

html = f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>RDash PMIS - Product Walkthrough</title>
<style>
:root {{
  --bg: #f7f7f8; --card: #fff; --text: #1d1d1f; --muted: #6b6b73;
  --accent: #d92d20; --border: #e4e4e7; --side: 290px;
}}
* {{ box-sizing: border-box; }}
html {{ scroll-behavior: smooth; scroll-padding-top: 16px; }}
body {{ margin: 0; font: 15px/1.6 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  color: var(--text); background: var(--bg); }}
nav {{ position: fixed; inset: 0 auto 0 0; width: var(--side); overflow-y: auto;
  background: var(--card); border-right: 1px solid var(--border); padding: 20px 12px; }}
nav .brand {{ font-weight: 700; font-size: 17px; padding: 0 10px 14px; border-bottom: 1px solid var(--border); margin-bottom: 10px; }}
nav .brand span {{ color: var(--accent); }}
nav a {{ display: block; padding: 6px 10px; border-radius: 6px; color: var(--muted);
  text-decoration: none; font-size: 14px; }}
nav a:hover {{ background: var(--bg); color: var(--text); }}
nav a.active {{ background: #fdecea; color: var(--accent); font-weight: 600; }}
main {{ margin-left: var(--side); padding: 32px 48px 80px; max-width: calc(var(--side) + 1100px); }}
h1 {{ font-size: 30px; margin: 0 0 12px; }}
h2 {{ font-size: 23px; margin: 48px 0 12px; padding-top: 8px; border-top: 3px solid var(--accent); }}
h3 {{ font-size: 18px; margin: 28px 0 8px; }}
hr {{ display: none; }}
p, li {{ max-width: 860px; }}
strong {{ font-weight: 600; }}
code {{ background: #eeeef0; padding: 1px 5px; border-radius: 4px; font-size: 13px; }}
.ts {{ display: inline-block; background: var(--accent); color: #fff; font-size: 12px; font-weight: 600;
  padding: 0 7px; border-radius: 10px; margin-left: 4px; vertical-align: 1px; }}
figure {{ margin: 12px 0 24px; background: var(--card); border: 1px solid var(--border);
  border-radius: 10px; padding: 10px; max-width: 980px; box-shadow: 0 1px 3px rgba(0,0,0,.05); }}
figure img {{ width: 100%; display: block; border-radius: 6px; cursor: zoom-in; }}
figcaption {{ color: var(--muted); font-size: 13px; padding-top: 6px; text-align: center; }}
table {{ border-collapse: collapse; background: var(--card); width: 100%; max-width: 980px; font-size: 14px; }}
th, td {{ border: 1px solid var(--border); padding: 8px 12px; text-align: left; vertical-align: top; }}
th {{ background: #f0f0f2; }}
tr:nth-child(even) td {{ background: #fafafa; }}
#lightbox {{ position: fixed; inset: 0; background: rgba(0,0,0,.88); display: none;
  align-items: center; justify-content: center; z-index: 10; cursor: zoom-out; padding: 24px; }}
#lightbox.open {{ display: flex; }}
#lightbox img {{ max-width: 100%; max-height: 100%; border-radius: 6px; }}
@media (max-width: 900px) {{
  nav {{ position: static; width: auto; border-right: 0; border-bottom: 1px solid var(--border); }}
  main {{ margin-left: 0; padding: 20px; }}
}}
@media print {{ nav, #lightbox {{ display: none !important; }} main {{ margin: 0; }} figure {{ break-inside: avoid; }} }}
</style>
</head>
<body>
<nav><div class="brand">R<span>Dash</span> Walkthrough</div>{toc_items}</nav>
<main>{body}</main>
<div id="lightbox"><img alt=""></div>
<script>
const lb = document.getElementById('lightbox'), lbImg = lb.querySelector('img');
document.querySelectorAll('figure img').forEach(img => img.addEventListener('click', () => {{
  lbImg.src = img.src; lb.classList.add('open');
}}));
lb.addEventListener('click', () => lb.classList.remove('open'));
document.addEventListener('keydown', e => {{ if (e.key === 'Escape') lb.classList.remove('open'); }});
const links = [...document.querySelectorAll('nav a')];
const obs = new IntersectionObserver(entries => entries.forEach(e => {{
  if (e.isIntersecting) links.forEach(a => a.classList.toggle('active', a.hash === '#' + e.target.id));
}}), {{ rootMargin: '0px 0px -75% 0px' }});
document.querySelectorAll('main h2[id]').forEach(h => obs.observe(h));
</script>
</body>
</html>
"""
out.write_text(html)
print(out, f"{out.stat().st_size / 1e6:.1f} MB")
