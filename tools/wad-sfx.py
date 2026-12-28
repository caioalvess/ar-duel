"""Pull sounds out of a DOOM WAD and write them as WAV.

    python tools/wad-sfx.py freedoom2.wad client/assets/sfx DSPLASMA DSSAWUP ...

DOOM does not store WAV. It stores DMX, which is a tiny header followed by
raw unsigned 8-bit samples, usually at 11025 Hz:

    uint16  format, always 3
    uint16  sample rate
    uint32  sample count
    byte[16] pad — a run of the first real sample, repeated
    byte[]  the samples
    byte[16] pad again at the end

The pads exist because DMX's mixer read a few samples either side of the
cursor and would have run off the end of the buffer otherwise. They are not
part of the sound, and leaving them in puts a click on both ends of every
shot — which at the chaingun's nine shots a second is a rattle under the
whole burst.

Writes 8-bit mono WAV, which is what the lump already is. Converting up to
16-bit would quadruple the bytes and add nothing: the information is not
there to recover.
"""

import os
import struct
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from importlib import import_module

wadx = import_module('wad-extract')


def dmx_to_wav(buf):
    """DMX lump -> (sample rate, PCM bytes). None if it is not DMX."""
    if len(buf) < 8:
        return None
    fmt, rate, count = struct.unpack('<HHI', buf[:8])
    if fmt != 3:
        return None
    body = buf[8:8 + count]
    # Drop the guard pads at both ends, but only if the lump is long enough
    # to actually have them — a very short sound may not.
    if len(body) > 32:
        body = body[16:-16]
    return rate, body


def write_wav(path, rate, pcm):
    n = len(pcm)
    with open(path, 'wb') as f:
        f.write(b'RIFF')
        f.write(struct.pack('<I', 36 + n))
        f.write(b'WAVEfmt ')
        f.write(struct.pack('<IHHIIHH', 16, 1, 1, rate, rate, 1, 8))
        f.write(b'data')
        f.write(struct.pack('<I', n))
        f.write(pcm)


def main():
    if len(sys.argv) < 4:
        raise SystemExit('uso: python tools/wad-sfx.py arquivo.wad saida/ LUMP [LUMP...]')
    wad, outdir, wanted = sys.argv[1], sys.argv[2], [w.upper() for w in sys.argv[3:]]
    os.makedirs(outdir, exist_ok=True)

    data, lumps = wadx.read_wad(wad)
    at = {name: (pos, size) for name, pos, size in lumps}

    missing = [w for w in wanted if w not in at]
    if missing:
        raise SystemExit('nao estao no WAD: ' + ', '.join(missing))

    for name in wanted:
        pos, size = at[name]
        out = dmx_to_wav(data[pos:pos + size])
        if not out:
            print(f'  {name}: nao e DMX, pulando')
            continue
        rate, pcm = out
        path = os.path.join(outdir, name.lower() + '.wav')
        write_wav(path, rate, pcm)
        print(f'  {name.lower():10s} {rate} Hz  {len(pcm) / rate:.2f}s  {len(pcm) / 1024:.1f} KB')


if __name__ == '__main__':
    main()
