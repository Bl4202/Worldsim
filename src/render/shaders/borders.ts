/** Measures how far every place is from the nearest national border, by passing the nearest border along. */
const SHARED = /* glsl */ `
precision highp float;
precision highp int;
precision highp usampler2D;
uniform ivec2 uGrid;           // cells of the world grid; these pictures are half as large
uniform float uCellKm;
// Places are kept in sixteenths of a cell. y = 65535 means no border is known.
const float FINE = 16.0;
float kmTo(uvec2 border, vec2 at) {
  if (border.y == 65535u) return 1e9;
  vec2 d = vec2(border) / FINE - at;
  d.x -= round(d.x / float(uGrid.x)) * float(uGrid.x);
  return length(d * vec2(sin(3.14159265 * at.y / float(uGrid.y)), 1.0)) * uCellKm;
}
`;

export const FIND_BORDERS = /* glsl */ `
${SHARED}
uniform usampler2D uCells, uOwners;
uniform uint uLand;
out uvec2 outBorder;
uint nationAt(ivec2 cell) {
  uint p = texelFetch(uCells, ivec2(cell.x % uGrid.x, min(cell.y, uGrid.y - 1)), 0).r;
  return p < uLand ? texelFetch(uOwners, ivec2(p & 255u, p >> 8), 0).g : 0xffffffu;
}
void main() {
  ivec2 corner = ivec2(gl_FragCoord.xy) * 2;
  vec2 sum = vec2(0.0);
  float n = 0.0;
  for (int k = 0; k < 4; k++) {
    ivec2 cell = corner + ivec2(k & 1, k >> 1);
    uint here = nationAt(cell), right = nationAt(cell + ivec2(1, 0)), above = nationAt(cell + ivec2(0, 1));
    if (here == 0xffffffu) continue;
    if (right != 0xffffffu && right != here) { sum += vec2(cell) + vec2(1.0, 0.5); n += 1.0; }
    if (above != 0xffffffu && above != here) { sum += vec2(cell) + vec2(0.5, 1.0); n += 1.0; }
  }
  outBorder = n > 0.0 ? uvec2(sum / n * FINE) : uvec2(65535u);
}
`;

export const SPREAD_BORDERS = /* glsl */ `
${SHARED}
uniform usampler2D uKnown;
uniform int uStep;
out uvec2 outBorder;
void main() {
  ivec2 size = uGrid / 2;
  ivec2 here = ivec2(gl_FragCoord.xy);
  vec2 at = gl_FragCoord.xy * 2.0;
  uvec2 best = uvec2(65535u);
  float bestKm = 1e9;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      ivec2 from = here + ivec2(x, y) * uStep;
      if (from.y < 0 || from.y >= size.y) continue;
      uvec2 border = texelFetch(uKnown, ivec2((from.x + size.x) % size.x, from.y), 0).rg;
      float km = kmTo(border, at);
      if (km < bestKm) {
        bestKm = km;
        best = border;
      }
    }
  }
  outBorder = best;
}
`;

export const BORDER_DISTANCE = /* glsl */ `
${SHARED}
uniform usampler2D uKnown;
out vec4 outKm;
void main() {
  outKm = vec4(min(2000.0, kmTo(texelFetch(uKnown, ivec2(gl_FragCoord.xy), 0).rg, gl_FragCoord.xy * 2.0)), 0.0, 0.0, 1.0);
}
`;
