# writes term/glyphs.json, the letters /snap draws with: outlines of jetbrains mono (ofl, term/OFL.txt) in half font units
# python3 scripts/gen-glyphs.py JetBrainsMono-Regular.ttf JetBrainsMono-Bold.ttf
import json, sys
from pathlib import Path
from fontTools.pens.recordingPen import DecomposingRecordingPen
from fontTools.ttLib import TTFont

LETTERS = [*range(0x21, 0x7f), *range(0xa1, 0x180), *range(0x400, 0x460), 0x490, 0x491]
MORE = [*range(0x391, 0x3ca), *map(ord, '–—‘’‚“”„†‡•…‰′″‹›⁄€₽₿№™←↑→↓↔↕⇐⇒⇔∂∆∏∑−√∞∫≈≠≤≥⋯■□▪▫▲△▶▷▸▼▽▾◀◁◂◆◇○●◦✓✗⏎⌘⌥⌃⇧⟨⟩')]

def outline(font, code):
    name = font.getBestCmap().get(code)
    if not name: return None
    pen = DecomposingRecordingPen(font.getGlyphSet())
    font.getGlyphSet()[name].draw(pen)
    out, half = [], lambda *v: ' '.join(str(round(x / 2)) for x in v)
    for op, pts in pen.value:
        if op in ('moveTo', 'lineTo'): out.append('ML'[op == 'lineTo'] + half(*pts[0]))
        elif op == 'qCurveTo':
            assert pts[-1], hex(code)
            for i, (x, y) in enumerate(pts[:-1]):
                end = pts[-1] if i == len(pts) - 2 else ((x + pts[i + 1][0]) / 2, (y + pts[i + 1][1]) / 2)
                out.append('Q' + half(x, y, *end))
        else: assert op in ('closePath', 'endPath'), op
    return ''.join(out)

sheets = []
for file, codes in zip(sys.argv[1:3], (LETTERS + MORE, LETTERS)):
    font = TTFont(file)
    assert font['head'].unitsPerEm == 1000 and font['hmtx']['a'][0] == 600
    sheets.append({chr(c): d for c in codes if (d := outline(font, c))})
Path(__file__).parent.parent.joinpath('term/glyphs.json').write_text(json.dumps({'plain': sheets[0], 'bold': sheets[1]}, ensure_ascii=False, separators=(',', ':')) + '\n')
print(*map(len, sheets))
