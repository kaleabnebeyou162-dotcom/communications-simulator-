import { applyBiquadLowpass, applyFirZeroPhase, designSincLowpass } from './filters';
import { AUDIO_BW, FS } from './types';

/**
 * Cubic Catmull-Rom / Hermite resampler between arbitrary sample rates.
 * Performs anti-aliasing low-pass filtering when downsampling.
 */
export function resampleSignal(
  input: Float32Array | Float64Array,
  srcRate: number,
  dstRate: number
): Float64Array {
  if (input.length === 0) return new Float64Array(0);
  if (Math.abs(srcRate - dstRate) < 1) {
    const copy = new Float64Array(input.length);
    copy.set(input);
    return copy;
  }

  let working: Float64Array;
  if (input instanceof Float64Array) {
    working = input;
  } else {
    working = new Float64Array(input.length);
    working.set(input);
  }

  // Anti-alias before downsampling
  if (dstRate < srcRate) {
    const cutoff = Math.min(AUDIO_BW, dstRate * 0.42);
    working = applyBiquadLowpass(working, cutoff, srcRate);
  }

  const ratio = srcRate / dstRate;
  const outLen = Math.max(1, Math.floor(working.length / ratio));
  const out = new Float64Array(outLen);
  const n = working.length;

  for (let i = 0; i < outLen; i++) {
    const srcPos = i * ratio;
    const idx = Math.floor(srcPos);
    const frac = srcPos - idx;

    const p0 = working[Math.max(0, idx - 1)];
    const p1 = working[Math.min(n - 1, idx)];
    const p2 = working[Math.min(n - 1, idx + 1)];
    const p3 = working[Math.min(n - 1, idx + 2)];

    // 4-point cubic interpolation
    const a0 = -0.5 * p0 + 1.5 * p1 - 1.5 * p2 + 0.5 * p3;
    const a1 = p0 - 2.5 * p1 + 2.0 * p2 - 0.5 * p3;
    const a2 = -0.5 * p0 + 0.5 * p2;
    const a3 = p1;

    out[i] = ((a0 * frac + a1) * frac + a2) * frac + a3;
  }

  return out;
}

/**
 * Resamples raw decoded Web Audio samples to fs = 200 kHz and band-limits to 5 kHz,
 * normalizing peak amplitude to 1.0 V for clean modulation behavior.
 */
export function prepareAudioForSimulation(
  samples: Float32Array,
  originalSampleRate: number
): Float64Array {
  const resampled = resampleSignal(samples, originalSampleRate, FS);

  // Band-limit to 5 kHz (using fast 2-stage biquad for arbitrary long clips, or FIR on short frames)
  const lp1 = applyBiquadLowpass(resampled, AUDIO_BW, FS);
  const bandLimited = applyBiquadLowpass(lp1, AUDIO_BW, FS);

  // Normalize peak to ~0.95 V so default modulation index is well-calibrated
  let maxAbs = 0;
  for (let i = 0; i < bandLimited.length; i++) {
    const v = Math.abs(bandLimited[i]);
    if (v > maxAbs) maxAbs = v;
  }
  if (maxAbs > 1e-6) {
    const scale = 0.95 / maxAbs;
    for (let i = 0; i < bandLimited.length; i++) {
      bandLimited[i] *= scale;
    }
  }
  return bandLimited;
}

/**
 * Band-limits an 8192-sample simulation frame to 5 kHz using zero-phase FIR.
 */
export function bandlimitFrame5kHz(frame: Float64Array, fs = FS): Float64Array {
  const coeffs = designSincLowpass(AUDIO_BW, fs, 161);
  return applyFirZeroPhase(frame, coeffs);
}
