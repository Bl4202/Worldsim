/** GLSL shared by everything drawn on the map. */
export const COMMON = /* glsl */ `
precision highp float;
precision highp int;
precision highp sampler2D;
precision highp usampler2D;

const float PI = 3.14159265358979;
const float TAU = 6.28318530717959;

// ---- noise ----------------------------------------------------------------------------------------
uint hash3(ivec3 q, uint seed) {
  uint h = uint(q.x) * 0x8da6b343u ^ uint(q.y) * 0xd8163841u ^ uint(q.z) * 0xcb1ab31fu ^ seed * 0x165667b1u;
  h = (h ^ (h >> 15)) * 0x2c1b3c6du;
  h = (h ^ (h >> 12)) * 0x297a2d39u;
  return h ^ (h >> 15);
}
vec3 hashVec(ivec3 q, uint seed) {
  uint h = hash3(q, seed);
  return vec3(h & 1023u, (h >> 10) & 1023u, (h >> 20) & 1023u) / 511.5 - 1.0;
}
vec3 noiseVec(vec3 p, uint seed) {
  ivec3 i = ivec3(floor(p));
  vec3 f = fract(p);
  vec3 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  return mix(
    mix(mix(hashVec(i, seed), hashVec(i + ivec3(1, 0, 0), seed), u.x),
        mix(hashVec(i + ivec3(0, 1, 0), seed), hashVec(i + ivec3(1, 1, 0), seed), u.x), u.y),
    mix(mix(hashVec(i + ivec3(0, 0, 1), seed), hashVec(i + ivec3(1, 0, 1), seed), u.x),
        mix(hashVec(i + ivec3(0, 1, 1), seed), hashVec(i + ivec3(1, 1, 1), seed), u.x), u.y),
    u.z);
}
// Ridge noise without a visible grid. Value in x, gradient in yzw.
vec4 noiseGrad(vec3 p, uint seed) {
  ivec3 i = ivec3(floor(p));
  vec3 f = fract(p);
  vec3 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  vec3 du = 30.0 * f * f * (f * (f - 2.0) + 1.0);
  vec3 ga = hashVec(i, seed), gb = hashVec(i + ivec3(1, 0, 0), seed);
  vec3 gc = hashVec(i + ivec3(0, 1, 0), seed), gd = hashVec(i + ivec3(1, 1, 0), seed);
  vec3 ge = hashVec(i + ivec3(0, 0, 1), seed), gf = hashVec(i + ivec3(1, 0, 1), seed);
  vec3 gg = hashVec(i + ivec3(0, 1, 1), seed), gh = hashVec(i + ivec3(1, 1, 1), seed);
  float a = dot(ga, f), b = dot(gb, f - vec3(1, 0, 0)), c = dot(gc, f - vec3(0, 1, 0)), d = dot(gd, f - vec3(1, 1, 0));
  float e = dot(ge, f - vec3(0, 0, 1)), g = dot(gf, f - vec3(1, 0, 1)), h = dot(gg, f - vec3(0, 1, 1)), k = dot(gh, f - vec3(1, 1, 1));
  float xy = a - b - c + d, yz = a - c - e + h, zx = a - b - e + g, xyz = -a + b + c - d + e - g - h + k;
  float v = a + u.x * (b - a) + u.y * (c - a) + u.z * (e - a) + u.x * u.y * xy + u.y * u.z * yz + u.z * u.x * zx + u.x * u.y * u.z * xyz;
  vec3 grad = ga + u.x * (gb - ga) + u.y * (gc - ga) + u.z * (ge - ga) + u.x * u.y * (ga - gb - gc + gd)
    + u.y * u.z * (ga - gc - ge + gg) + u.z * u.x * (ga - gb - ge + gf) + u.x * u.y * u.z * (-ga + gb + gc - gd + ge - gf - gg + gh)
    + du * (vec3(b - a, c - a, e - a) + u.yzx * vec3(xy, yz, zx) + u.zxy * vec3(zx, xy, yz) + u.yzx * u.zxy * xyz);
  return vec4(v, grad);
}
`;

/** Where places on the planet land on the screen, for everything drawn on top of the surface. */
export const PLACEMENT = /* glsl */ `
precision highp float;
precision highp int;
uniform int uProjection;       // 0 globe, 1 equirectangular, 2 Miller, 3 equal-area
uniform vec2 uViewSize;        // device pixels
uniform vec3 uEye, uRight, uUp;
uniform float uDistance, uTan;
uniform vec2 uPlaneCenter;
uniform float uPlanePerPx, uPlaneKx;

// Device pixels from the middle of the view. z is above 0 where the place can be seen.
vec3 toScreen(vec3 p) {
  if (uProjection == 0) {
    float facing = dot(p, uEye);
    float scale = 0.5 * uViewSize.y / (uTan * (uDistance - facing));
    return vec3(dot(p, uRight) * scale, dot(p, uUp) * scale, facing - 1.0 / uDistance);
  }
  float lat = asin(clamp(p.y, -1.0, 1.0));
  float dLon = atan(p.z, -p.x) - 3.14159265358979 - uPlaneCenter.x / uPlaneKx;
  dLon -= 6.28318530717959 * round(dLon / 6.28318530717959);
  float y = uProjection == 1 ? lat : uProjection == 2 ? 1.25 * log(tan(0.7853981633974 + 0.4 * lat)) : sin(lat) * 1.1547005383793;
  return vec3(dLon * uPlaneKx, y - uPlaneCenter.y, uPlanePerPx) / uPlanePerPx;
}

// The same for a point a little way from a place, given as a 3D offset in radians.
vec3 toScreenNear(vec3 p, vec3 offset) {
  if (uProjection == 0) return toScreen(normalize(p + offset));
  float cosLat = max(0.02, length(p.xz));
  vec3 east = vec3(p.z, 0.0, -p.x) / cosLat;
  float lat = asin(clamp(p.y, -1.0, 1.0));
  float stretch = uProjection == 1 ? 1.0 : uProjection == 2 ? 1.0 / cos(0.8 * lat) : cosLat * 1.1547005383793;
  vec3 at = toScreen(p);
  at.xy += vec2(dot(offset, east) / cosLat * uPlaneKx, dot(offset, cross(p, east)) * stretch) / uPlanePerPx;
  return at;
}

vec4 toClip(vec2 px) { return vec4(px / (0.5 * uViewSize), 0.0, 1.0); }
const vec4 HIDDEN = vec4(2.0, 2.0, 2.0, 1.0);
`;

/** Sunlight on things that lie on the surface, matching the surface itself. */
export const DAYLIGHT = /* glsl */ `
uniform vec3 uSun;
uniform float uSunlight;
float daylight(vec3 p) {
  float day = smoothstep(-0.12, 0.22, dot(p, uSun));
  return mix(1.0, mix(uProjection == 0 ? 0.075 : 0.38, 1.0, day), uSunlight);
}
`;
