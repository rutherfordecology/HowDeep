"""Set HowDeep's version in the three pages: VERSION and the ?v= on the shared files. Nothing else (library versions in
CDN links can look the same). Usage: python3 tools/bump.py 0.6.4"""
import re, sys
new = sys.argv[1]
for f in ['index.html', 'web/index.html']:
    s = open(f, encoding='utf-8').read()
    s, a = re.subn(r"const VERSION = '[\d.]+';", "const VERSION = '%s';" % new, s)
    s, b = re.subn(r'((?:howdeep\.css|depth-core\.js|depth-data\.js|view3d\.js|species\.js|sealife\.js|finds\.js|scores\.js|reserves\.js|photos\.js|place3d\.js)\?v=)[\d.]+', r'\g<1>' + new, s)
    open(f, 'w', encoding='utf-8', newline='').write(s)
    print(f, a, b)
