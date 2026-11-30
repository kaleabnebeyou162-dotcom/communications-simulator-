export interface ChannelOutput {
  cleanReceived: Float64Array;
  noise: Float64Array;
  received: Float64Array;
  attenuationGain: number;
  signalPowerRxW: number;
  noisePowerChW: number;
}

/**
 * Fast deterministic PRNG (Mulberry32) so noise statistics are repeatable for a given seed.
 */
function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function signalPower(sig: Float64Array): number {
  if (sig.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < sig.length; i++) {
    const v = sig[i];
    sum += v * v;
  }
  return sum / sig.length;
}

/**
 * Generates zero-mean Gaussian white noise with exact target variance using Box-Muller.
 */
export function generateAwgn(length: number, variance: number, seed = 1337): Float64Array {
  const noise = new Float64Array(length);
  if (variance <= 0) return noise;

  const sigma = Math.sqrt(variance);
  const rng = createRng(seed);
  const twoPi = 2 * Math.PI;

  for (let i = 0; i < length; i += 2) {
    const u1 = Math.max(rng(), 1e-12);
    const u2 = rng();
    const mag = sigma * Math.sqrt(-2 * Math.log(u1));
    noise[i] = mag * Math.cos(twoPi * u2);
    if (i + 1 < length) {
      noise[i + 1] = mag * Math.sin(twoPi * u2);
    }
  }
  return noise;
}

/**
 * Applies linear channel attenuation (dB) and Additive White Gaussian Noise (AWGN).
 * Channel SNR is defined over the full simulation Nyquist bandwidth (0 to fs/2 = 100 kHz).
 */
export function applyChannel(
  txSignal: Float64Array,
  attenuationDb: number,
  awgnEnabled: boolean,
  snrDb: number,
  seed = 2026
): ChannelOutput {
  const n = txSignal.length;
  const attenuationGain = Math.pow(10, -attenuationDb / 20);
  const cleanReceived = new Float64Array(n);

  let sumSq = 0;
  for (let i = 0; i < n; i++) {
    const v = txSignal[i] * attenuationGain;
    cleanReceived[i] = v;
    sumSq += v * v;
  }
  const signalPowerRxW = sumSq / (n || 1);

  if (!awgnEnabled) {
    return {
      cleanReceived,
      noise: new Float64Array(n),
      received: cleanReceived.slice(),
      attenuationGain,
      signalPowerRxW,
      noisePowerChW: 0,
    };
  }

  const targetNoisePower = signalPowerRxW / Math.pow(10, snrDb / 10);
  const noise = generateAwgn(n, targetNoisePower, seed);
  const received = new Float64Array(n);
  let noiseSumSq = 0;

  for (let i = 0; i < n; i++) {
    received[i] = cleanReceived[i] + noise[i];
    noiseSumSq += noise[i] * noise[i];
  }

  return {
    cleanReceived,
    noise,
    received,
    attenuationGain,
    signalPowerRxW,
    noisePowerChW: noiseSumSq / (n || 1),
  };
}
