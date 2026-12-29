use rayon::prelude::*;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ToneParams {
    pub exposure_ev: f32,
    pub contrast: f32,   // -1..1
    pub highlights: f32, // -1..1
    pub shadows: f32,    // -1..1
    pub whites: f32,     // -1..1
    pub blacks: f32,     // -1..1
    pub warmth: f32,     // -1..1
    pub tint: f32,       // -1..1
    pub saturation: f32, // -1..1
}

#[inline]
pub fn srgb_to_linear(c: f32) -> f32 {
    if c <= 0.04045 {
        c / 12.92
    } else {
        ((c + 0.055) / 1.055).powf(2.4)
    }
}

#[inline]
pub fn linear_to_srgb(c: f32) -> f32 {
    let v = c.max(0.0);
    if v <= 0.0031308 {
        v * 12.92
    } else {
        1.055 * v.powf(1.0 / 2.4) - 0.055
    }
}

#[inline]
pub fn linear_luma(r: f32, g: f32, b: f32) -> f32 {
    0.2126 * r + 0.7152 * g + 0.0722 * b
}

/// Strictly monotonic (f'(l) > 0 everywhere), C1-smooth, zone-isolated linear-light curve.
/// Bit-for-math mirror of src/engine/toneMath.ts and src/engine/webglRenderer.ts.
#[inline]
pub fn eval_monotonic_luma(l_in: f32, shadows_n: f32, highlights_n: f32, blacks_n: f32, whites_n: f32) -> f32 {
    let mut l = l_in.max(0.0);

    // Shadows isolated to [0, 0.19] linear
    if shadows_n.abs() > 1e-4 && l < 0.19 {
        let u = l / 0.19;
        let om = 1.0 - u;
        let k = if shadows_n >= 0.0 { shadows_n * 1.75 } else { shadows_n * 0.85 };
        l = (u + k * u * om * om).max(0.0) * 0.19;
    }

    // Midtones [0.19, 0.36] remain 100% untouched by Highlights & Shadows

    // Highlights isolated to (0.36, inf) linear
    if highlights_n.abs() > 1e-4 && l > 0.36 {
        let d = l - 0.36;
        if highlights_n < 0.0 {
            let rec = -highlights_n;
            l = 0.36 + d / (1.0 + rec * 1.85 * d);
        } else {
            l = 0.36 + d * (1.0 + highlights_n * 1.15 * (d / (d + 0.35)));
        }
    }

    // Blacks isolated to [0, 0.08] linear
    if blacks_n.abs() > 1e-4 && l < 0.08 {
        let u = l / 0.08;
        let om = 1.0 - u;
        let mut u_out = u + (blacks_n * 0.92) * u * om * om;
        if blacks_n > 0.0 {
            let toe = blacks_n * 0.028;
            u_out = (toe / 0.08) + u_out * (1.0 - toe / 0.08);
        }
        l = u_out.max(0.0) * 0.08;
    }

    // Whites isolated to (0.52, inf) linear
    if whites_n.abs() > 1e-4 && l > 0.52 {
        let d = l - 0.52;
        if whites_n < 0.0 {
            let rec = -whites_n;
            l = 0.52 + d / (1.0 + rec * 1.65 * d);
        } else {
            l = 0.52 + d * (1.0 + whites_n * 1.25 * (d / (d + 0.28)));
        }
    }

    l.max(0.0)
}

/// Processes a full-resolution RGBA8 buffer in parallel across all CPU threads via rayon.
pub fn process_rgba_parallel(rgba: &mut [u8], params: &ToneParams) {
    let exp_gain = 2.0_f32.powf(params.exposure_ev);
    let r_gain = (1.0 + params.warmth * 0.34 + params.tint * 0.12).max(0.25);
    let g_gain = (1.0 - params.tint * 0.22).max(0.25);
    let b_gain = (1.0 - params.warmth * 0.34 + params.tint * 0.12).max(0.25);
    let wb_norm = linear_luma(r_gain, g_gain, b_gain).max(0.2);

    rgba.par_chunks_exact_mut(4).for_each(|px| {
        let mut lr = srgb_to_linear(px[0] as f32 / 255.0) * (r_gain / wb_norm) * exp_gain;
        let mut lg = srgb_to_linear(px[1] as f32 / 255.0) * (g_gain / wb_norm) * exp_gain;
        let mut lb = srgb_to_linear(px[2] as f32 / 255.0) * (b_gain / wb_norm) * exp_gain;

        let pre_peak = lr.max(lg).max(lb);
        let l = linear_luma(lr, lg, lb).max(1e-6);
        let mut l_out = eval_monotonic_luma(
            l,
            params.shadows,
            params.highlights,
            params.blacks,
            params.whites,
        );

        if params.contrast.abs() > 1e-4 {
            let p = 2.0_f32.powf(params.contrast * 0.65);
            l_out = 0.18 * (l_out / 0.18).max(1e-6).powf(p);
        }

        let scale = l_out / l;
        lr *= scale;
        lg *= scale;
        lb *= scale;

        // Only gently desaturate truly clipped HDR channel spikes (max 0.28)
        if pre_peak > 1.0 && l_out > 0.52 {
            let desat = ((pre_peak - 1.0) * 0.22 * ((l_out - 0.52) / 0.45).min(1.0)).min(0.28);
            lr = lr + (l_out - lr) * desat;
            lg = lg + (l_out - lg) * desat;
            lb = lb + (l_out - lb) * desat;
        }

        let mut sr = linear_to_srgb(lr).clamp(0.0, 1.0);
        let mut sg = linear_to_srgb(lg).clamp(0.0, 1.0);
        let mut sb = linear_to_srgb(lb).clamp(0.0, 1.0);

        if params.saturation.abs() > 1e-4 {
            let gray = 0.299 * sr + 0.587 * sg + 0.114 * sb;
            let s = (1.0 + params.saturation).max(0.0);
            sr = (gray + (sr - gray) * s).clamp(0.0, 1.0);
            sg = (gray + (sg - gray) * s).clamp(0.0, 1.0);
            sb = (gray + (sb - gray) * s).clamp(0.0, 1.0);
        }

        px[0] = (sr * 255.0).round() as u8;
        px[1] = (sg * 255.0).round() as u8;
        px[2] = (sb * 255.0).round() as u8;
    });
}
