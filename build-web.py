#!/usr/bin/env python3
"""Assemble www/index.html = original site + app extension layer."""
import pathlib, shutil, sys

root = pathlib.Path(__file__).parent
src = (root / 'site-src' / 'index.html').read_text(encoding='utf-8')
views = (root / 'ext' / 'views.html').read_text(encoding='utf-8')
css = (root / 'ext' / 'ext.css').read_text(encoding='utf-8')
extjs = (root / 'ext' / 'ext.js').read_text(encoding='utf-8')
qr = (root / 'qrcode.min.js').read_text(encoding='utf-8')

html = src
# 1) CSP: allow blob: images/media (local photos & videos inside the app)
old_csp = "img-src 'self' data:;"
assert old_csp in html
html = html.replace(old_csp, "img-src 'self' data: blob:; media-src 'self' data: blob:;")
# 2) extension CSS before </head>
assert '</head>' in html
html = html.replace('</head>', '<style id="salamat-ext-css">\n' + css + '\n</style>\n</head>', 1)
# 3) extension views before </main>
assert '</main>' in html
html = html.replace('</main>', views + '\n</main>', 1)
# 4) QR lib + extension JS before </body>
assert '</body>' in html
inject = '<script>\n' + qr + '\n</script>\n<script>\n' + extjs + '\n</script>\n</body>'
html = html.replace('</body>', inject, 1)

www = root / 'www'
if www.exists():
    shutil.rmtree(www)
www.mkdir(parents=True)
(www / 'index.html').write_text(html, encoding='utf-8')
shutil.copytree(root / 'site-src' / 'fonts', www / 'fonts')
for f in ['favicon-32.png', 'icon-192.png', 'icon-512.png', 'manifest.webmanifest']:
    shutil.copy(root / 'site-src' / f, www / f)
print('www/index.html bytes:', len(html.encode('utf-8')))
print('OK')
