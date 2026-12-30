// The pictures that stand in the room: what they are made of on the graphics
// chip, and how big one of their dots is out there.

import {
  CanvasTexture, MeshBasicMaterial, NearestFilter, SpriteMaterial, SRGBColorSpace, Vector4,
} from 'three';
import { UNIT_M, PIXEL_ASPECT } from './arsenal.js';
import { LINE, canvasOf, dither, keep } from './ink.js';

/** How wide a sprite's pixel is out in the room: DOOM's are not square. */
export const UNIT_W = UNIT_M / PIXEL_ASPECT;

/** A printed picture, as a texture: hard dots, and colours left alone. */
export function printTexture(canvas) {
  const tex = new CanvasTexture(canvas);
  tex.magFilter = NearestFilter;
  tex.minFilter = NearestFilter;
  tex.generateMipmaps = false;
  tex.colorSpace = SRGBColorSpace;
  const { again } = canvas;
  keep(canvas, () => { again?.(); tex.needsUpdate = true; });
  return tex;
}

/**
 * A sprite that can be washed over with one colour.
 *
 * `wash` is that colour and how much of it, for something that is still
 * inside the portal. How much is how many of its dots, not how strong, so
 * that nothing in here ever goes to a blur.
 *
 * Nothing is washed for being hit. DOOM does not do it, and a chaingun on a
 * demon at arm's length would be half the screen blinking nine times a second.
 */
const WASH = `
#include <map_fragment>
  vec2 washAt = floor( vMapUv * vec2( textureSize( map, 0 ) ) );
  if ( wash.a > washFour( washAt ) + 0.03 ) diffuseColor.rgb = wash.rgb;`;
const WASH_HEAD = `uniform vec4 wash;
float washTwo( vec2 a ) { a = floor( a ); return fract( a.x / 2.0 + a.y * a.y * 0.75 ); }
float washFour( vec2 a ) { return washTwo( 0.5 * a ) * 0.25 + washTwo( a ); }
`;

export function cutout(map) {
  const wash = { value: new Vector4(0, 0, 0, 0) };
  const material = new SpriteMaterial({
    map,
    transparent: true,
    // No depth write: these are cutouts over a camera feed with nothing
    // solid to occlude them, and writing depth makes their transparent
    // corners punch holes in whatever is drawn after.
    depthWrite: false,
    depthTest: false,
    fog: false,
    toneMapped: false,
  });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.wash = wash;
    shader.fragmentShader = WASH_HEAD + shader.fragmentShader.replace('#include <map_fragment>', WASH);
  };
  material.customProgramCacheKey = () => 'cutout';
  material.userData.wash = wash.value;
  return material;
}

/**
 * The blot under their feet, which is what says they are on the floor.
 *
 * Half see-through, unlike everything else: it is a shadow on somebody's real
 * floor, and a solid one is a hole in it.
 */
export function shadowMaterial() {
  const c = canvasOf(48, 48);
  const ctx = c.getContext('2d');
  const draw = () => {
    ctx.fillStyle = LINE;
    for (let y = 0; y < c.height; y++) {
      for (let x = 0; x < c.width; x++) {
        const r = Math.hypot(x - 23.5, y - 23.5) / 24;
        if (r < 1 && (1 - r) * 3.4 > dither(x, y)) ctx.fillRect(x, y, 1, 1);
      }
    }
  };
  draw();
  keep(c, draw);
  return new MeshBasicMaterial({
    map: printTexture(c), opacity: 0.45, transparent: true, depthTest: false, depthWrite: false, fog: false, toneMapped: false,
  });
}
