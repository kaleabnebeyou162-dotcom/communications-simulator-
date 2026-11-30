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
    txMessage = applyPreEmphasis(message, fs);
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
  attenuationGain?: number;
}

export interface DemodulateOutput {
  ifFiltered: Float64Array;
  demodulated: Float64Array;
  ifLowHz: number;
  ifHighHz: number;
}

/**
 * Demodulates the received signal through:
 * 1) Receiver IF bandpass filter centered at fc (or offset for SSB)
 * 2) Envelope detector, Coherent product detector, or FM discriminator
 * 3) Audio 5 kHz LPF (+ optional 75 us de-emphasis for FM)
 */
export function demodulateSignal(
  received: Float64Array,
  fs: number,
  opts: DemodulateOptions
): DemodulateOutput {
  const n = received.length;
  const fc = opts.carrierFreqHz;
  const halfBw = Math.max(2000, opts.ifBandwidthHz * 0.5);

  let ifLowHz = fc - halfBw;
  let ifHighHz = fc + halfBw;
  if (opts.modulation === 'ssb_usb') {
    ifLowHz = fc - 600;
    ifHighHz = fc + Math.max(3000, opts.ifBandwidthHz + 600);
  } else if (opts.modulation === 'ssb_lsb') {
    ifLowHz = fc - Math.max(3000, opts.ifBandwidthHz + 600);
    ifHighHz = fc + 600;
  }

  ifLowHz = Math.max(1000, ifLowHz);
  ifHighHz = Math.min(fs * 0.48, ifHighHz);

  const bpCoeffs = designSincBandpass(ifLowHz, ifHighHz, fs, 161);
  const ifFiltered = applyFirZeroPhase(received, bpCoeffs);

  const gainComp = opts.attenuationGain && opts.attenuationGain > 1e-6 ? 1 / opts.attenuationGain : 1;
  const audioLpf = designSincLowpass(AUDIO_BW, fs, 129);
  const rawDemod = new Float64Array(n);

  if (opts.receiverType === 'envelope') {
    const hilb = hilbertTransform(ifFiltered, fs);
    const ka = Math.max(opts.modIndex, 0.05);
    if (opts.modulation === 'am') {
      for (let i = 0; i < n; i++) {
        rawDemod[i] = (hilb.envelope[i] * gainComp - 1.0) / ka;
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
      // Remove DC carrier term: when freqError == 0, DC is cos(phaseErrRad).
      // Subtract 1*cos(phaseErrRad) or mean so residual beat remains visible if freqError != 0!
      const dcRef = Math.abs(opts.freqErrorHz) < 1e-3 ? Math.cos(phaseErrRad) : 0;
      for (let i = 0; i < n; i++) {
        base[i] = (base[i] - dcRef) / ka;
      }
    } else if (opts.modulation === 'ssb_usb' || opts.modulation === 'ssb_lsb') {
      // SSB modulated signal has amplitude 0.5 per sideband relative to DSB-SC?
      // Wait: s(t) = m(t)cos(wc t) - m_hat(t)sin(wc t).
      // Multiply by 2*cos(wc t) -> m(t)[1 + cos(2wc t)] - m_hat(t)sin(2wc t) -> LPF gives m(t) with gain 1!
    }
    return { ifFiltered, demodulated: base, ifLowHz, ifHighHz };
  }

  // FM Discriminator: conjugate phase-difference detector
  const hilb = hilbertTransform(ifFiltered, fs);
  const re = hilb.real;
  const im = hilb.imag;
  const kf = Math.max(opts.freqDeviationHz, 1);
  const scale = fs / (2 * Math.PI * kf);

  for (let i = 1; i < n; i++) {
    const cross = im[i] * re[i - 1] - re[i] * im[i - 1];
    const dot = re[i] * re[i - 1] + im[i] * im[i - 1];
    const dPhi = Math.atan2(cross, dot);
    const instFreq = (dPhi * fs) / (2 * Math.PI);
    rawDemod[i] = (instFreq - fc) / kf;
  }
  rawDemod[0] = rawDemod[1] ?? 0;
  void scale;

  let demodulated = applyFirZeroPhase(rawDemod, audioLpf);
  if (opts.preEmphasisEnabled) {
    demodulated = applyDeEmphasis(demodulated, fs);
  }
  return { ifFiltered, demodulated, ifLowHz, ifHighHz };
}
