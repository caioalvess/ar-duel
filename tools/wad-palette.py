"""Pull DOOM's own palette and status-bar chrome out of a WAD.

The menu and HUD were built on one red and a near-black, which is not what
DOOM looks like. DOOM's PLAYPAL is fourteen ramps of sixteen: a long steel
grey, two browns, a red, a gold, a green, a blue. The status bar is built
out of the greys with the red reserved for numbers. Everything this project
needs to stop being monochrome is already in the file.
"""
import struct
import sys
from pathlib import Path

from PIL import Image


def directory(data):
    count, table = struct.unpack('<ii', data[4:12])
    at = {}
    for i in range(count):
        pos, size, raw = struct.unpack('<ii8s', data[table + i * 16:table + i * 16 + 16])
        at[raw.rstrip(b'\0').decode('ascii', 'replace')] = (pos, size)
    return at


def patch(data, pos, size, pal):
    """A DOOM picture: width, height, offsets, then one column run per x."""
    w, h, lo, to = struct.unpack('<hhhh', data[pos:pos + 8])
    cols = struct.unpack('<%dI' % w, data[pos + 8:pos + 8 + w * 4])
    img = Image.new('RGBA', (w, h), (0, 0, 0, 0))
    px = img.load()
    for x in range(w):
        at = pos + cols[x]
        while data[at] != 0xFF:
            top = data[at]
            n = data[at + 1]
            at += 3                      # skip the unused padding byte
            for i in range(n):
                y = top + i
                if 0 <= y < h:
                    px[x, y] = pal[data[at + i]] + (255,)
            at += n + 1                  # and the trailing one
    return img, (lo, to)


def main():
    wad, out = Path(sys.argv[1]), Path(sys.argv[2])
    out.mkdir(parents=True, exist_ok=True)
    data = wad.read_bytes()
    at = directory(data)

    pos, _ = at['PLAYPAL']
    pal = [tuple(data[pos + i * 3:pos + i * 3 + 3]) for i in range(256)]

    # The palette as a strip, sixteen to a row: each row is one ramp.
    strip = Image.new('RGB', (16 * 16, 16 * 16))
    for i, c in enumerate(pal):
        for dy in range(16):
            for dx in range(16):
                strip.putpixel(((i % 16) * 16 + dx, (i // 16) * 16 + dy), c)
    strip.save(out / 'playpal.png')

    print('ramps (linha = rampa de 16):')
    names = ['cinza', 'marrom-claro', 'marrom', 'vermelho', 'bege', 'bege-escuro',
             'verde', 'verde-escuro', 'terra', 'terra-escuro', 'azul', 'amarelo',
             'dourado', 'laranja', 'extra-1', 'extra-2']
    for row in range(16):
        ramp = pal[row * 16:row * 16 + 16]
        hexes = ' '.join('#%02x%02x%02x' % c for c in ramp[::3])
        print('  %-14s %s' % (names[row], hexes))

    for name in sys.argv[3:]:
        if name not in at:
            print('  FALTA', name)
            continue
        p, s = at[name]
        img, off = patch(data, p, s, pal)
        img.save(out / (name.lower() + '.png'))
        print('  %-10s %3dx%3d' % (name.lower(), img.width, img.height))


main()
