"""Pull the menu furniture out of a DOOM WAD: the font, the cursor, the slider.

    python tools/wad-menu.py freedoom2.wad client/assets/doom

The weapon sprites came out one PNG per frame, which is right for them —
there are thirty and the renderer picks one at a time. The font is sixty-three
glyphs and the interface draws dozens at once, so one file per glyph would be
sixty-three requests to paint a menu. They go into a single atlas with a JSON
of rectangles instead.

DOOM's console font is STCFN033 to STCFN095: ASCII 33 ('!') through 95 ('_').
There is no lowercase, which is why every line of text in DOOM is shouted.

Also pulls GRNROCK, the flat behind the menu. Flats are not patches — no
header, no columns, just 4096 raw palette indices in a 64x64 square — so it
needs its own path through the decoder.
"""

import json
import os
import struct
import sys

from PIL import Image

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from importlib import import_module

wadx = import_module('wad-extract')


def main():
    if len(sys.argv) < 3:
        raise SystemExit('uso: python tools/wad-menu.py arquivo.wad saida/')
    wad, outdir = sys.argv[1], sys.argv[2]
    os.makedirs(outdir, exist_ok=True)

    data, lumps = wadx.read_wad(wad)
    pal = wadx.palette(data, lumps)
    at = {name: (pos, size) for name, pos, size in lumps}

    # ----------------------------------------------------------------- font
    glyphs = []
    for code in range(33, 96):
        name = f'STCFN{code:03d}'
        if name not in at:
            continue
        pos, size = at[name]
        img, left, top = wadx.decode_patch(data[pos:pos + size], pal)
        glyphs.append((code, img))

    cols = 16
    cw = max(g.width for _, g in glyphs)
    ch = max(g.height for _, g in glyphs)
    rows = (len(glyphs) + cols - 1) // cols
    atlas = Image.new('RGBA', (cols * cw, rows * ch), (0, 0, 0, 0))
    meta = {}
    for i, (code, g) in enumerate(glyphs):
        x, y = (i % cols) * cw, (i // cols) * ch
        atlas.paste(g, (x, y))
        # Width per glyph, because DOOM's font is proportional: an 'I' is four
        # pixels and an 'M' is nine. Spacing them on a fixed grid would read
        # as a typewriter, which is the one thing DOOM's menus never look like.
        meta[chr(code)] = {'x': x, 'y': y, 'w': g.width, 'h': g.height}
    atlas.save(os.path.join(outdir, 'font.png'))
    with open(os.path.join(outdir, 'font.json'), 'w', encoding='utf-8') as f:
        json.dump({
            'cell': [cw, ch],
            'line': ch,
            # The atlas size travels with the rectangles. The renderer has to
            # scale background-size to match the glyph scale, and deriving it
            # from a hardcoded column count breaks silently the first time
            # the font gains a glyph.
            'atlas': [atlas.width, atlas.height],
            'glyphs': meta,
        }, f, sort_keys=True)
    print(f'fonte: {len(glyphs)} glifos, celula {cw}x{ch}, atlas {atlas.width}x{atlas.height}')

    # -------------------------------------------------------------- widgets
    # The menu cursor is not here. DOOM marks the current item with a skull,
    # which answers "which row will Enter press" — a question a keyboard has
    # and a thumb does not, because a thumb presses what it touches.
    for name in ('M_THERML', 'M_THERMM', 'M_THERMR', 'M_THERMO'):
        if name not in at:
            print(f'  ausente: {name}')
            continue
        pos, size = at[name]
        img, left, top = wadx.decode_patch(data[pos:pos + size], pal)
        img.save(os.path.join(outdir, name.lower() + '.png'))
        print(f'  {name.lower():10s} {img.width}x{img.height}')

    # ----------------------------------------------------------------- flat
    if 'GRNROCK' in at:
        pos, size = at['GRNROCK']
        raw = data[pos:pos + 4096]
        flat = Image.new('RGB', (64, 64))
        flat.putdata([pal[b] for b in raw])
        flat.save(os.path.join(outdir, 'grnrock.png'))
        print('  grnrock    64x64 (flat)')


if __name__ == '__main__':
    main()
