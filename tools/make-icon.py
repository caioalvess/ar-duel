"""Draw the icon: the crosshair and the two gauges round it, on a grid of 20.

    python tools/make-icon.py client

One drawing, two files. The SVG is for the browser tab and for Android; an
iPhone ignores it and wants a PNG of its own, and without one the home screen
gets a photograph of the page.
"""

import math
import os
import sys

from PIL import Image

BLUE, HOT, PAPER = '#2417c9', '#ff4a26', '#f4f2ff'
N = 20
MID = (N - 1) / 2


def cell(x, y):
    dx, dy = abs(x - MID), abs(y - MID)
    along, across = max(dx, dy), min(dx, dy)
    if across < 1 and 1 < along < 7:
        return HOT
    if across < 2 and 1 < along < 8:
        return PAPER
    r = math.hypot(dx, dy)
    if 7.9 < r < 9.3 and dx > dy * 1.15:
        return PAPER
    return BLUE


def main():
    out = sys.argv[1]
    grid = [[cell(x, y) for x in range(N)] for y in range(N)]

    rects = []
    for y, row in enumerate(grid):
        x = 0
        while x < N:
            w = 1
            while x + w < N and row[x + w] == row[x]:
                w += 1
            if row[x] != BLUE:
                rects.append(f'<path fill="{row[x]}" d="M{x} {y}h{w}v1h-{w}z"/>')
            x += w
    with open(os.path.join(out, 'icon.svg'), 'w', encoding='utf8', newline='\n') as f:
        f.write(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {N} {N}" shape-rendering="crispEdges">\n'
                f'<path fill="{BLUE}" d="M0 0h{N}v{N}H0z"/>\n' + '\n'.join(rects) + '\n</svg>\n')

    img = Image.new('RGB', (N, N))
    img.putdata([tuple(int(c[i:i + 2], 16) for i in (1, 3, 5)) for row in grid for c in row])
    img.resize((180, 180), Image.NEAREST).save(os.path.join(out, 'icon-180.png'), optimize=True)


main()
