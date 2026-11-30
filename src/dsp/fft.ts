import { HilbertData, SpectrumData } from './types';

/**
 * In-place radix-2 Cooley-Tukey FFT / IFFT.
 * Length must be a power of 2.
 */
export function fft(re: Float64Array, im: Float64Array, inverse = false): void {
  const n = re.length;
  if (n <= 1 || (n & (n - 1)) !== 0) {
    throw new Error(`FFT length must be a power of 2 (got ${n})`);
  }

  // Bit-reversal permutation
  let j = 0;
  for (let i = 1; i < n; i++) {
    let bit = n >> 1;
    while (j & bit) {
      j ^= bit;
      bit >>= 1;
    }
    j ^= bit;
    if (i < j) {
      const tr = re[i];
      re[i] = re[j];
      re[j] = tr;
      const ti = im[i];
      im[i] = im[j];
      im[j] = ti;
    }
  }

  const sign = inverse ? 1 : -1;
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    const angle = (sign * 2 * Math.PI) / len;
    const wLenRe = Math.cos(angle);
    const wLenIm = Math.sin(angle);

    for (let i = 0; i < n; i += len) {
      let wRe = 1;
      let wIm = 0;
      for (let k = 0; k < half; k++) {
        const uRe = re[i + k];
        const uIm = im[i + k];
        const vRe = re[i + k + half] * wRe - im[i + k + half] * wIm;
        const vIm = re[i + k + half] * wIm + im[i + k + half] * wRe;

        re[i + k] = uRe + vRe;
        im[i + k] = uIm + vIm;
        re[i + k + half] = uRe - vRe;
        im[i + k + half] = uIm - vIm;

        const nextWRe = wRe * wLenRe - wIm * wLenIm;
        wIm = wRe * wLenIm + wIm * wLenRe;
        wRe = nextWRe;
      }
    }
  }

  if (inverse) {
    const invN = 1 / n;
    for (let i = 0; i < n; i++) {
      re[i] *= invN;
      im[i] *= invN;
    }
  }
}

const hannCache = new Map<number, Float64Array>();

export function getHannWindow(n: number): Float64Array {
  let w = hannCache.get(n);
  if (!w) {
    w = new Float64Array(n);
    const denom = n - 1 || 1;
    for (let i = 0; i < n; i++) {
      w[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / denom));
    }
    hannCache.set(n, w);
  }
  return w;
}

/**
 * Computes one-sided magnitude spectrum in dBV (20*log10(A)) and linear amplitude.
 * Coherent gain of Hann window (0.5) is compensated so a 1 V peak sine reads ~0 dBV.
 */
export function computeSpectrum(
  signal: Float64Array,
  fs: number,
  windowType: 'hann' | 'rect' = 'hann'
): SpectrumData {
  const n = signal.length;
  const re = new Float64Array(n);
  const im = new Float64Array(n);

  const win = windowType === 'hann' ? getHannWindow(n) : null;
  const coherentGain = windowType === 'hann' ? 0.5 : 1.0;

  for (let i = 0; i < n; i++) {
    re[i] = win ? signal[i] * win[i] : signal[i];
  }

  fft(re, im, false);

  const numBins = (n >> 1) + 1;
  const freqsHz = new Float64Array(numBins);
  const magLinear = new Float64Array(numBins);
  const magDb = new Float64Array(numBins);

  const scale = 2 / (n * coherentGain);
  for (let k = 0; k < numBins; k++) {
    freqsHz[k] = (k * fs) / n;
    const binScale = k === 0 || k === n >> 1 ? scale * 0.5 : scale;
    const mag = Math.hypot(re[k], im[k]) * binScale;
    magLinear[k] = mag;
    magDb[k] = 20 * Math.log10(Math.max(mag, 1e-7));
  }

  return { freqsHz, magDb, magLinear };
}

/**
 * Analytic signal & Hilbert transform via FFT:
 *   Z(k) = X(k) for k = 0, N/2
 *   Z(k) = 2 * X(k) for 0 < k < N/2
 *   Z(k) = 0 for k > N/2
 * Returns real signal, quadrature Hilbert transform, envelope, unwrapped phase, and inst. freq.
 */
export function hilbertTransform(signal: Float64Array, fs: number): HilbertData {
  const n = signal.length;
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  re.set(signal);

  fft(re, im, false);

  const half = n >> 1;
  for (let k = 1; k < half; k++) {
    re[k] *= 2;
    im[k] *= 2;
  }
  for (let k = half + 1; k < n; k++) {
    re[k] = 0;
    im[k] = 0;
  }

  fft(re, im, true);

  const envelope = new Float64Array(n);
  const instPhaseRad = new Float64Array(n);
  const instFreqHz = new Float64Array(n);

  let prevWrapped = 0;
  let unwrapOffset = 0;

  for (let i = 0; i < n; i++) {
    envelope[i] = Math.hypot(re[i], im[i]);
    const wrapped = Math.atan2(im[i], re[i]);
    if (i > 0) {
      let diff = wrapped - prevWrapped;
      if (diff > Math.PI) unwrapOffset -= 2 * Math.PI;
      else if (diff < -Math.PI) unwrapOffset += 2 * Math.PI;
    }
    prevWrapped = wrapped;
    instPhaseRad[i] = wrapped + unwrapOffset;
  }

  const twoPi = 2 * Math.PI;
  for (let i = 1; i < n - 1; i++) {
    instFreqHz[i] = ((instPhaseRad[i + 1] - instPhaseRad[i - 1]) * fs) / (2 * twoPi);
  }
  if (n > 1) {
    instFreqHz[0] = ((instPhaseRad[1] - instPhaseRad[0]) * fs) / twoPi;
    instFreqHz[n - 1] = ((instPhaseRad[n - 1] - instPhaseRad[n - 2]) * fs) / twoPi;
  }

  return {
    real: re,
    imag: im,
    envelope,
    instPhaseRad,
    instFreqHz,
  };
}

/**
 * Bessel function of the first kind J_n(x) for integer n >= 0 and real x >= 0,
 * computed accurately using Miller's downward recurrence + Neumann normalization.
 */
export function besselJ(n: number, x: number): number {
  const absX = Math.abs(x);
  if (absX < 1e-12) {
    return n === 0 ? 1 : 0;
  }

  const signFactor = x < 0 && n % 2 !== 0 ? -1 : 1;
  const startM = Math.max(n + 34, Math.ceil(absX) + 34);
  const m = startM % 2 === 0 ? startM : startM + 1;

  let jNext = 0;
  let jCurr = 1e-30;
  let normSum = 0;
  let targetVal = 0;

  for (let k = m; k >= 1; k--) {
    const jPrev = ((2 * k) / absX) * jCurr - jNext;
    jNext = jCurr;
    jCurr = jPrev;

    // Rescale periodically to avoid overflow
    if (Math.abs(jCurr) > 1e100) {
      jCurr *= 1e-100;
      jNext *= 1e-100;
      normSum *= 1e-100;
      targetVal *= 1e-100;
    }

    const idx = k - 1;
    if (idx === n) {
      targetVal = jCurr;
    }
    if (idx === 0) {
      normSum += jCurr;
    } else if (idx % 2 === 0) {
      normSum += 2 * jCurr;
    }
  }

  if (n === m) return 0;
  const result = normSum !== 0 ? targetVal / normSum : 0;
  return signFactor * result;
}
