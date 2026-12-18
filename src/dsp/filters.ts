import { fft } from './fft';

const firCache = new Map<string, Float64Array>();
const firFftCache = new WeakMap<
  Float64Array,
  Map<number, { nFft: number; re: Float64Array; im: Float64Array }>
>();

function blackmanWindow(i: number, n: number): number {
  const r = i / (n - 1);
  return 0.42 - 0.5 * Math.cos(2 * Math.PI * r) + 0.08 * Math.cos(4 * Math.PI * r);
}

/**
 * Designs a Blackman-windowed sinc FIR low-pass filter normalized to unity DC gain.
 */
export function designSincLowpass(cutoffHz: number, fs: number, numTaps = 129): Float64Array {
  const key = `lp:${cutoffHz.toFixed(1)}:${fs}:${numTaps}`;
  const cached = firCache.get(key);
  if (cached) return cached;

  const oddTaps = numTaps % 2 === 0 ? numTaps + 1 : numTaps;
  const coeffs = new Float64Array(oddTaps);
  const mid = (oddTaps - 1) / 2;
  const fc = Math.min(Math.max(cutoffHz / fs, 1e-5), 0.495);

  let sum = 0;
  for (let i = 0; i < oddTaps; i++) {
    const k = i - mid;
    const sinc = k === 0 ? 2 * fc : Math.sin(2 * Math.PI * fc * k) / (Math.PI * k);
    const val = sinc * blackmanWindow(i, oddTaps);
    coeffs[i] = val;
    sum += val;
  }

  for (let i = 0; i < oddTaps; i++) {
    coeffs[i] /= sum || 1;
  }

  firCache.set(key, coeffs);
  return coeffs;
}

/**
 * Designs a Blackman-windowed sinc FIR band-pass filter normalized to unity gain at center frequency.
 */
export function designSincBandpass(
  lowHz: number,
  highHz: number,
  fs: number,
  numTaps = 161
): Float64Array {
  const safeLow = Math.max(50, Math.min(lowHz, fs * 0.47));
  const safeHigh = Math.max(safeLow + 200, Math.min(highHz, fs * 0.49));
  const key = `bp:${safeLow.toFixed(1)}:${safeHigh.toFixed(1)}:${fs}:${numTaps}`;
  const cached = firCache.get(key);
  if (cached) return cached;

  const oddTaps = numTaps % 2 === 0 ? numTaps + 1 : numTaps;
  const lpHigh = designSincLowpass(safeHigh, fs, oddTaps);
  const lpLow = designSincLowpass(safeLow, fs, oddTaps);
  const coeffs = new Float64Array(oddTaps);

  for (let i = 0; i < oddTaps; i++) {
    coeffs[i] = lpHigh[i] - lpLow[i];
  }

  // Normalize gain at center frequency f0
  const f0 = 0.5 * (safeLow + safeHigh);
  const w0 = (2 * Math.PI * f0) / fs;
  let re = 0;
  let im = 0;
  for (let i = 0; i < oddTaps; i++) {
    re += coeffs[i] * Math.cos(w0 * i);
    im -= coeffs[i] * Math.sin(w0 * i);
  }
  const mag = Math.hypot(re, im) || 1;
  for (let i = 0; i < oddTaps; i++) {
    coeffs[i] /= mag;
  }

  firCache.set(key, coeffs);
  return coeffs;
}

/**
 * Computes exact one-sided equivalent noise bandwidth (Hz) of a real unity-gain FIR filter:
 * ENBW = (fs / 2) * sum(h[k]^2)
 */
export function computeFirEnbwHz(coeffs: Float64Array, fs: number): number {
  let sumSq = 0;
  for (let i = 0; i < coeffs.length; i++) {
    sumSq += coeffs[i] * coeffs[i];
  }
  return 0.5 * fs * sumSq;
}

/**
 * Zero-phase FIR filtering (symmetric center tap alignment with reflected boundary extension)
 * accelerated via radix-2 FFT convolution for high-order sharp filters.
 */
export function applyFirZeroPhase(signal: Float64Array, coeffs: Float64Array): Float64Array {
  const n = signal.length;
  const m = coeffs.length;
  const half = (m - 1) >> 1;
  const out = new Float64Array(n);
  if (n === 0 || m === 0) return out;

  // Direct convolution for short filters or very small signals
  if (m < 129 || n < 64) {
    for (let i = 0; i < n; i++) {
      let acc = 0;
      for (let k = 0; k < m; k++) {
        let idx = i + k - half;
        if (idx < 0) idx = -idx;
        else if (idx >= n) idx = 2 * n - 2 - idx;
        if (idx < 0) idx = 0;
        else if (idx >= n) idx = n - 1;
        acc += signal[idx] * coeffs[k];
      }
      out[i] = acc;
    }
    return out;
  }

  // FFT linear convolution with symmetric boundary reflection of `half` samples
  const extLen = n + 2 * half;
  const convLen = extLen + m - 1;
  let nFft = 1;
  while (nFft < convLen) nFft <<= 1;

  const sigRe = new Float64Array(nFft);
  const sigIm = new Float64Array(nFft);

  for (let i = 0; i < extLen; i++) {
    let idx = i - half;
    if (idx < 0) idx = -idx;
    else if (idx >= n) idx = 2 * n - 2 - idx;
    if (idx < 0) idx = 0;
    else if (idx >= n) idx = n - 1;
    sigRe[i] = signal[idx];
  }

  fft(sigRe, sigIm, false);

  // Cache kernel FFT directly by coeffs reference and nFft (collision-free)
  let bySize = firFftCache.get(coeffs);
  if (!bySize) {
    bySize = new Map();
    firFftCache.set(coeffs, bySize);
  }
  let kSpec = bySize.get(nFft);
  if (!kSpec) {
    const kRe = new Float64Array(nFft);
    const kIm = new Float64Array(nFft);
    kRe.set(coeffs);
    fft(kRe, kIm, false);
    kSpec = { nFft, re: kRe, im: kIm };
    bySize.set(nFft, kSpec);
  }

  const kRe = kSpec.re;
  const kIm = kSpec.im;
  for (let k = 0; k < nFft; k++) {
    const a = sigRe[k];
    const b = sigIm[k];
    const c = kRe[k];
    const d = kIm[k];
    sigRe[k] = a * c - b * d;
    sigIm[k] = a * d + b * c;
  }

  fft(sigRe, sigIm, true);

  // Valid zero-phase indices begin at 2 * half
  const offset = 2 * half;
  for (let i = 0; i < n; i++) {
    out[i] = sigRe[offset + i];
  }
  return out;
}

/**
 * Causal 2nd-order Butterworth IIR biquad low-pass filter (useful for fast streaming / audio).
 */
export function applyBiquadLowpass(
  signal: Float64Array,
  cutoffHz: number,
  fs: number,
  q = Math.SQRT1_2
): Float64Array {
  const n = signal.length;
  const out = new Float64Array(n);
  const w0 = (2 * Math.PI * Math.min(cutoffHz, fs * 0.45)) / fs;
  const cosW0 = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * q);

  const b0 = (1 - cosW0) / 2;
  const b1 = 1 - cosW0;
  const b2 = (1 - cosW0) / 2;
  const a0 = 1 + alpha;
  const a1 = -2 * cosW0;
  const a2 = 1 - alpha;

  const nb0 = b0 / a0;
  const nb1 = b1 / a0;
  const nb2 = b2 / a0;
  const na1 = a1 / a0;
  const na2 = a2 / a0;

  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;

  for (let i = 0; i < n; i++) {
    const x0 = signal[i];
    const y0 = nb0 * x0 + nb1 * x1 + nb2 * x2 - na1 * y1 - na2 * y2;
    out[i] = y0;
    x2 = x1;
    x1 = x0;
    y2 = y1;
    y1 = y0;
  }
  return out;
}

/**
 * Zero-phase 4th-order IIR Butterworth low-pass (forward + backward biquad).
 */
export function applyZeroPhaseBiquadLowpass(
  signal: Float64Array,
  cutoffHz: number,
  fs: number
): Float64Array {
  const fwd = applyBiquadLowpass(signal, cutoffHz, fs);
  const rev = new Float64Array(fwd.length);
  for (let i = 0; i < fwd.length; i++) {
    rev[i] = fwd[fwd.length - 1 - i];
  }
  const bwd = applyBiquadLowpass(rev, cutoffHz, fs);
  const out = new Float64Array(bwd.length);
  for (let i = 0; i < bwd.length; i++) {
    out[i] = bwd[bwd.length - 1 - i];
  }
  return out;
}

/**
 * Standard FM Pre-Emphasis filter:
 * H_pe(s) = (1 + s * tau) / (1 + s * tau2), where tau = 75 us (default, f1 = 2122 Hz),
 * and upper pole f2 = 25 kHz keeps high-frequency gain finite at fs = 200 kHz.
 */
export function applyPreEmphasis(
  signal: Float64Array,
  fs: number,
  tauSec = 75e-6
): Float64Array {
  const tau2 = 1 / (2 * Math.PI * 25_000);
  const k = 2 * fs;
  const b0 = 1 + k * tauSec;
  const b1 = 1 - k * tauSec;
  const a0 = 1 + k * tau2;
  const a1 = 1 - k * tau2;

  const nb0 = b0 / a0;
  const nb1 = b1 / a0;
  const na1 = a1 / a0;

  const out = new Float64Array(signal.length);
  const initVal = signal.length > 0 ? signal[0] : 0;
  let x1 = initVal;
  let y1 = initVal;
  for (let i = 0; i < signal.length; i++) {
    const x0 = signal[i];
    const y0 = nb0 * x0 + nb1 * x1 - na1 * y1;
    out[i] = y0;
    x1 = x0;
    y1 = y0;
  }
  return out;
}

/**
 * Standard FM De-Emphasis filter:
 * H_de(s) = (1 + s * tau2) / (1 + s * tau) via bilinear transform.
 */
export function applyDeEmphasis(
  signal: Float64Array,
  fs: number,
  tauSec = 75e-6
): Float64Array {
  const tau2 = 1 / (2 * Math.PI * 25_000);
  const k = 2 * fs;
  const b0 = 1 + k * tau2;
  const b1 = 1 - k * tau2;
  const a0 = 1 + k * tauSec;
  const a1 = 1 - k * tauSec;

  const nb0 = b0 / a0;
  const nb1 = b1 / a0;
  const na1 = a1 / a0;

  const out = new Float64Array(signal.length);
  const initVal = signal.length > 0 ? signal[0] : 0;
  let x1 = initVal;
  let y1 = initVal;
  for (let i = 0; i < signal.length; i++) {
    const x0 = signal[i];
    const y0 = nb0 * x0 + nb1 * x1 - na1 * y1;
    out[i] = y0;
    x1 = x0;
    y1 = y0;
  }
  return out;
}

/**
 * Computes exact magnitude response (in dB) of the pre-emphasis and de-emphasis filters.
 */
export function computeEmphasisResponseDb(
  freqsHz: Float64Array,
  tauSec = 75e-6
): { preDb: Float64Array; deDb: Float64Array; combinedDb: Float64Array } {
  const tau2 = 1 / (2 * Math.PI * 25_000);
  const preDb = new Float64Array(freqsHz.length);
  const deDb = new Float64Array(freqsHz.length);
  const combinedDb = new Float64Array(freqsHz.length);

  for (let i = 0; i < freqsHz.length; i++) {
    const w = 2 * Math.PI * freqsHz[i];
    const magPre = Math.hypot(1, w * tauSec) / Math.hypot(1, w * tau2);
    const magDe = Math.hypot(1, w * tau2) / Math.hypot(1, w * tauSec);
    preDb[i] = 20 * Math.log10(Math.max(magPre, 1e-6));
    deDb[i] = 20 * Math.log10(Math.max(magDe, 1e-6));
    combinedDb[i] = preDb[i] + deDb[i];
  }
  return { preDb, deDb, combinedDb };
}

/**
 * Exact theoretical FM SNR improvement (dB) of de-emphasis filter over [0, W]:
 *   G_de = (int_0^W f^2 df) / (int_0^W f^2 |H_de(f)|^2 df)
 */
export function computeEmphasisTheoreticalImprovementDb(
  bwHz: number,
  tauSec = 75e-6
): number {
  const tau2 = 1 / (2 * Math.PI * 25_000);
  const steps = 1000;
  const df = bwHz / steps;
  let num = 0;
  let den = 0;
  for (let i = 0; i <= steps; i++) {
    const f = i * df;
    const weight = i === 0 || i === steps ? 0.5 : 1.0;
    const w = 2 * Math.PI * f;
    const magDeSq = (1 + (w * tau2) ** 2) / (1 + (w * tauSec) ** 2);
    const fSq = f * f;
    num += weight * fSq;
    den += weight * fSq * magDeSq;
  }
  return 10 * Math.log10(Math.max(num / (den || 1e-18), 1));
}
