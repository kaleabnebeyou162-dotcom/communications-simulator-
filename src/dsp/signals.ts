import { applyFirZeroPhase, designSincLowpass } from './filters';
import { AUDIO_BW, InputSignalType } from './types';

export interface MessageGenConfig {
  inputType: InputSignalType;
  freqHz: number;
  ampV: number;
  dutyCyclePct: number;
  audioSamples200k?: Float64Array | null;
  audioOffsetSamples?: number;
}

/**
 * Generates the baseband message signal m(t) at sample rate fs.
 * Square/pulse and triangular signals are optionally smooth-limited at the 5 kHz audio band
 * when uploaded audio is active, while synthetic test signals preserve sharp edges unless band-limited.
 */
export function generateMessageSignal(
  cfg: MessageGenConfig,
  fs: number,
  nSamples: number
): { timeSec: Float64Array; message: Float64Array } {
  const timeSec = new Float64Array(nSamples);
  const message = new Float64Array(nSamples);

  for (let i = 0; i < nSamples; i++) {
    timeSec[i] = i / fs;
  }

  if (cfg.inputType === 'audio' && cfg.audioSamples200k && cfg.audioSamples200k.length > 0) {
    const src = cfg.audioSamples200k;
    const offset = cfg.audioOffsetSamples ?? 0;
    for (let i = 0; i < nSamples; i++) {
      const idx = (offset + i) % src.length;
      message[i] = src[idx] * cfg.ampV;
    }
    return { timeSec, message };
  }

  const f = cfg.freqHz;
  const amp = cfg.ampV;
  const duty = Math.min(0.95, Math.max(0.05, cfg.dutyCyclePct / 100));

  for (let i = 0; i < nSamples; i++) {
    const t = timeSec[i];
    const phase = (t * f) % 1;
    const normPhase = phase < 0 ? phase + 1 : phase;

    if (cfg.inputType === 'sine') {
      message[i] = amp * Math.cos(2 * Math.PI * f * t);
    } else if (cfg.inputType === 'triangle') {
      // Zero-mean triangle wave in [-amp, +amp]
      const tri = normPhase < 0.5 ? 4 * normPhase - 1 : 3 - 4 * normPhase;
      message[i] = amp * tri;
    } else {
      // Bipolar or zero-mean pulse wave? Standard AC-coupled symmetric pulse in [-amp, +amp] or [0, amp]?
      // Using symmetric AC pulse centered at 0: +amp during duty, -amp otherwise, or shifted so DC=0?
      // A pulse train in [0, amp] has DC offset; let's use bipolar [+amp, -amp] if duty=50% or [0, amp] minus mean?
      // Actually, bipolar pulse [+amp, -amp] for duty cycle keeps clean zero-DC AC message when duty=50%,
      // and for general duty shows real duty-dependent DC shift in AM/FM! Let's use unipolar [0, amp] shifted by -0.5*amp
      // Wait: standard pulse wave in signal labs is [+amp during duty, -amp outside] (or 0 to +amp).
      // Let's use [+amp during duty, -amp outside] so at 50% duty it's a clean symmetric square wave.
      message[i] = normPhase < duty ? amp : -amp;
    }
  }

  // Band-limit synthetic pulse/triangle lightly above 15 kHz? No—keeping exact waveform for Transformations tab
  // allows students to observe true Gibbs harmonics in FFT!
  return { timeSec, message };
}

/**
 * Generates a realistic synthesized sample audio clip (harmonic speech-like chord & melody)
 * at fs = 200 kHz, band-limited to 5 kHz, so users can test audio playback immediately.
 */
export function generateSyntheticVoiceClip(fs: number, durationSec = 4.0): Float64Array {
  const n = Math.floor(fs * durationSec);
  const raw = new Float64Array(n);
  const notes = [261.63, 329.63, 392.0, 523.25, 440.0, 349.23, 392.0, 293.66];
  const noteLen = durationSec / notes.length;

  for (let i = 0; i < n; i++) {
    const t = i / fs;
    const noteIdx = Math.min(notes.length - 1, Math.floor(t / noteLen));
    const localT = t - noteIdx * noteLen;
    const f0 = notes[noteIdx];
    const env = Math.sin(Math.PI * Math.min(1, localT / noteLen));
    const vibrato = 1 + 0.008 * Math.sin(2 * Math.PI * 5.5 * t);
    const sig =
      0.55 * Math.sin(2 * Math.PI * f0 * vibrato * t) +
      0.28 * Math.sin(2 * Math.PI * 2 * f0 * vibrato * t) +
      0.14 * Math.sin(2 * Math.PI * 3 * f0 * vibrato * t) +
      0.08 * Math.sin(2 * Math.PI * 4 * f0 * vibrato * t);
    raw[i] = sig * env * 0.9;
  }

  const lp = designSincLowpass(AUDIO_BW, fs, 97);
  return applyFirZeroPhase(raw, lp);
}

/**
 * Numerical cumulative trapezoidal integration: y[n] = \int_0^{n/fs} x(\tau) d\tau
 */
export function integrateSignal(signal: Float64Array, fs: number): Float64Array {
  const n = signal.length;
  const out = new Float64Array(n);
  const dt = 1 / fs;
  let acc = 0;
  for (let i = 1; i < n; i++) {
    acc += 0.5 * (signal[i - 1] + signal[i]) * dt;
    out[i] = acc;
  }
  return out;
}

/**
 * Numerical central-difference differentiation: y[n] = dx/dt
 */
export function differentiateSignal(signal: Float64Array, fs: number): Float64Array {
  const n = signal.length;
  const out = new Float64Array(n);
  if (n < 2) return out;
  out[0] = (signal[1] - signal[0]) * fs;
  const halfFs = 0.5 * fs;
  for (let i = 1; i < n - 1; i++) {
    out[i] = (signal[i + 1] - signal[i - 1]) * halfFs;
  }
  out[n - 1] = (signal[n - 1] - signal[n - 2]) * fs;
  return out;
}
