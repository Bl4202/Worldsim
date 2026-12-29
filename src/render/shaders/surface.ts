import { COMMON } from './common.ts';

export const FULLSCREEN_VERTEX = /* glsl */ `
in vec3 position;
void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

/** Draws the planet's surface for every pixel, on the globe or on a flat map. */
export const SURFACE_FRAGMENT = /* glsl */ `
${COMMON}
uniform int uProjection;       // 0 globe, 1 equirectangular, 2 Miller, 3 equal-area
uniform vec2 uViewSize;        // device pixels
uniform vec3 uEye, uRight, uUp;
uniform float uDistance;       // camera to planet centre, in radii
uniform float uTan;            // tangent of half the opening angle
uniform vec2 uPlaneCenter;     // flat maps: middle of the view, in radii
uniform float uPlanePerPx;     // flat maps: radii per device pixel
uniform float uPlaneKx, uPlaneYMax;
uniform float uRadiusKm;

uniform vec2 uGrid;            // cells of the world grid
uniform sampler2D uHeight;     // km
uniform sampler2D uGround;
uniform usampler2D uCells;     // plate * 2 + land
uniform sampler2D uAtlasRamp, uNaturalRamp;

uniform int uMode;             // 0 natural, 1 elevation, 2 plates
uniform float uRelief;         // 0 to 1
uniform float uPlateLines;     // 0 to 1
uniform float uSunlight;       // 0 to 1
uniform vec3 uSun;             // direction of the sun
uniform vec3 uSky;
uniform vec4 uGuides;          // equator, tropics, polar circles, grid
uniform float uTilt;           // radians
uniform float uGridStep;       // degrees
uniform vec3 uPlates[32];      // rotation axis times speed
uniform vec3 uPlateCenters[32];
uniform vec3 uPlateColors[32];
uniform float uLineWidth;      // 1 on the map, more in small pictures

out vec4 outColor;

float flatLat(float y) {
  if (uProjection == 1) return y;
  if (uProjection == 2) return 2.5 * (atan(exp(0.8 * y)) - PI / 4.0);
  return asin(clamp(y * 0.8660254038, -1.0, 1.0));
}

// Turns each layer of noise, so no direction stands out.
const mat3 TURN = mat3(0.0, 0.8, 0.6, -0.8, 0.36, -0.48, -0.6, -0.48, 0.64);

vec2 toUv(vec3 p) {
  return vec2(atan(p.z, -p.x) / TAU, atan(length(p.xz), -p.y) / PI);
}

float rampPos(float km) {
  return km > 0.0 ? 0.5 + 0.5 * sqrt(min(1.0, km / 9.0)) : 0.5 - 0.5 * sqrt(min(1.0, -km / 11.0));
}

// ---- smooth areas from numbered cells ------------------------------------------------------------
// Each of the 9 nearest cells votes with a soft weight. Coasts and borders run where two votes are
// equal, so they stay smooth and sharp at any zoom.
uint gIds[9];
vec3 gVotes[9];                // weight, and how it changes per cell in x and y

void gatherCells(vec2 st) {
  vec2 base = floor(st);
  vec2 f = st - base - 0.5;
  vec3 wx = vec3(0.5 * (0.5 - f.x) * (0.5 - f.x), 0.75 - f.x * f.x, 0.5 * (0.5 + f.x) * (0.5 + f.x));
  vec3 wy = vec3(0.5 * (0.5 - f.y) * (0.5 - f.y), 0.75 - f.y * f.y, 0.5 * (0.5 + f.y) * (0.5 + f.y));
  vec3 dx = vec3(f.x - 0.5, -2.0 * f.x, f.x + 0.5);
  vec3 dy = vec3(f.y - 0.5, -2.0 * f.y, f.y + 0.5);
  ivec2 size = ivec2(uGrid);
  ivec2 b = ivec2(base);
  for (int j = 0; j < 3; j++) {
    int y = clamp(b.y + j - 1, 0, size.y - 1);
    for (int i = 0; i < 3; i++) {
      int x = (b.x + i - 1 + size.x * 2) % size.x;
      int n = j * 3 + i;
      gIds[n] = texelFetch(uCells, ivec2(x, y), 0).r;
      gVotes[n] = vec3(wx[i] * wy[j], dx[i] * wy[j], wx[i] * dy[j]);
    }
  }
}

// Distance in pixels to the line where a vote difference is zero.
float edgePx(vec3 vote, mat2 cellsPerPx) {
  vec2 g = vote.yz * cellsPerPx;
  return vote.x / max(length(g), 1e-6);
}

// ---- relief ---------------------------------------------------------------------------------------
vec4 cubic(float t) {
  float s = 1.0 - t;
  return vec4(s * s * s, 3.0 * t * t * t - 6.0 * t * t + 4.0, 3.0 * s * s * s - 6.0 * s * s + 4.0, t * t * t) / 6.0;
}
vec4 cubicSlope(float t) {
  float s = 1.0 - t;
  return vec4(-s * s, 3.0 * t * t - 4.0 * t, -3.0 * s * s + 4.0 * s, t * t) * 0.5;
}
// Slope in km of height per cell.
vec2 smoothSlope(vec2 st) {
  vec2 p = st - 0.5;
  vec2 b = floor(p);
  vec2 f = p - b;
  vec4 wx = cubic(f.x), wy = cubic(f.y), sx = cubicSlope(f.x), sy = cubicSlope(f.y);
  ivec2 size = ivec2(uGrid);
  vec2 slope = vec2(0.0);
  for (int j = 0; j < 4; j++) {
    int y = clamp(int(b.y) + j - 1, 0, size.y - 1);
    for (int i = 0; i < 4; i++) {
      int x = (int(b.x) + i - 1 + size.x * 2) % size.x;
      float h = texelFetch(uHeight, ivec2(x, y), 0).r;
      slope += h * vec2(sx[i] * wy[j], wx[i] * sy[j]);
    }
  }
  return slope;
}

float guideLine(float value, float at, float perPx, float width) {
  return 1.0 - smoothstep(width - 0.5, width + 0.5, abs(value - at) / perPx);
}

void main() {
  vec2 px = gl_FragCoord.xy - 0.5 * uViewSize;
  vec3 p;
  vec3 toEye = vec3(0.0);
  float cover = 1.0;
  float missDistance = 0.0;
  vec2 uv;

  if (uProjection == 0) {
    vec2 s = px / (0.5 * uViewSize.y) * uTan;
    vec3 rd = normalize(-uEye + uRight * s.x + uUp * s.y);
    float b = -uDistance * dot(uEye, rd);
    vec3 nearest = uEye * uDistance + rd * b;
    float miss = length(nearest);
    float pxSize = uTan * 2.0 / uViewSize.y * b;
    cover = clamp((1.0 - miss) / pxSize + 0.5, 0.0, 1.0);
    missDistance = miss - 1.0;
    // Outside the globe, use the closest point of its edge, so slopes stay smooth there.
    p = miss < 1.0 ? uEye * uDistance + rd * (b - sqrt(max(0.0, 1.0 - miss * miss))) : nearest / miss;
    toEye = -rd;
    uv = toUv(p);
  } else {
    vec2 m = uPlaneCenter + px * uPlanePerPx;
    cover = clamp((uPlaneYMax - abs(m.y)) / uPlanePerPx + 0.5, 0.0, 1.0);
    float lat = flatLat(clamp(m.y, -uPlaneYMax, uPlaneYMax));
    float phi = m.x / uPlaneKx + PI;
    p = vec3(-cos(phi) * cos(lat), sin(lat), sin(phi) * cos(lat));
    uv = vec2(phi / TAU, lat / PI + 0.5);
  }

  vec2 dx = dFdx(uv), dy = dFdy(uv);
  dx.x -= round(dx.x);
  dy.x -= round(dy.x);
  mat2 cellsPerPx = mat2(dx * uGrid, dy * uGrid);
  float cosLat = max(0.02, length(p.xz));
  // Pixels per grid cell, measured north to south, where cells do not shrink.
  float zoom = 1.0 / max(1e-6, length(vec2(dx.y, dy.y)) * uGrid.y);
  float fine = smoothstep(1.5, 5.0, zoom);

  // Close up, coasts and borders wander a little inside their cell instead of following the grid.
  vec2 at = uv;
  if (fine > 0.0) {
    float cell = PI / uGrid.y;
    vec3 q = p / cell * 0.45;
    vec3 w = noiseVec(q, 11u) * 0.55 + noiseVec(q * 2.1, 12u) * 0.3;
    if (zoom > 6.0) w += noiseVec(q * 4.4, 13u) * 0.16 * smoothstep(6.0, 12.0, zoom);
    if (zoom > 14.0) w += noiseVec(q * 9.1, 14u) * 0.08 * smoothstep(14.0, 28.0, zoom);
    vec2 moved = toUv(normalize(p + w * cell * 0.75 * fine));
    vec2 shift = moved - uv;
    shift.x -= round(shift.x);
    at += shift;
  }
  vec2 st = vec2(fract(at.x), at.y) * uGrid;

  gatherCells(st);
  vec3 landVote = vec3(-0.5, 0.0, 0.0);
  for (int i = 0; i < 9; i++) if ((gIds[i] & 1u) == 1u) landVote += gVotes[i];
  float coastPx = edgePx(landVote, cellsPerPx);
  float land = clamp(coastPx + 0.5, 0.0, 1.0);

  float km = textureGrad(uHeight, at, dx, dy).r;
  float landKm = max(km, 0.004);
  float seaKm = min(km, -0.004);

  // ---- colour -------------------------------------------------------------------------------------
  vec3 ground, sea;
  float trees = 0.0;
  if (uMode == 0) {
    vec4 g = textureGrad(uGround, at, dx, dy);
    ground = g.rgb;
    trees = g.a;
    sea = texture(uNaturalRamp, vec2(rampPos(seaKm), 0.5)).rgb;
  } else {
    ground = texture(uAtlasRamp, vec2(rampPos(landKm), 0.5)).rgb;
    sea = texture(uAtlasRamp, vec2(rampPos(seaKm), 0.5)).rgb;
  }

  // ---- plates -------------------------------------------------------------------------------------
  uint plate = 999u, other = 999u;
  vec3 best = vec3(0.0), second = vec3(0.0);
  if (uMode == 2 || uPlateLines > 0.0) {
    for (int i = 0; i < 9; i++) {
      uint id = gIds[i] >> 1;
      if (id == plate || id == other) continue;
      vec3 sum = vec3(0.0);
      for (int k = 0; k < 9; k++) if ((gIds[k] >> 1) == id) sum += gVotes[k];
      if (sum.x > best.x) {
        second = best;
        other = plate;
        best = sum;
        plate = id;
      } else if (sum.x > second.x) {
        second = sum;
        other = id;
      }
    }
    if (uMode == 2) {
      vec3 c = uPlateColors[plate & 31u];
      ground = mix(c, ground, 0.12);
      sea = mix(c * 0.62, sea, 0.3);
    }
  }

  // ---- relief shading -----------------------------------------------------------------------------
  vec3 east = normalize(vec3(p.z, 0.0, -p.x) + vec3(0.0, 0.0, 1e-9));
  vec3 north = cross(p, east);
  float cellKm = PI * uRadiusKm / uGrid.y;
  float lod = max(0.0, -log2(max(zoom, 1e-4)));
  float d = exp2(lod);
  vec2 cellUv = d / uGrid;
  vec2 coarse = vec2(
    textureLod(uHeight, at + vec2(cellUv.x, 0.0), lod).r - textureLod(uHeight, at - vec2(cellUv.x, 0.0), lod).r,
    textureLod(uHeight, at + vec2(0.0, cellUv.y), lod).r - textureLod(uHeight, at - vec2(0.0, cellUv.y), lod).r) / (2.0 * d);
  vec2 slope = coarse;
  if (fine > 0.0) slope = mix(coarse, smoothSlope(st), fine);
  slope /= cellKm * vec2(cosLat, 1.0);
  float steep = length(slope);

  // Close up, add ridges and valleys finer than the grid, stronger where the land is rough.
  float rough = clamp(steep * 26.0 + landKm * 0.12, 0.0, 1.0) * land;
  if (fine > 0.0 && rough > 0.02) {
    vec3 q = p * uRadiusKm / 34.0;
    mat3 turned = mat3(1.0);
    vec3 add = vec3(0.0);
    float amp = 1.0, weight = 1.0;
    for (int o = 0; o < 6; o++) {
      float show = smoothstep(2.0, 5.0, zoom * 3.4 * exp2(float(-o)));
      if (show <= 0.0) break;
      vec4 n = noiseGrad(q, uint(20 + o));
      add += (-sign(n.x) * n.yzw) * turned * amp * weight * show;
      weight = clamp(1.25 - abs(n.x) * 2.6, 0.15, 1.0);
      amp *= 0.74;
      q = TURN * q * 2.03 + 11.3;
      turned = TURN * turned;
    }
    slope += vec2(dot(add, east), dot(add, north)) * 0.024 * rough * fine;
  }

  float strength = mix(8.5, 12.0, fine) * uRelief;
  vec3 normal = normalize(vec3(-slope * strength, 1.0));
  const vec3 LIGHT = normalize(vec3(-0.62, 0.62, 0.95));
  float shade = dot(normal, LIGHT) / LIGHT.z;
  shade = mix(shade, 1.0, 0.12);
  // Valleys a little darker and ridges a little lighter than their surroundings.
  float around = textureLod(uHeight, at, 4.0 + lod).r;
  float lift = clamp((km - around) * 0.32, -0.28, 0.22) * uRelief;
  float landLight = clamp(shade, 0.32, 1.5) * (1.0 + lift);
  float seaLight = mix(1.0, clamp(shade, 0.6, 1.35), 0.55) * (1.0 + lift * 0.35);

  if (uMode == 0 && fine > 0.0) {
    // Tree cover and ground texture that only shows close up.
    vec3 q = p * uRadiusKm / 5.0;
    float speck = noiseVec(q, 31u).x * 0.5 + noiseVec(q * 2.3, 32u).y * 0.35;
    ground *= 1.0 + speck * fine * mix(0.10, 0.20, trees);
  }

  vec3 landColor = ground * landLight;
  vec3 seaColor = sea * seaLight;
  vec3 color = mix(seaColor, landColor, land);
  // Bright snow keeps its shape instead of burning out to white.
  color = min(color, 0.78 + 0.22 * (1.0 - exp(-3.2 * (max(color, 0.78) - 0.78))));

  if (uMode != 0) {
    float coast = 1.0 - smoothstep(0.35, 1.35, abs(coastPx));
    color = mix(color, vec3(0.13, 0.17, 0.20), coast * 0.75);
  }

  // ---- plate boundaries ---------------------------------------------------------------------------
  if (uPlateLines > 0.0 && second.x > 0.0) {
    vec3 vote = best - second;
    float line = 1.0 - smoothstep(0.9, 1.9, edgePx(vote, cellsPerPx) / uLineWidth);
    if (line > 0.0) {
      // The same rule as boundaryKind in src/mapbuild/plates.ts.
      uint a = plate & 31u, b = other & 31u;
      float closing = dot(cross(uPlates[a] - uPlates[b], p), normalize(uPlateCenters[b] - uPlateCenters[a]));
      vec3 c = closing > 0.01 ? vec3(1.0, 0.36, 0.30) : closing < -0.01 ? vec3(0.30, 0.70, 1.0) : vec3(1.0, 0.79, 0.30);
      color = mix(color, c, line * uPlateLines);
    }
  }

  // ---- guidelines ---------------------------------------------------------------------------------
  float lat = asin(clamp(p.y, -1.0, 1.0));
  float latPerPx = max(1e-7, length(vec2(dx.y, dy.y)) * PI);
  if (uGuides.w > 0.0) {
    float stepRad = radians(uGridStep);
    float latLine = abs(fract(lat / stepRad + 0.5) - 0.5) * stepRad / latPerPx;
    float lonPerPx = max(1e-7, length(vec2(dx.x, dy.x)) * TAU);
    float lonLine = abs(fract(uv.x * TAU / stepRad + 0.5) - 0.5) * stepRad / lonPerPx;
    lonLine += step(PI / 2.0 - stepRad * 0.5, abs(lat)) * 9.0;
    color = mix(color, vec3(1.0), 0.34 * (1.0 - smoothstep(0.3, 1.2, min(latLine, lonLine))));
  }
  if (uGuides.x > 0.0) color = mix(color, vec3(1.0, 0.86, 0.42), 0.85 * guideLine(lat, 0.0, latPerPx, 1.2));
  if (uGuides.y > 0.0) color = mix(color, vec3(1.0, 0.62, 0.36), 0.8 * guideLine(abs(lat), uTilt, latPerPx, 1.0));
  if (uGuides.z > 0.0) color = mix(color, vec3(0.62, 0.86, 1.0), 0.8 * guideLine(abs(lat), PI / 2.0 - uTilt, latPerPx, 1.0));

  // ---- sunlight and air ---------------------------------------------------------------------------
  float sunHeight = dot(p, uSun);
  float day = smoothstep(-0.12, 0.22, sunHeight);
  if (uProjection == 0 && uMode == 0 && uSunlight > 0.0) {
    vec3 h = normalize(uSun + toEye);
    float glint = pow(max(0.0, dot(p, h)), 60.0) * (1.0 - land) * day * uSunlight;
    color += vec3(1.0, 0.95, 0.85) * glint * 0.28;
  }
  // Flat maps are for reading, so their night stays light enough to see the land.
  float night = uProjection == 0 ? 0.075 : 0.38;
  color *= mix(1.0, mix(night, 1.0, day), uSunlight);
  color += vec3(0.42, 0.20, 0.08) * uSunlight * 0.16 * day * (1.0 - smoothstep(0.0, 0.32, sunHeight));

  if (uProjection == 0) {
    float lit = mix(1.0, smoothstep(-0.25, 0.2, sunHeight), uSunlight);
    float rim = 1.0 - max(0.0, dot(p, toEye));
    float haze = (0.10 * rim + 0.62 * pow(rim, 5.0)) * lit * smoothstep(1.05, 1.6, uDistance);
    color = mix(color, uSky, clamp(haze, 0.0, 1.0));
    float glow = exp(-max(0.0, missDistance) / 0.016) * 0.55 * lit;
    outColor = vec4(mix(uSky * glow, color, cover), max(cover, glow * 0.6));
  } else {
    outColor = vec4(mix(vec3(0.043, 0.047, 0.055), color, cover), 1.0);
  }
}
`;

export const STARS_VERTEX = /* glsl */ `
precision highp float;
in vec3 position;
in vec4 star;                  // colour, size
uniform vec3 uEye, uRight, uUp;
uniform float uTan, uAspect, uLimb, uPixelRatio;
out vec3 vColor;
void main() {
  float forward = -dot(position, uEye);
  bool hidden = forward <= 0.05 || forward > uLimb;
  vec2 at = vec2(dot(position, uRight) / uAspect, dot(position, uUp)) / (forward * uTan);
  gl_Position = hidden ? vec4(2.0, 2.0, 2.0, 1.0) : vec4(at, 0.0, 1.0);
  gl_PointSize = star.w * uPixelRatio;
  vColor = star.rgb;
}
`;

export const STARS_FRAGMENT = /* glsl */ `
precision highp float;
in vec3 vColor;
out vec4 outColor;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  outColor = vec4(vColor * (1.0 - smoothstep(0.35, 1.0, d)), 0.0);
}
`;
