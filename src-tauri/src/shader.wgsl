// WGSL Compute Shader for RTX 3070 Ti (wgpu / DirectX 12 / Vulkan)
// Exact mirror of Kuro Room strictly monotonic linear-light tone math.

struct Uniforms {
    exposure_gain: f32,
    contrast: f32,
    highlights: f32,
    shadows: f32,
    whites: f32,
    blacks: f32,
    warmth: f32,
    tint: f32,
    width: u32,
    height: u32,
    _pad0: u32,
    _pad1: u32,
};

@group(0) @binding(0) var<uniform> u: Uniforms;
@group(0) @binding(1) var src_tex: texture_2d<f32>;
@group(0) @binding(2) var dst_tex: texture_storage_2d<rgba8unorm, write>;

fn srgb_to_linear(c: vec3<f32>) -> vec3<f32> {
    let lo = c / 12.92;
    let hi = pow(max(c + 0.055, vec3<f32>(0.0)) / 1.055, vec3<f32>(2.4));
    return select(lo, hi, c > vec3<f32>(0.04045));
}

fn linear_to_srgb(c: vec3<f32>) -> vec3<f32> {
    let v = max(c, vec3<f32>(0.0));
    let lo = v * 12.92;
    let hi = 1.055 * pow(v, vec3<f32>(1.0 / 2.4)) - 0.055;
    return select(lo, hi, v > vec3<f32>(0.0031308));
}

fn luma(c: vec3<f32>) -> f32 {
    return dot(c, vec3<f32>(0.2126, 0.7152, 0.0722));
}

fn eval_monotonic_luma(l_in: f32) -> f32 {
    var l = max(0.0, l_in);
    if (abs(u.shadows) > 0.0001 && l < 0.19) {
        let x = l / 0.19;
        let om = 1.0 - x;
        let k = select(u.shadows * 0.85, u.shadows * 1.75, u.shadows >= 0.0);
        l = max(0.0, x + k * x * om * om) * 0.19;
    }
    if (abs(u.highlights) > 0.0001 && l > 0.36) {
        let d = l - 0.36;
        if (u.highlights < 0.0) {
            l = 0.36 + d / (1.0 + (-u.highlights) * 1.85 * d);
        } else {
            l = 0.36 + d * (1.0 + u.highlights * 1.15 * (d / (d + 0.35)));
        }
    }
    if (abs(u.blacks) > 0.0001 && l < 0.08) {
        let x = l / 0.08;
        let om = 1.0 - x;
        var x_out = x + (u.blacks * 0.92) * x * om * om;
        if (u.blacks > 0.0) {
            let toe = u.blacks * 0.028;
            x_out = (toe / 0.08) + x_out * (1.0 - toe / 0.08);
        }
        l = max(0.0, x_out) * 0.08;
    }
    if (abs(u.whites) > 0.0001 && l > 0.52) {
        let d = l - 0.52;
        if (u.whites < 0.0) {
            l = 0.52 + d / (1.0 + (-u.whites) * 1.65 * d);
        } else {
            l = 0.52 + d * (1.0 + u.whites * 1.25 * (d / (d + 0.28)));
        }
    }
    return max(0.0, l);
}

@compute @workgroup_size(16, 16, 1)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
    if (gid.x >= u.width || gid.y >= u.height) {
        return;
    }
    let px = textureLoad(src_tex, vec2<i32>(i32(gid.x), i32(gid.y)), 0);
    let gains = max(vec3<f32>(0.25), vec3<f32>(
        1.0 + u.warmth * 0.34 + u.tint * 0.12,
        1.0 - u.tint * 0.22,
        1.0 - u.warmth * 0.34 + u.tint * 0.12
    ));
    let norm = max(0.2, luma(gains));
    var lin = srgb_to_linear(px.rgb) * (gains / norm) * u.exposure_gain;
    let pre_peak = max(lin.r, max(lin.g, lin.b));
    let l = max(1e-6, luma(lin));
    var l_out = eval_monotonic_luma(l);
    if (abs(u.contrast) > 0.0001) {
        let p = pow(2.0, u.contrast * 0.65);
        l_out = 0.18 * pow(max(1e-6, l_out / 0.18), p);
    }
    lin *= l_out / l;
    if (pre_peak > 1.0 && l_out > 0.52) {
        let desat = min(0.28, (pre_peak - 1.0) * 0.22 * min(1.0, (l_out - 0.52) / 0.45));
        lin = mix(lin, vec3<f32>(l_out), desat);
    }
    let out_rgb = clamp(linear_to_srgb(lin), vec3<f32>(0.0), vec3<f32>(1.0));
    textureStore(dst_tex, vec2<i32>(i32(gid.x), i32(gid.y)), vec4<f32>(out_rgb, 1.0));
}
