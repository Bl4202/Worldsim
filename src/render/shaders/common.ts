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
