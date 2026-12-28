"""Resize the Poly Haven pistol textures before they are packed into the GLB.

1k is what the site serves; 512 is what the gun is actually drawn at in a
first-person view on a phone, and the difference is 2.2 MB of download on a
client that already carries a 5.5 MB vision model.

    python tools/shrink-gun-textures.py
"""
import os
from PIL import Image

SRC = os.path.join(os.path.dirname(__file__), '..', 'assets-src', 'service_pistol', 'textures')

# Normals get the highest quality of the three: JPEG artefacts in a normal map
# become visible shading noise across a flat slide, where the same artefacts in
# the colour map are invisible under the gun's own texture.
SPECS = [('diff', 512, 84), ('arm', 512, 86), ('nor_gl', 512, 90)]

for name, px, q in SPECS:
    src = os.path.join(SRC, f'service_pistol_{name}_1k.jpg')
    out = os.path.join(SRC, f'{name}_{px}.jpg')
    im = Image.open(src).convert('RGB')
    im.resize((px, px), Image.LANCZOS).save(out, 'JPEG', quality=q, optimize=True)
    print(f'{name}: {os.path.getsize(src)//1024} KB -> {os.path.getsize(out)//1024} KB')
