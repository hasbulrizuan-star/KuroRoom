import { Adjustments, CustomLut, MaskLayer } from './types';
import { buildToneCurveLUT, HSL_BANDS } from './toneMath';
import { getFilmProfile } from './profiles';

const VERT_SRC = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aPos;
out vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  vUv.y = 1.0 - vUv.y;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

const FRAG_SRC = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outColor;

uniform sampler2D uImage;
uniform sampler2D uCurveTex; // 256x4 (row0: master, row1: r, row2: g, row3: b)
uniform sampler2D uLutTex;   // flattened 3D LUT (size*size x size)
uniform float uLutSize;
uniform float uLutStrength;
uniform int uHasLut;

uniform vec2 uTexelSize;
uniform float uExposureGain;
uniform float uContrast;
uniform float uHighlights;
uniform float uShadows;
uniform float uWhites;
uniform float uBlacks;

uniform float uWarmth;
uniform float uTint;
uniform float uVibrance;
uniform float uSaturation;
uniform int uBW;

// 8-band HSL: x=hue(-1..1), y=sat(-1..1), z=luma(-1..1)
uniform vec3 uHsl[8];

// 3-way grading: rgb tinted offset * strength, w = luma
uniform vec4 uGradeShadows;
uniform vec4 uGradeMidtones;
uniform vec4 uGradeHighlights;
uniform float uGradeBalance;

// Film profile parameters
uniform float uProfileStrength;
uniform vec3 uProfShadowTint;
uniform vec3 uProfHighlightTint;
uniform float uProfContrast;
uniform float uProfSat;
uniform float uProfVibrance;
uniform float uProfWarmth;
uniform float uProfTint;
uniform float uProfShoulder;
uniform float uProfToeLift;
uniform int uProfBW;
uniform float uProfGrain;
uniform float uProfHalation;

// Effects & Detail
uniform float uTexture;
uniform float uClarity;
uniform float uDehaze;
uniform float uGrainAmount;
uniform float uGrainSize;
uniform float uHalation;
uniform float uBloom;
uniform float uBokehAmount;
uniform float uBokehFocusRadius;
uniform float uVignetteAmount;
uniform float uVignetteMidpoint;
uniform float uVignetteFeather;
uniform float uSharpen;
uniform float uNoiseLuma;
uniform float uNoiseColor;
uniform float uLensDistortion;
uniform float uChromaticAberration;

// Geometry
uniform vec4 uCropRect; // x, y, w, h
uniform float uStraightenRad;
uniform int uRotate90;
uniform int uFlipH;
uniform int uFlipV;

// Compare & clip visualization
uniform int uShowOriginal;
uniform float uSplitPos; // -1 disabled, 0..1 vertical split
uniform int uShowClipHigh;
uniform int uShowClipLow;

// Optional mask overlay visualization (single active mask preview)
uniform sampler2D uActiveMaskTex;
uniform int uShowMaskOverlay;
uniform int uActiveMaskInvert;

// Up to 4 active GPU-composited mask layers
uniform int uMaskCount;
uniform sampler2D uMaskTex0;
uniform sampler2D uMaskTex1;
uniform sampler2D uMaskTex2;
uniform sampler2D uMaskTex3;
uniform float uMaskOpacity[4];
uniform int uMaskInvert[4];
uniform vec4 uMaskTone[4];   // exposureGain, contrast, highlights, shadows
uniform vec4 uMaskTone2[4];  // whites, blacks, warmth, tint
uniform vec4 uMaskColor[4];  // vibrance, saturation, texture, clarity
uniform vec2 uMaskDetail[4]; // dehaze, sharpen

vec3 srgbToLinear(vec3 c) {
  vec3 lo = c / 12.92;
  vec3 hi = pow(max(c + 0.055, vec3(0.0)) / 1.055, vec3(2.4));
  return mix(lo, hi, step(vec3(0.04045), c));
}

vec3 linearToSrgb(vec3 c) {
  vec3 v = max(c, vec3(0.0));
  vec3 lo = v * 12.92;
  vec3 hi = 1.055 * pow(max(v, vec3(1e-6)), vec3(1.0 / 2.4)) - 0.055;
  return mix(lo, hi, step(vec3(0.0031308), v));
}

float luma(vec3 c) {
  return dot(c, vec3(0.2126, 0.7152, 0.0722));
}

// Strictly monotonic, C1-smooth, zone-isolated linear-light tone curve
float evalMonotonicLuma(float lIn, float shadowsN, float highlightsN, float blacksN, float whitesN) {
  float l = max(0.0, lIn);

  // Shadows isolated to [0, 0.19] linear
  if (abs(shadowsN) > 0.0001 && l < 0.19) {
    float u = l / 0.19;
    float om = 1.0 - u;
    float k = shadowsN >= 0.0 ? shadowsN * 1.75 : shadowsN * 0.85;
    float uOut = u + k * u * om * om;
    l = max(0.0, uOut) * 0.19;
  }

  // Midtones [0.19, 0.36] remain 100% untouched by Highlights & Shadows

  // Highlights isolated to (0.36, inf) linear
  if (abs(highlightsN) > 0.0001 && l > 0.36) {
    float d = l - 0.36;
    if (highlightsN < 0.0) {
      float rec = -highlightsN;
      l = 0.36 + d / (1.0 + rec * 1.85 * d);
    } else {
      l = 0.36 + d * (1.0 + highlightsN * 1.15 * (d / (d + 0.35)));
    }
  }

  // Blacks isolated to [0, 0.08] linear
  if (abs(blacksN) > 0.0001 && l < 0.08) {
    float u = l / 0.08;
    float om = 1.0 - u;
    float k = blacksN * 0.92;
    float uOut = u + k * u * om * om;
    if (blacksN > 0.0) {
      float toe = blacksN * 0.028;
      uOut = (toe / 0.08) + uOut * (1.0 - toe / 0.08);
    }
    l = max(0.0, uOut) * 0.08;
  }

  // Whites isolated to (0.52, inf) linear
  if (abs(whitesN) > 0.0001 && l > 0.52) {
    float d = l - 0.52;
    if (whitesN < 0.0) {
      float rec = -whitesN;
      l = 0.52 + d / (1.0 + rec * 1.65 * d);
    } else {
      l = 0.52 + d * (1.0 + whitesN * 1.25 * (d / (d + 0.28)));
    }
  }

  return max(0.0, l);
}

vec3 applyMonotonicRGB(vec3 lin, float expGain, float sh, float hi, float bl, float wh, float con) {
  vec3 c = lin * expGain;
  float prePeak = max(c.r, max(c.g, c.b));
  float l = max(1e-6, luma(c));
  float lOut = evalMonotonicLuma(l, sh, hi, bl, wh);
  if (abs(con) > 0.0001) {
    float p = pow(2.0, con * 0.65);
    float ratio = lOut / 0.18;
    lOut = 0.18 * pow(max(1e-6, ratio), p);
  }
  c *= (lOut / l);
  // Only gently desaturate truly clipped HDR channel spikes (max 0.28)
  if (prePeak > 1.0 && lOut > 0.52) {
    float desat = min(0.28, (prePeak - 1.0) * 0.22 * min(1.0, (lOut - 0.52) / 0.45));
    c = mix(c, vec3(lOut), desat);
  }
  return max(c, vec3(0.0));
}

vec3 applyWB(vec3 lin, float w, float t) {
  // Subtle balanced gains preserving luminance
  float rGain = 1.0 + w * 0.34 + t * 0.12;
  float gGain = 1.0 - t * 0.22;
  float bGain = 1.0 - w * 0.34 + t * 0.12;
  vec3 gains = max(vec3(0.25), vec3(rGain, gGain, bGain));
  float norm = luma(gains);
  return lin * (gains / max(0.2, norm));
}

vec3 rgbToHsl(vec3 c) {
  float cMax = max(c.r, max(c.g, c.b));
  float cMin = min(c.r, min(c.g, c.b));
  float delta = cMax - cMin;
  float l = (cMax + cMin) * 0.5;
  float s = 0.0;
  float h = 0.0;
  if (delta > 1e-5) {
    s = l > 0.5 ? delta / (2.0 - cMax - cMin) : delta / (cMax + cMin);
    if (cMax == c.r) h = mod((c.g - c.b) / delta + 6.0, 6.0);
    else if (cMax == c.g) h = (c.b - c.r) / delta + 2.0;
    else h = (c.r - c.g) / delta + 4.0;
    h *= 60.0;
  }
  return vec3(h, s, l);
}

float hue2rgb(float p, float q, float t) {
  if (t < 0.0) t += 1.0;
  if (t > 1.0) t -= 1.0;
  if (t < 1.0/6.0) return p + (q - p) * 6.0 * t;
  if (t < 0.5) return q;
  if (t < 2.0/3.0) return p + (q - p) * (2.0/3.0 - t) * 6.0;
  return p;
}

vec3 hslToRgb(vec3 hsl) {
  float h = mod(hsl.x, 360.0) / 360.0;
  float s = clamp(hsl.y, 0.0, 1.0);
  float l = clamp(hsl.z, 0.0, 1.0);
  if (s < 1e-5) return vec3(l);
  float q = l < 0.5 ? l * (1.0 + s) : l + s - l * s;
  float p = 2.0 * l - q;
  return vec3(
    hue2rgb(p, q, h + 1.0/3.0),
    hue2rgb(p, q, h),
    hue2rgb(p, q, h - 1.0/3.0)
  );
}

float bandWeight(float hue, float center, float width) {
  float d = abs(hue - center);
  d = min(d, 360.0 - d);
  return max(0.0, 1.0 - d / width);
}

vec3 sampleLut3D(vec3 srgb) {
  float s = uLutSize;
  vec3 c = clamp(srgb, 0.0, 1.0) * (s - 1.0);
  float b0 = floor(c.b);
  float b1 = min(s - 1.0, b0 + 1.0);
  float f = c.b - b0;

  vec2 uv0 = vec2((b0 * s + c.r + 0.5) / (s * s), (c.g + 0.5) / s);
  vec2 uv1 = vec2((b1 * s + c.r + 0.5) / (s * s), (c.g + 0.5) / s);
  return mix(texture(uLutTex, uv0).rgb, texture(uLutTex, uv1).rgb, f);
}

vec2 transformUv(vec2 uv) {
  vec2 p = uv - 0.5;
  // Lens distortion
  if (abs(uLensDistortion) > 0.001) {
    float r2 = dot(p, p);
    p *= 1.0 + uLensDistortion * 0.28 * r2;
  }
  // Flip
  if (uFlipH == 1) p.x = -p.x;
  if (uFlipV == 1) p.y = -p.y;
  // Rotate 90 steps
  if (uRotate90 == 1) p = vec2(-p.y, p.x);
  else if (uRotate90 == 2) p = vec2(-p.x, -p.y);
  else if (uRotate90 == 3) p = vec2(p.y, -p.x);
  // Straighten
  if (abs(uStraightenRad) > 0.0001) {
    float cs = cos(-uStraightenRad);
    float sn = sin(-uStraightenRad);
    p = vec2(p.x * cs - p.y * sn, p.x * sn + p.y * cs);
  }
  vec2 cropped = uCropRect.xy + (p + 0.5) * uCropRect.zw;
  return cropped;
}

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

vec3 sampleScene(vec2 uv) {
  if (abs(uChromaticAberration) > 0.001) {
    vec2 dir = (uv - 0.5) * uChromaticAberration * 0.004;
    float r = texture(uImage, uv + dir).r;
    float g = texture(uImage, uv).g;
    float b = texture(uImage, uv - dir).b;
    return vec3(r, g, b);
  }
  return texture(uImage, uv).rgb;
}

vec3 applyLocalMask(vec3 lin, float weight, vec4 mt1, vec4 mt2, vec4 mc, vec2 md) {
  if (weight <= 0.002) return lin;
  vec3 modC = lin;
  modC = applyWB(modC, mt2.z, mt2.w);
  modC = applyMonotonicRGB(modC, mt1.x, mt1.w, mt1.z, mt2.y, mt2.x, mt1.y);
  float l = luma(modC);
  float satF = 1.0 + mc.y + mc.x * (1.0 - min(1.0, length(modC - vec3(l)) * 1.4));
  modC = max(vec3(0.0), mix(vec3(l), modC, max(0.0, satF)));
  // Local dehaze / clarity approximation via soft contrast curve
  float dAmt = md.x * 0.35 + mc.w * 0.18 + mc.z * 0.08;
  if (abs(dAmt) > 0.001) {
    float l2 = max(1e-5, luma(modC));
    float p = pow(2.0, dAmt * 0.65);
    modC *= (0.18 * pow(l2 / 0.18, p)) / l2;
  }
  return mix(lin, max(vec3(0.0), modC), clamp(weight, 0.0, 1.0));
}

void main() {
  vec2 uv = transformUv(vUv);
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) {
    outColor = vec4(0.043, 0.043, 0.047, 1.0);
    return;
  }

  vec3 rawSrgb = sampleScene(uv);

  if (uShowOriginal == 1 || (uSplitPos >= 0.0 && vUv.x < uSplitPos)) {
    outColor = vec4(rawSrgb, 1.0);
    return;
  }

  // Soft Golden-Angle Disc Bokeh (portrait depth-of-field blur)
  vec3 baseSrgb = rawSrgb;
  if (uBokehAmount > 0.01) {
    float distCenter = length(vUv - vec2(0.5, 0.45));
    float blurMask = smoothstep(uBokehFocusRadius, min(1.0, uBokehFocusRadius + 0.35), distCenter);
    if (blurMask > 0.02) {
      vec3 acc = vec3(0.0);
      float wSum = 0.0;
      float rad = blurMask * uBokehAmount * 14.0;
      const float GA = 2.39996323;
      for (int i = 0; i < 16; i++) {
        float fi = float(i) + 0.5;
        float r = sqrt(fi / 16.0) * rad;
        float a = fi * GA;
        vec2 off = vec2(cos(a), sin(a)) * r * uTexelSize;
        vec3 s = texture(uImage, clamp(uv + off, 0.0, 1.0)).rgb;
        float bh = max(0.0, luma(s) - 0.65);
        float wt = 1.0 + bh * bh * 3.0;
        acc += s * wt;
        wSum += wt;
      }
      baseSrgb = mix(rawSrgb, acc / max(1e-4, wSum), blurMask);
    }
  }

  // Neighborhood sample for Texture, Clarity, Sharpen, Halation, Bloom, NR
  vec3 blur1 = (
    texture(uImage, clamp(uv + vec2(uTexelSize.x, 0.0) * 1.5, 0.0, 1.0)).rgb +
    texture(uImage, clamp(uv - vec2(uTexelSize.x, 0.0) * 1.5, 0.0, 1.0)).rgb +
    texture(uImage, clamp(uv + vec2(0.0, uTexelSize.y) * 1.5, 0.0, 1.0)).rgb +
    texture(uImage, clamp(uv - vec2(0.0, uTexelSize.y) * 1.5, 0.0, 1.0)).rgb
  ) * 0.25;

  vec3 blur2 = (
    texture(uImage, clamp(uv + vec2(uTexelSize.x, uTexelSize.y) * 5.0, 0.0, 1.0)).rgb +
    texture(uImage, clamp(uv - vec2(uTexelSize.x, uTexelSize.y) * 5.0, 0.0, 1.0)).rgb +
    texture(uImage, clamp(uv + vec2(-uTexelSize.x, uTexelSize.y) * 5.0, 0.0, 1.0)).rgb +
    texture(uImage, clamp(uv + vec2(uTexelSize.x, -uTexelSize.y) * 5.0, 0.0, 1.0)).rgb
  ) * 0.25;

  // Luminance / Color noise reduction
  if (uNoiseLuma > 0.01 || uNoiseColor > 0.01) {
    float bL = luma(blur1);
    float sL = luma(baseSrgb);
    float nl = mix(sL, bL, uNoiseLuma * 0.45);
    vec3 chroma = baseSrgb - vec3(sL);
    vec3 bChroma = blur1 - vec3(bL);
    baseSrgb = vec3(nl) + mix(chroma, bChroma, uNoiseColor * 0.65);
  }

  // Texture & Sharpen (high-pass)
  vec3 hi1 = baseSrgb - blur1;
  baseSrgb += hi1 * (uTexture * 0.45 + uSharpen * 0.65);

  // Clarity (mid-frequency micro-contrast)
  vec3 hi2 = baseSrgb - blur2;
  baseSrgb += hi2 * (uClarity * 0.35);

  // Dehaze
  if (abs(uDehaze) > 0.001) {
    float d = uDehaze * 0.25;
    baseSrgb = (baseSrgb - 0.12 * d) / max(0.35, 1.0 - 0.25 * d);
  }

  // Convert to Rec.709 linear light
  vec3 lin = srgbToLinear(clamp(baseSrgb, 0.0, 1.0));

  // White balance in linear light
  float totalWarmth = uWarmth + uProfWarmth * uProfileStrength;
  float totalTint = uTint + uProfTint * uProfileStrength;
  lin = applyWB(lin, totalWarmth, totalTint);

  // Strictly monotonic Exposure + Tone pipeline
  float totalContrast = clamp(uContrast + uProfContrast * uProfileStrength, -1.5, 1.5);
  lin = applyMonotonicRGB(lin, uExposureGain, uShadows, uHighlights, uBlacks, uWhites, totalContrast);

  // Apply up to 4 GPU-composited AI/manual mask layers in linear light
  if (uMaskCount > 0) {
    float m0 = texture(uMaskTex0, uv).r;
    if (uMaskInvert[0] == 1) m0 = 1.0 - m0;
    lin = applyLocalMask(lin, m0 * uMaskOpacity[0], uMaskTone[0], uMaskTone2[0], uMaskColor[0], uMaskDetail[0]);
  }
  if (uMaskCount > 1) {
    float m1 = texture(uMaskTex1, uv).r;
    if (uMaskInvert[1] == 1) m1 = 1.0 - m1;
    lin = applyLocalMask(lin, m1 * uMaskOpacity[1], uMaskTone[1], uMaskTone2[1], uMaskColor[1], uMaskDetail[1]);
  }
  if (uMaskCount > 2) {
    float m2 = texture(uMaskTex2, uv).r;
    if (uMaskInvert[2] == 1) m2 = 1.0 - m2;
    lin = applyLocalMask(lin, m2 * uMaskOpacity[2], uMaskTone[2], uMaskTone2[2], uMaskColor[2], uMaskDetail[2]);
  }
  if (uMaskCount > 3) {
    float m3 = texture(uMaskTex3, uv).r;
    if (uMaskInvert[3] == 1) m3 = 1.0 - m3;
    lin = applyLocalMask(lin, m3 * uMaskOpacity[3], uMaskTone[3], uMaskTone2[3], uMaskColor[3], uMaskDetail[3]);
  }

  // Film profile shadow/highlight toning & shoulder/toe
  if (uProfileStrength > 0.001) {
    float lp = luma(lin);
    float sMask = smoothstep(0.35, 0.0, lp);
    float hMask = smoothstep(0.35, 0.95, lp);
    lin += (uProfShadowTint * sMask + uProfHighlightTint * hMask) * uProfileStrength;
    if (uProfToeLift > 0.0001) {
      float lift = uProfToeLift * uProfileStrength;
      lin = lift + lin * (1.0 - lift * 0.5);
    }
    if (uProfShoulder > 0.001 && lp > 0.6) {
      float d = lp - 0.6;
      float comp = 0.6 + d / (1.0 + uProfShoulder * uProfileStrength * d * 0.9);
      lin *= comp / max(1e-5, lp);
    }
  }

  // Halation & Bloom in linear light
  float totalHalation = max(0.0, uHalation + uProfHalation * uProfileStrength);
  if (totalHalation > 0.01 || uBloom > 0.01) {
    float bl = luma(blur2);
    float glowMask = smoothstep(0.62, 1.0, bl);
    if (totalHalation > 0.01) {
      lin += vec3(1.0, 0.24, 0.08) * glowMask * totalHalation * 0.34;
    }
    if (uBloom > 0.01) {
      lin += srgbToLinear(blur2) * glowMask * uBloom * 0.32;
    }
  }

  // Convert to sRGB display space for Tone Curve, HSL, Color Grading, 3D LUT
  vec3 col = clamp(linearToSrgb(lin), 0.0, 1.0);

  // Tone Curve (Master then R/G/B)
  col.r = texture(uCurveTex, vec2(col.r, 0.125)).r;
  col.g = texture(uCurveTex, vec2(col.g, 0.125)).r;
  col.b = texture(uCurveTex, vec2(col.b, 0.125)).r;
  col.r = texture(uCurveTex, vec2(col.r, 0.375)).r;
  col.g = texture(uCurveTex, vec2(col.g, 0.625)).r;
  col.b = texture(uCurveTex, vec2(col.b, 0.875)).r;

  // 8-band HSL
  vec3 hsl = rgbToHsl(col);
  float centers[8] = float[8](0.0, 30.0, 60.0, 120.0, 180.0, 225.0, 275.0, 325.0);
  float hShift = 0.0;
  float sShift = 0.0;
  float lShift = 0.0;
  for (int i = 0; i < 8; i++) {
    float wt = bandWeight(hsl.x, centers[i], 38.0);
    hShift += uHsl[i].x * wt * 28.0;
    sShift += uHsl[i].y * wt * 0.65;
    lShift += uHsl[i].z * wt * 0.28;
  }
  if (abs(hShift) > 0.01 || abs(sShift) > 0.001 || abs(lShift) > 0.001) {
    float sMask = smoothstep(0.03, 0.16, hsl.y);
    hsl.x = mod(hsl.x + hShift * sMask + 360.0, 360.0);
    hsl.y = clamp(hsl.y * (1.0 + sShift), 0.0, 1.0);
    hsl.z = clamp(hsl.z + lShift * sMask, 0.0, 1.0);
    col = hslToRgb(hsl);
  }

  // 3-way Color Grading Wheels
  float lc = luma(col);
  float bal = uGradeBalance * 0.22;
  float gSh = smoothstep(0.55 + bal, 0.0, lc);
  float gHi = smoothstep(0.45 + bal, 1.0, lc);
  float gMid = max(0.0, 1.0 - abs(lc - (0.5 + bal)) * 2.1);
  col += uGradeShadows.rgb * gSh * 0.24 + uGradeMidtones.rgb * gMid * 0.2 + uGradeHighlights.rgb * gHi * 0.24;
  col += vec3(uGradeShadows.w * gSh + uGradeMidtones.w * gMid + uGradeHighlights.w * gHi) * 0.14;

  // Vibrance, Saturation & B&W
  float totalSat = uSaturation + uProfSat * uProfileStrength;
  float totalVib = uVibrance + uProfVibrance * uProfileStrength;
  float curSat = max(col.r, max(col.g, col.b)) - min(col.r, min(col.g, col.b));
  float gray = dot(col, vec3(0.299, 0.587, 0.114));
  if (uBW == 1 || (uProfBW == 1 && uProfileStrength > 0.5)) {
    col = mix(col, vec3(gray), uBW == 1 ? 1.0 : uProfileStrength);
  } else {
    float vibScale = 1.0 + totalVib * (1.0 - curSat) * 0.9;
    float satScale = max(0.0, 1.0 + totalSat);
    col = mix(vec3(gray), col, max(0.0, vibScale * satScale));
  }

  // Custom .cube 3D LUT
  if (uHasLut == 1 && uLutStrength > 0.001) {
    vec3 lutCol = sampleLut3D(col);
    col = mix(col, lutCol, uLutStrength);
  }

  // Film Grain
  float totalGrain = max(0.0, uGrainAmount + uProfGrain * uProfileStrength);
  if (totalGrain > 0.005) {
    float scale = mix(1.0, 0.45, uGrainSize);
    float n = hash12(floor(gl_FragCoord.xy * scale)) - 0.5;
    float midMask = 1.0 - abs(gray - 0.5) * 1.1;
    col += n * totalGrain * 0.11 * max(0.35, midMask);
  }

  // Vignette
  if (abs(uVignetteAmount) > 0.002) {
    float d = length((vUv - 0.5) * vec2(1.0, 1.0));
    float vig = smoothstep(uVignetteMidpoint * 0.72, uVignetteMidpoint * 0.72 + max(0.1, uVignetteFeather * 0.65), d);
    col *= max(0.0, 1.0 + uVignetteAmount * vig * 0.78);
  }

  col = clamp(col, 0.0, 1.0);

  // Clipping indicators
  if (uShowClipHigh == 1 && (col.r > 0.99 || col.g > 0.99 || col.b > 0.99)) {
    col = mix(col, vec3(0.95, 0.22, 0.15), 0.72);
  }
  if (uShowClipLow == 1 && col.r < 0.01 && col.g < 0.01 && col.b < 0.01) {
    col = mix(col, vec3(0.15, 0.45, 0.98), 0.72);
  }

  // Active mask overlay tint (crimson ruby darkroom overlay)
  if (uShowMaskOverlay == 1) {
    float mVal = texture(uActiveMaskTex, uv).r;
    if (uActiveMaskInvert == 1) mVal = 1.0 - mVal;
    col = mix(col, vec3(0.91, 0.36, 0.16), mVal * 0.42);
  }

  // Split-line divider
  if (uSplitPos >= 0.0 && abs(vUv.x - uSplitPos) < 0.002) {
    col = vec3(1.0);
  }

  outColor = vec4(col, 1.0);
}
`;

function wheelToRGB(hueDeg: number, satPct: number): [number, number, number] {
  const rad = (hueDeg * Math.PI) / 180;
  const s = satPct / 100;
  return [
    Math.cos(rad) * s,
    Math.cos(rad - (2 * Math.PI) / 3) * s,
    Math.cos(rad + (2 * Math.PI) / 3) * s,
  ];
}

function compileShader(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const sh = gl.createShader(type);
  if (!sh) throw new Error('Failed to create WebGL shader');
  gl.shaderSource(sh, source);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(sh) || 'unknown';
    gl.deleteShader(sh);
    throw new Error(`Shader compile error: ${log}`);
  }
  return sh;
}

export class WebGLDarkroomRenderer {
  private canvas: HTMLCanvasElement;
  private gl: WebGL2RenderingContext;
  private program: WebGLProgram;
  private vao: WebGLVertexArrayObject;
  private imageTex: WebGLTexture;
  private curveTex: WebGLTexture;
  private lutTex: WebGLTexture;
  private maskTexes: WebGLTexture[];
  private activeMaskTex: WebGLTexture;
  private emptyMaskTex: WebGLTexture;
  private imageWidth = 1;
  private imageHeight = 1;
  private currentLutId: string | null = null;
  private currentLutSize = 1;
  private uniforms: Map<string, WebGLUniformLocation | null> = new Map();

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const gl = canvas.getContext('webgl2', {
      preserveDrawingBuffer: true,
      premultipliedAlpha: false,
      antialias: false,
    });
    if (!gl) {
      throw new Error('WebGL2 is unavailable on this browser.');
    }
    this.gl = gl;

    const vs = compileShader(gl, gl.VERTEX_SHADER, VERT_SRC);
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
    const prog = gl.createProgram();
    if (!prog) throw new Error('Failed to create WebGL2 program');
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      throw new Error(`Program link error: ${gl.getProgramInfoLog(prog)}`);
    }
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    this.program = prog;

    // Full-screen quad
    const vao = gl.createVertexArray();
    if (!vao) throw new Error('Failed to create VAO');
    this.vao = vao;
    gl.bindVertexArray(vao);
    const vbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, 1, -1, 1, 1, -1, 1]),
      gl.STATIC_DRAW
    );
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    this.imageTex = this.createTex(gl.LINEAR);
    this.curveTex = this.createTex(gl.LINEAR);
    this.lutTex = this.createTex(gl.LINEAR);
    this.emptyMaskTex = this.createSolidTex(0);
    this.activeMaskTex = this.createTex(gl.LINEAR);
    this.maskTexes = [
      this.createTex(gl.LINEAR),
      this.createTex(gl.LINEAR),
      this.createTex(gl.LINEAR),
      this.createTex(gl.LINEAR),
    ];

    // Initialize default empty LUT texture
    gl.bindTexture(gl.TEXTURE_2D, this.lutTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
  }

  private createTex(filter: number): WebGLTexture {
    const gl = this.gl;
    const t = gl.createTexture();
    if (!t) throw new Error('Failed to create WebGL texture');
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    return t;
  }

  private createSolidTex(val: number): WebGLTexture {
    const t = this.createTex(this.gl.NEAREST);
    this.gl.bindTexture(this.gl.TEXTURE_2D, t);
    this.gl.texImage2D(
      this.gl.TEXTURE_2D,
      0,
      this.gl.R8,
      1,
      1,
      0,
      this.gl.RED,
      this.gl.UNSIGNED_BYTE,
      new Uint8Array([val])
    );
    return t;
  }

  private u(name: string): WebGLUniformLocation | null {
    if (!this.uniforms.has(name)) {
      this.uniforms.set(name, this.gl.getUniformLocation(this.program, name));
    }
    return this.uniforms.get(name) || null;
  }

  public setImage(source: HTMLImageElement | HTMLCanvasElement | ImageBitmap): void {
    const gl = this.gl;
    this.imageWidth = source instanceof HTMLImageElement ? source.naturalWidth || source.width : source.width;
    this.imageHeight = source instanceof HTMLImageElement ? source.naturalHeight || source.height : source.height;
    gl.bindTexture(gl.TEXTURE_2D, this.imageTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
  }

  private uploadLut(lut: CustomLut | null): void {
    const gl = this.gl;
    if (!lut) {
      this.currentLutId = null;
      return;
    }
    if (this.currentLutId === lut.id) return;
    this.currentLutId = lut.id;
    this.currentLutSize = lut.size;
    const s = lut.size;
    const width = s * s;
    const height = s;
    const rgba = new Uint8Array(width * height * 4);
    for (let b = 0; b < s; b++) {
      for (let g = 0; g < s; g++) {
        for (let r = 0; r < s; r++) {
          const srcIdx = (b * s * s + g * s + r) * 3;
          const dstIdx = (g * width + b * s + r) * 4;
          rgba[dstIdx] = Math.round(Math.max(0, Math.min(1, lut.data[srcIdx])) * 255);
          rgba[dstIdx + 1] = Math.round(Math.max(0, Math.min(1, lut.data[srcIdx + 1])) * 255);
          rgba[dstIdx + 2] = Math.round(Math.max(0, Math.min(1, lut.data[srcIdx + 2])) * 255);
          rgba[dstIdx + 3] = 255;
        }
      }
    }
    gl.bindTexture(gl.TEXTURE_2D, this.lutTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
  }

  private uploadCurve(adj: Adjustments): void {
    const gl = this.gl;
    const m = buildToneCurveLUT(adj.toneCurve.master);
    const r = buildToneCurveLUT(adj.toneCurve.red);
    const g = buildToneCurveLUT(adj.toneCurve.green);
    const b = buildToneCurveLUT(adj.toneCurve.blue);
    const buf = new Uint8Array(256 * 4);
    for (let i = 0; i < 256; i++) {
      buf[i] = Math.round(m[i] * 255);
      buf[256 + i] = Math.round(r[i] * 255);
      buf[512 + i] = Math.round(g[i] * 255);
      buf[768 + i] = Math.round(b[i] * 255);
    }
    gl.bindTexture(gl.TEXTURE_2D, this.curveTex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, 256, 4, 0, gl.RED, gl.UNSIGNED_BYTE, buf);
  }

  public render(
    adj: Adjustments,
    opts: {
      lut: CustomLut | null;
      showOriginal?: boolean;
      splitPos?: number; // -1 disabled
      showClipHigh?: boolean;
      showClipLow?: boolean;
      activeMask?: MaskLayer | null;
      showMaskOverlay?: boolean;
    }
  ): void {
    const gl = this.gl;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.useProgram(this.program);
    gl.bindVertexArray(this.vao);

    this.uploadCurve(adj);
    this.uploadLut(opts.lut);

    // Bind core textures
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.imageTex);
    gl.uniform1i(this.u('uImage'), 0);

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.curveTex);
    gl.uniform1i(this.u('uCurveTex'), 1);

    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, this.lutTex);
    gl.uniform1i(this.u('uLutTex'), 2);
    gl.uniform1f(this.u('uLutSize'), this.currentLutSize);
    gl.uniform1f(this.u('uLutStrength'), adj.lutStrength / 100);
    gl.uniform1i(this.u('uHasLut'), opts.lut ? 1 : 0);

    // Bind up to 4 enabled mask layers with cached rasters
    const activeMasks = adj.masks.filter((m) => m.enabled && m.raster && m.rasterWidth && m.rasterHeight).slice(0, 4);
    gl.uniform1i(this.u('uMaskCount'), activeMasks.length);
    for (let i = 0; i < 4; i++) {
      gl.activeTexture(gl.TEXTURE3 + i);
      const m = activeMasks[i];
      if (m && m.raster && m.rasterWidth && m.rasterHeight) {
        gl.bindTexture(gl.TEXTURE_2D, this.maskTexes[i]);
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, m.rasterWidth, m.rasterHeight, 0, gl.RED, gl.UNSIGNED_BYTE, m.raster);
        gl.uniform1i(this.u(`uMaskTex${i}`), 3 + i);
        gl.uniform1f(this.u(`uMaskOpacity[${i}]`), m.opacity / 100);
        gl.uniform1i(this.u(`uMaskInvert[${i}]`), m.invert ? 1 : 0);
        gl.uniform4f(
          this.u(`uMaskTone[${i}]`),
          Math.pow(2, m.adjustments.exposure),
          m.adjustments.contrast / 100,
          m.adjustments.highlights / 100,
          m.adjustments.shadows / 100
        );
        gl.uniform4f(
          this.u(`uMaskTone2[${i}]`),
          m.adjustments.whites / 100,
          m.adjustments.blacks / 100,
          m.adjustments.warmth / 100,
          m.adjustments.tint / 100
        );
        gl.uniform4f(
          this.u(`uMaskColor[${i}]`),
          m.adjustments.vibrance / 100,
          m.adjustments.saturation / 100,
          m.adjustments.texture / 100,
          m.adjustments.clarity / 100
        );
        gl.uniform2f(
          this.u(`uMaskDetail[${i}]`),
          m.adjustments.dehaze / 100,
          m.adjustments.sharpen / 100
        );
      } else {
        gl.bindTexture(gl.TEXTURE_2D, this.emptyMaskTex);
        gl.uniform1i(this.u(`uMaskTex${i}`), 3 + i);
        gl.uniform1f(this.u(`uMaskOpacity[${i}]`), 0);
        gl.uniform1i(this.u(`uMaskInvert[${i}]`), 0);
      }
    }

    // Optional mask overlay preview
    gl.activeTexture(gl.TEXTURE7);
    if (opts.showMaskOverlay && opts.activeMask?.raster && opts.activeMask.rasterWidth && opts.activeMask.rasterHeight) {
      gl.bindTexture(gl.TEXTURE_2D, this.activeMaskTex);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.R8,
        opts.activeMask.rasterWidth,
        opts.activeMask.rasterHeight,
        0,
        gl.RED,
        gl.UNSIGNED_BYTE,
        opts.activeMask.raster
      );
      gl.uniform1i(this.u('uActiveMaskTex'), 7);
      gl.uniform1i(this.u('uShowMaskOverlay'), 1);
      gl.uniform1i(this.u('uActiveMaskInvert'), opts.activeMask.invert ? 1 : 0);
    } else {
      gl.bindTexture(gl.TEXTURE_2D, this.emptyMaskTex);
      gl.uniform1i(this.u('uActiveMaskTex'), 7);
      gl.uniform1i(this.u('uShowMaskOverlay'), 0);
      gl.uniform1i(this.u('uActiveMaskInvert'), 0);
    }

    gl.uniform2f(this.u('uTexelSize'), 1 / Math.max(1, this.imageWidth), 1 / Math.max(1, this.imageHeight));
    gl.uniform1f(this.u('uExposureGain'), Math.pow(2, adj.exposure));
    gl.uniform1f(this.u('uContrast'), adj.contrast / 100);
    gl.uniform1f(this.u('uHighlights'), adj.highlights / 100);
    gl.uniform1f(this.u('uShadows'), adj.shadows / 100);
    gl.uniform1f(this.u('uWhites'), adj.whites / 100);
    gl.uniform1f(this.u('uBlacks'), adj.blacks / 100);

    gl.uniform1f(this.u('uWarmth'), adj.warmth / 100);
    gl.uniform1f(this.u('uTint'), adj.tint / 100);
    gl.uniform1f(this.u('uVibrance'), adj.vibrance / 100);
    gl.uniform1f(this.u('uSaturation'), adj.saturation / 100);
    gl.uniform1i(this.u('uBW'), adj.bw ? 1 : 0);

    const hslFlat = new Float32Array(24);
    HSL_BANDS.forEach((b, i) => {
      hslFlat[i * 3] = adj.hsl[b].hue / 100;
      hslFlat[i * 3 + 1] = adj.hsl[b].sat / 100;
      hslFlat[i * 3 + 2] = adj.hsl[b].luma / 100;
    });
    gl.uniform3fv(this.u('uHsl[0]'), hslFlat);

    const shG = wheelToRGB(adj.grading.shadows.hue, adj.grading.shadows.sat);
    const mdG = wheelToRGB(adj.grading.midtones.hue, adj.grading.midtones.sat);
    const hiG = wheelToRGB(adj.grading.highlights.hue, adj.grading.highlights.sat);
    gl.uniform4f(this.u('uGradeShadows'), shG[0], shG[1], shG[2], adj.grading.shadows.luma / 100);
    gl.uniform4f(this.u('uGradeMidtones'), mdG[0], mdG[1], mdG[2], adj.grading.midtones.luma / 100);
    gl.uniform4f(this.u('uGradeHighlights'), hiG[0], hiG[1], hiG[2], adj.grading.highlights.luma / 100);
    gl.uniform1f(this.u('uGradeBalance'), adj.grading.balance / 100);

    const prof = getFilmProfile(adj.profileId);
    gl.uniform1f(this.u('uProfileStrength'), adj.profileId === 'natural' ? 0 : adj.profileStrength / 100);
    gl.uniform3fv(this.u('uProfShadowTint'), prof.shadowTint);
    gl.uniform3fv(this.u('uProfHighlightTint'), prof.highlightTint);
    gl.uniform1f(this.u('uProfContrast'), prof.contrast / 100);
    gl.uniform1f(this.u('uProfSat'), prof.sat / 100);
    gl.uniform1f(this.u('uProfVibrance'), prof.vibrance / 100);
    gl.uniform1f(this.u('uProfWarmth'), prof.warmth / 100);
    gl.uniform1f(this.u('uProfTint'), prof.tint / 100);
    gl.uniform1f(this.u('uProfShoulder'), prof.shoulder);
    gl.uniform1f(this.u('uProfToeLift'), prof.toeLift);
    gl.uniform1i(this.u('uProfBW'), prof.bw ? 1 : 0);
    gl.uniform1f(this.u('uProfGrain'), prof.grain / 100);
    gl.uniform1f(this.u('uProfHalation'), prof.halation / 100);

    gl.uniform1f(this.u('uTexture'), adj.texture / 100);
    gl.uniform1f(this.u('uClarity'), adj.clarity / 100);
    gl.uniform1f(this.u('uDehaze'), adj.dehaze / 100);
    gl.uniform1f(this.u('uGrainAmount'), adj.grainAmount / 100);
    gl.uniform1f(this.u('uGrainSize'), adj.grainSize / 100);
    gl.uniform1f(this.u('uHalation'), adj.halation / 100);
    gl.uniform1f(this.u('uBloom'), adj.bloom / 100);
    gl.uniform1f(this.u('uBokehAmount'), adj.bokehAmount / 100);
    gl.uniform1f(this.u('uBokehFocusRadius'), adj.bokehFocusRadius / 100);
    gl.uniform1f(this.u('uVignetteAmount'), adj.vignetteAmount / 100);
    gl.uniform1f(this.u('uVignetteMidpoint'), adj.vignetteMidpoint / 100);
    gl.uniform1f(this.u('uVignetteFeather'), adj.vignetteFeather / 100);
    gl.uniform1f(this.u('uSharpen'), adj.sharpenAmount / 100);
    gl.uniform1f(this.u('uNoiseLuma'), adj.noiseReductionLuma / 100);
    gl.uniform1f(this.u('uNoiseColor'), adj.noiseReductionColor / 100);
    gl.uniform1f(this.u('uLensDistortion'), adj.lensDistortion / 100);
    gl.uniform1f(this.u('uChromaticAberration'), adj.chromaticAberration / 100);

    gl.uniform4f(this.u('uCropRect'), adj.crop.x, adj.crop.y, adj.crop.w, adj.crop.h);
    gl.uniform1f(this.u('uStraightenRad'), (adj.crop.straighten * Math.PI) / 180);
    gl.uniform1i(this.u('uRotate90'), adj.crop.rotate90);
    gl.uniform1i(this.u('uFlipH'), adj.crop.flipH ? 1 : 0);
    gl.uniform1i(this.u('uFlipV'), adj.crop.flipV ? 1 : 0);

    gl.uniform1i(this.u('uShowOriginal'), opts.showOriginal ? 1 : 0);
    gl.uniform1f(this.u('uSplitPos'), opts.splitPos ?? -1);
    gl.uniform1i(this.u('uShowClipHigh'), opts.showClipHigh ? 1 : 0);
    gl.uniform1i(this.u('uShowClipLow'), opts.showClipLow ? 1 : 0);

    gl.drawArrays(gl.TRIANGLES, 0, 6);
  }

  public dispose(): void {
    const gl = this.gl;
    gl.deleteTexture(this.imageTex);
    gl.deleteTexture(this.curveTex);
    gl.deleteTexture(this.lutTex);
    gl.deleteTexture(this.emptyMaskTex);
    gl.deleteTexture(this.activeMaskTex);
    this.maskTexes.forEach((t) => gl.deleteTexture(t));
    gl.deleteVertexArray(this.vao);
    gl.deleteProgram(this.program);
  }
}
