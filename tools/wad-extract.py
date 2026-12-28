"""Pull sprites out of a DOOM WAD, with the offsets that say where to draw them.

    python tools/wad-extract.py freedoom2.wad out/ PISG* PISF* SHTG* ...

Why this exists: the loose PNGs in the Freedoom source tree have no offsets,
and a DOOM sprite without its offset is a picture with no idea where it goes.
Everything that looked wrong — weapons cut off at the edge, muzzle flashes
floating above the barrel instead of leaving it, frames jumping as an
animation played — was one missing pair of numbers per sprite.

Every DOOM patch carries them in its header. `leftoffset` and `topoffset` mark
the point in the artwork that the engine positions, so the whole animation
pivots around the same place in the hand no matter how the frames differ in
size. That is the whole trick, and it has been sitting in the file all along.

Writes a PNG per lump plus an offsets.json the renderer reads.
"""

import json
import os
import struct
import sys
from fnmatch import fnmatch

from PIL import Image


def read_wad(path):
    """Directory of the WAD: name -> (offset, size)."""
    with open(path, 'rb') as f:
        data = f.read()
    magic, count, table = struct.unpack('<4sii', data[:12])
    if magic not in (b'IWAD', b'PWAD'):
        raise SystemExit(f'{path} is not a WAD ({magic!r})')
    lumps = []
    for i in range(count):
        at = table + i * 16
        pos, size, raw = struct.unpack('<ii8s', data[at:at + 16])
        lumps.append((raw.rstrip(b'\0').decode('ascii', 'replace'), pos, size))
    return data, lumps


def palette(data, lumps):
    """The first of PLAYPAL's fourteen palettes: 256 RGB triples."""
    for name, pos, size in lumps:
        if name == 'PLAYPAL':
            raw = data[pos:pos + 768]
            return [tuple(raw[i:i + 3]) for i in range(0, 768, 3)]
    raise SystemExit('PLAYPAL not found')


def decode_patch(buf, pal):
    """
    A DOOM patch into RGBA, plus its offsets.

    Columns are stored as runs — a `topdelta` saying how far down the run
    starts, a length, then that many palette indices, with a padding byte on
    each side that the renderer skips. Anything not covered by a run is
    transparent, which is how a sprite gets its silhouette without an alpha
    channel.
    """
    width, height, left, top = struct.unpack('<hhhh', buf[:8])
    colofs = struct.unpack(f'<{width}i', buf[8:8 + width * 4])

    img = Image.new('RGBA', (width, height), (0, 0, 0, 0))
    px = img.load()
    for x in range(width):
        at = colofs[x]
        while at < len(buf):
            topdelta = buf[at]
            if topdelta == 0xFF:
                break
            length = buf[at + 1]
            at += 3                      # topdelta, length, pad
            for i in range(length):
                y = topdelta + i
                if 0 <= y < height:
                    r, g, b = pal[buf[at + i]]
                    px[x, y] = (r, g, b, 255)
            at += length + 1             # run, then the trailing pad
    return img, left, top


def main():
    if len(sys.argv) < 4:
        raise SystemExit('uso: python tools/wad-extract.py arquivo.wad saida/ PADRAO [PADRAO...]')
    wad, outdir, patterns = sys.argv[1], sys.argv[2], sys.argv[3:]
    os.makedirs(outdir, exist_ok=True)

    data, lumps = read_wad(wad)
    pal = palette(data, lumps)

    meta = {}
    for name, pos, size in lumps:
        if size == 0 or not any(fnmatch(name, p) for p in patterns):
            continue
        try:
            img, left, top = decode_patch(data[pos:pos + size], pal)
        except Exception as e:
            print(f'  {name}: nao e patch ({e})')
            continue
        key = name.lower()
        img.save(os.path.join(outdir, key + '.png'))
        meta[key] = {'w': img.width, 'h': img.height, 'left': left, 'top': top}
        print(f'  {key:10s} {img.width:3d}x{img.height:3d}  left={left:4d} top={top:4d}')

    with open(os.path.join(outdir, 'offsets.json'), 'w', encoding='utf-8') as f:
        json.dump(meta, f, indent=1, sort_keys=True)
    print(f'{len(meta)} sprites -> {outdir}')


if __name__ == '__main__':
    main()
