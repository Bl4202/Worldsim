import { DAYLIGHT, PLACEMENT } from './common.ts';

/** Rivers: one stretched rectangle per piece, with round ends. */
export const RIVER_VERTEX = /* glsl */ `
${PLACEMENT}
${DAYLIGHT}
in vec3 position;              // corner: x along the piece, y across it, both -1 or 1
in vec4 from, to;              // place on the planet, flow
uniform float uPx;             // device pixels per screen pixel
uniform vec2 uWidths;          // width in screen pixels of the smallest and the largest river
uniform float uKmPerPx;
out vec2 vAt;
flat out vec3 vShape;          // half length, half width, light
void main() {
  vec3 a = toScreen(from.xyz), b = toScreen(to.xyz);
  float flow = 0.5 * (from.w + to.w);
  // Seen from far away only the large rivers remain.
  float width = mix(uWidths.x, uWidths.y, sqrt(flow)) * smoothstep(0.0, 1.0, 1.25 - uKmPerPx / (3.0 + 26.0 * flow));
  if (a.z <= 0.0 || b.z <= 0.0 || width < 0.12 || distance(a.xy, b.xy) > 0.5 * uViewSize.x) {
    gl_Position = HIDDEN;
    return;
  }
  vec2 along = b.xy - a.xy;
  float len = max(length(along), 1e-4);
  along /= len;
  float half_ = 0.5 * width * uPx;
  float pad = half_ + 1.0;
  vAt = vec2(position.x * (0.5 * len + pad), position.y * pad);
  vShape = vec3(0.5 * len, half_, daylight(from.xyz));
  vec2 px = 0.5 * (a.xy + b.xy) + along * vAt.x + vec2(-along.y, along.x) * vAt.y;
  gl_Position = toClip(px);
}
`;

export const RIVER_FRAGMENT = /* glsl */ `
precision highp float;
in vec2 vAt;
flat in vec3 vShape;
uniform vec3 uColor;
uniform float uStrength;
out vec4 outColor;
void main() {
  float d = length(vec2(max(0.0, abs(vAt.x) - vShape.x), vAt.y));
  // Lines thinner than a pixel fade instead of breaking up.
  float alpha = clamp(vShape.y + 0.5 - d, 0.0, 1.0) * min(1.0, 2.0 * vShape.y) * uStrength;
  outColor = vec4(uColor * vShape.z * alpha, alpha);
}
`;

const LETTER_SHAPE = /* glsl */ `
uniform vec3 uBox;             // left and bottom of a letter's picture from its pen point, and its size, in letter heights
uniform vec2 uCellUv;          // size of a letter's picture in the atlas
`;

/** Names that lie on the planet: every letter has its own place and direction. */
export const NAME_VERTEX = /* glsl */ `
${PLACEMENT}
${LETTER_SHAPE}
in vec3 position;              // corner, 0 to 1
in vec3 center, along, up;     // place of the letter, and one letter height along and above the text
in vec2 cell;                  // the letter in the atlas
in vec4 look;                  // colour and strength
in vec4 info;                  // letter height in radians, kind of name, half the letter's width, letter height of the state's nation
in vec3 mid;                   // middle of the whole name
uniform vec2 uSize[5];         // for each kind: how much smaller it is drawn, and its largest letter height in screen pixels
uniform vec2 uRange[5];        // letter heights in screen pixels between which each kind shows
uniform vec2 uHandover;        // a nation's name makes way for its states' from this letter height, or this many pixels per radian
uniform float uLeast;          // large names are not drawn with letters smaller than this on screen
uniform float uShow[5];
uniform float uPxPerRad;
uniform float uHalo;
out vec2 vUv;
out vec4 vLook;
flat out float vHalo;          // strength of the soft edge around letters
// Coming closer, the name of a nation makes way for those of its states.
bool nationGone(float size) {
  return size * uPxPerRad >= uHandover.x || uPxPerRad >= uHandover.y;
}
void main() {
  int kind = int(info.y);
  float px = info.x * uPxPerRad;
  // Large names are drawn smaller around their middle; small ones keep their size so that they can be read.
  // MapNames.eachLetter works out the same sizes and places.
  float k = max(min(uSize[kind].x, uSize[kind].y / px), min(1.0, uLeast / px));
  vec3 place = normalize(mix(mid, center, k));
  vec3 at = toScreen(place);
  float alpha = look.a * uShow[kind] * step(uRange[kind].x, px) * step(px, uRange[kind].y);
  // A clean switch, so that no zoom shows both, or names that are half there.
  if (kind == 0 && nationGone(info.x)) alpha = 0.0;
  if (kind == 1 && !nationGone(info.w)) alpha = 0.0;
  if (uProjection == 0) alpha *= smoothstep(0.03, 0.2, at.z);
  if (alpha < 0.004 || at.z <= 0.0) {
    gl_Position = HIDDEN;
    return;
  }
  vec2 em = uBox.xy + position.xy * uBox.z - vec2(info.z, 0.0);
  vUv = cell + position.xy * uCellUv;
  // Names of nations and states need a crisp edge. A nation's large letters are drawn lighter, but its small
  // ones keep a firmer edge and more colour, so that they can still be read.
  float small = 1.0 - smoothstep(10.0, 16.0, k * px);
  vLook = vec4(look.rgb, kind == 0 ? alpha * (1.0 + 0.14 * small) : alpha);
  vHalo = kind == 0 ? 0.9 + 0.25 * small : kind == 1 ? 1.15 : uHalo;
  gl_Position = toClip(toScreenNear(place, (along * em.x + up * em.y) * k).xy);
}
`;

/** City names and marks: always the same size on the screen. */
export const LABEL_VERTEX = /* glsl */ `
${PLACEMENT}
${LETTER_SHAPE}
in vec3 position;
in vec3 center;                // place of the city
in vec3 pen;                   // where the letter starts, in screen pixels from the city, and the letter height
in vec2 cell;
in vec4 look;
uniform float uPx;
out vec2 vUv;
out vec4 vLook;
flat out float vHalo;
void main() {
  vHalo = 1.0;
  vec3 at = toScreen(center);
  if (at.z <= 0.0) {
    gl_Position = HIDDEN;
    return;
  }
  // Whole pixels keep small letters sharp.
  vec2 px = floor(at.xy) + floor(pen.xy * uPx) + (uBox.xy + position.xy * uBox.z) * pen.z * uPx;
  vUv = cell + position.xy * uCellUv;
  vLook = look;
  gl_Position = toClip(px);
}
`;

export const LETTER_FRAGMENT = /* glsl */ `
precision highp float;
uniform sampler2D uAtlas;      // 0.5 on the edge of a letter, more inside
in vec2 vUv;
in vec4 vLook;
flat in float vHalo;
out vec4 outColor;
void main() {
  float d = texture(uAtlas, vUv).r;
  float w = max(fwidth(d) * 0.75, 0.004);
  float ink = smoothstep(0.5 - w, 0.5 + w, d);
  float light = dot(vLook.rgb, vec3(0.3, 0.6, 0.1));
  float halo = smoothstep(0.5 - min(0.42, 4.2 * w + 0.06), 0.5, d) * vHalo * (light > 0.5 ? 0.85 : 0.45);
  float alpha = max(ink, halo) * vLook.a;
  vec3 color = mix(vec3(light > 0.5 ? 0.03 : 0.97), vLook.rgb, ink);
  outColor = vec4(color * alpha, alpha);
}
`;
