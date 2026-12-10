import { hilbertTransform } from './fft';
import {
  applyDeEmphasis,
  applyFirZeroPhase,
  applyPreEmphasis,
  designSincBandpass,
  designSincLowpass,
} from './filters';
import { integrateSignal } from './signals';
import { AUDIO_BW, ModulationScheme, ReceiverType } from './types';

export interface ModulateOptions {
  modulation: ModulationScheme;
  carrierFreqHz: number;
  modIndex: number; // AM ka / modulation index
  freqDeviationHz: number; // FM kf (Hz/V)
  preEmphasisEnabled?: boolean;
  emphasisTauUs?: number;
}

export interface ModulateOutput {
  modulated: Float64Array;
  envelope: Float64Array;
  txMessage: Float64Array;
  theoreticalBwHz: number;
}

export function getMessageBandwidthHz(
  inputType: string,
  messageFreqHz: number
): number {
  if (inputType === 'audio') return AUDIO_BW;
  if (inputType === 'sine') return messageFreqHz;
  // Triangle & pulse have harmonics inside the 5 kHz baseband channel
  return Math.min(AUDIO_BW, Math.max(messageFreqHz * 3, messageFreqHz));
}

export function getTransmissionBandwidthHz(
  modulation: ModulationScheme,
  msgBwHz: number,
  freqDeviationPeakHz: number
): number {
  if (modulation === 'ssb_usb' || modulation === 'ssb_lsb') {
    return msgBwHz;
  }
  if (modulation === 'fm') {
    return 2 * (freqDeviationPeakHz + msgBwHz);
  }
  return 2 * msgBwHz;
}

/**
 * Explicit IF / RF noise bandwidth B_T based on the receiver baseband noise bandwidth W = 5 kHz:
 * - AM / DSB-SC: B_T = 2W
 * - SSB: B_T = W
 * - FM: Carson's rule B_T = 2 * (delta_f_peak + W)
 */
export function getIfNoiseBandwidthHz(
  modulation: ModulationScheme,
  freqDeviationPeakHz: number,
  msgNoiseBwW = AUDIO_BW
): number {
  if (modulation === 'ssb_usb' || modulation === 'ssb_lsb') {
    return msgNoiseBwW;
  }
  if (modulation === 'fm') {
    return 2 * (freqDeviationPeakHz + msgNoiseBwW);
  }
  return 2 * msgNoiseBwW;
}

/**
 * Modulates a baseband message m(t) using AM (DSB-LC), DSB-SC, SSB (USB/LSB), or FM.
 */
export function modulateSignal(
  message: Float64Array,
  fs: number,
  opts: ModulateOptions,
  msgBwHz: number
): ModulateOutput {
  const n = message.length;
  const modulated = new Float64Array(n);
  const envelope = new Float64Array(n);

  let txMessage = message;
  if (opts.modulation === 'fm' && opts.preEmphasisEnabled) {
    const tauSec = (opts.emphasisTauUs ?? 75) * 1e-6;
    txMessage = applyPreEmphasis(message, fs, tauSec);
  }

  const fc = opts.carrierFreqHz;
  const twoPiFc = 2 * Math.PI * fc;

  if (opts.modulation === 'am') {
    const ka = opts.modIndex;
    for (let i = 0; i < n; i++) {
      const t = i / fs;
      const env = 1 + ka * txMessage[i];
      envelope[i] = Math.abs(env);
      modulated[i] = env * Math.cos(twoPiFc * t);
    }
    return {
      modulated,
      envelope,
      txMessage,
      theoreticalBwHz: 2 * msgBwHz,
    };
  }

  if (opts.modulation === 'dsb_sc') {
    for (let i = 0; i < n; i++) {
      const t = i / fs;
      envelope[i] = Math.abs(txMessage[i]);
      modulated[i] = txMessage[i] * Math.cos(twoPiFc * t);
    }
    return {
      modulated,
      envelope,
      txMessage,
      theoreticalBwHz: 2 * msgBwHz,
    };
  }

  if (opts.modulation === 'ssb_usb' || opts.modulation === 'ssb_lsb') {
    const hilb = hilbertTransform(txMessage, fs);
    const mHat = hilb.imag;
    const sign = opts.modulation === 'ssb_usb' ? -1 : 1;
    for (let i = 0; i < n; i++) {
      const t = i / fs;
      const c = Math.cos(twoPiFc * t);
      const s = Math.sin(twoPiFc * t);
      modulated[i] = txMessage[i] * c + sign * mHat[i] * s;
      envelope[i] = Math.hypot(txMessage[i], mHat[i]);
    }
    return {
      modulated,
      envelope,
      txMessage,
      theoreticalBwHz: msgBwHz,
    };
  }

  // FM: s(t) = cos(2*pi*fc*t + 2*pi*kf*\int m(tau) dtau)
  const integral = integrateSignal(txMessage, fs);
  const twoPiKf = 2 * Math.PI * opts.freqDeviationHz;
  let peakMsg = 0;
  for (let i = 0; i < n; i++) {
    const t = i / fs;
    const phi = twoPiFc * t + twoPiKf * integral[i];
    modulated[i] = Math.cos(phi);
    envelope[i] = 1.0;
    const absM = Math.abs(txMessage[i]);
    if (absM > peakMsg) peakMsg = absM;
  }

  const peakDev = opts.freqDeviationHz * peakMsg;
  return {
    modulated,
    envelope,
    txMessage,
    theoreticalBwHz: 2 * (peakDev + msgBwHz),
  };
}

export interface DemodulateOptions {
  modulation: ModulationScheme;
  receiverType: ReceiverType;
  carrierFreqHz: number;
  modIndex: number;
  freqDeviationHz: number;
  phaseErrorDeg: number;
  freqErrorHz: number;
  ifBandwidthHz: number;
  preEmphasisEnabled?: boolean;
  emphasisTauUs?: number;
  attenuationGain?: number;
  normalizeAmByIndex?: boolean;
}

export interface DemodulateOutput {
  ifFiltered: Float64Array;
  demodulated: Float64Array;
  ifLowHz: number;
  ifHighHz: number;
}

/**
 * Demodulates the received signal through:
 * 1) Sharp 1025-tap zero-phase IF bandpass filter over B_T (2W for AM/DSB-SC, W for SSB, Carson for FM)
 * 2) Envelope detector, Coherent product detector, or FM discriminator
 * 3) Sharp 1025-tap zero-phase audio W = 5 kHz LPF (+ optional de-emphasis for FM)
 */
export function demodulateSignal(
  received: Float64Array,
  fs: number,
  opts: DemodulateOptions
): DemodulateOutput {
  const n = received.length;
  const fc = opts.carrierFreqHz;

  let ifLowHz = fc - opts.ifBandwidthHz * 0.5;
  let ifHighHz = fc + opts.ifBandwidthHz * 0.5;
  if (opts.modulation === 'ssb_usb') {
    // Passband [fc - 150, fc + B_T - 150] preserves low tones down to 200 Hz with exact width B_T = W
    ifLowHz = fc - 150;
    ifHighHz = fc + Math.max(1000, opts.ifBandwidthHz) - 150;
  } else if (opts.modulation === 'ssb_lsb') {
    ifLowHz = fc - Math.max(1000, opts.ifBandwidthHz) + 150;
    ifHighHz = fc + 150;
  }

  ifLowHz = Math.max(500, ifLowHz);
  ifHighHz = Math.min(fs * 0.485, ifHighHz);

  const bpCoeffs = designSincBandpass(ifLowHz, ifHighHz, fs, 3073);
  const ifFiltered = applyFirZeroPhase(received, bpCoeffs);

  const gainComp =
    opts.attenuationGain && opts.attenuationGain > 1e-6 ? 1 / opts.attenuationGain : 1;
  const audioLpf = designSincLowpass(AUDIO_BW, fs, 3073);
  const rawDemod = new Float64Array(n);
  const normalizeAm = opts.normalizeAmByIndex ?? true;

  if (opts.receiverType === 'envelope') {
    const hilb = hilbertTransform(ifFiltered, fs);
    const ka = Math.max(opts.modIndex, 0.05);
    if (opts.modulation === 'am') {
      for (let i = 0; i < n; i++) {
        const acEnv = hilb.envelope[i] * gainComp - 1.0;
        rawDemod[i] = normalizeAm ? acEnv / ka : acEnv;
      }
    } else {
      for (let i = 0; i < n; i++) {
        rawDemod[i] = hilb.envelope[i] * gainComp;
      }
    }
    const demodulated = applyFirZeroPhase(rawDemod, audioLpf);
    return { ifFiltered, demodulated, ifLowHz, ifHighHz };
  }

  if (opts.receiverType === 'coherent') {
    const phaseErrRad = (opts.phaseErrorDeg * Math.PI) / 180;
    const fLocal = fc + opts.freqErrorHz;
    const twoPiFLocal = 2 * Math.PI * fLocal;

    const mixed = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const t = i / fs;
      mixed[i] = ifFiltered[i] * gainComp * 2 * Math.cos(twoPiFLocal * t + phaseErrRad);
    }

    const base = applyFirZeroPhase(mixed, audioLpf);
    if (opts.modulation === 'am') {
      const ka = Math.max(opts.modIndex, 0.05);
      // Remove carrier DC component cos(phaseErrRad) when freqError == 0, else mean
      let dcRef = 0;
      if (Math.abs(opts.freqErrorHz) < 1e-3) {
        dcRef = Math.cos(phaseErrRad);
      } else {
        let sum = 0;
        for (let i = 0; i < n; i++) sum += base[i];
        dcRef = sum / (n || 1);
      }
      for (let i = 0; i < n; i++) {
        const ac = base[i] - dcRef;
        base[i] = normalizeAm ? ac / ka : ac;
      }
    }
    return { ifFiltered, demodulated: base, ifLowHz, ifHighHz };
  }

  // FM Discriminator: conjugate phase-difference detector
  const hilb = hilbertTransform(ifFiltered, fs);
  const re = hilb.real;
  const im = hilb.imag;
  const kf = Math.max(opts.freqDeviationHz, 1);

  for (let i = 1; i < n; i++) {
    const cross = im[i] * re[i - 1] - re[i] * im[i - 1];
    const dot = re[i] * re[i - 1] + im[i] * im[i - 1];
    const dPhi = Math.atan2(cross, dot);
    const instFreq = (dPhi * fs) / (2 * Math.PI);
    rawDemod[i] = (instFreq - fc) / kf;
  }
  rawDemod[0] = rawDemod[1] ?? 0;

  let demodulated = applyFirZeroPhase(rawDemod, audioLpf);
  if (opts.preEmphasisEnabled) {
    const tauSec = (opts.emphasisTauUs ?? 75) * 1e-6;
    demodulated = applyDeEmphasis(demodulated, fs, tauSec);
  }
  return { ifFiltered, demodulated, ifLowHz, ifHighHz };
}
