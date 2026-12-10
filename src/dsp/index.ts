/*
 * ============================================================================
 * CommLab DSP — Pipeline & Module Architecture (Stage 1)
 * ============================================================================
 *
 * DSP PIPELINE (fs = 200 kHz, N = 8192 samples / frame, df = 24.414 Hz):
 *   1. Baseband Source (src/dsp/signals.ts, src/dsp/resample.ts):
 *      - Synthesizes sine / triangle / pulse waveforms, or slices uploaded
 *        audio/video audio tracks resampled to 200 kHz and band-limited to 5 kHz.
 *   2. Modulation (src/dsp/modulation.ts, src/dsp/fft.ts):
 *      - AM (DSB-LC), DSB-SC, SSB (USB/LSB via FFT Hilbert transform), or
 *        FM (cumulative trapezoidal integration -> instantaneous phase).
 *   3. Channel (src/dsp/channel.ts):
 *      - Linear path attenuation (dB) + Box-Muller AWGN scaled to Channel SNR.
 *   4. Receiver & Demodulation (src/dsp/modulation.ts, src/dsp/filters.ts):
 *      - Blackman-windowed sinc IF bandpass filter -> Envelope detector,
 *        Coherent product detector (with phase/freq error), or Conjugate-phase
 *        FM discriminator + 5 kHz zero-phase LPF (+ optional 75 us de-emphasis).
 *   5. Analysis & Metrics (src/dsp/metrics.ts, src/dsp/fft.ts):
 *      - Hann-windowed FFT spectrum (dBV), Hilbert analytic signal & phasor,
 *        measured 99% occupied BW, carrier/sideband power, efficiency, and
 *        measured pre-/post-detection SNR compared with textbook theory.
 *
 * FILE / MODULE STRUCTURE:
 *   src/dsp/          -> Core DSP library (types, fft, filters, resample,
 *                        signals, modulation, channel, metrics, index)
 *   src/state/        -> Shared SimulationContext (20 fps throttled compute,
 *                        Web Audio playback, media buffers, global Reset)
 *   src/components/   -> Reusable Canvas Plot (title, units, legend, crosshair),
 *                        Controls (sliders/toggles/readouts), always-visible HelpPanel
 *   src/modules/      -> 10 topic views: SimulatorTab, TransformationsTab,
 *                        CoherentAmTab, FmBesselTab, SuperhetTab, AwgnSnrTab,
 *                        FmThresholdTab, LinkBudgetTab, ReceiverChainTab, MediaTab
 * ============================================================================
 */

import { applyChannel } from './channel';
import { computeSpectrum, hilbertTransform } from './fft';
import { computeAllMetrics } from './metrics';
import {
  demodulateSignal,
  getIfNoiseBandwidthHz,
  getMessageBandwidthHz,
  modulateSignal,
} from './modulation';
import { resampleSignal } from './resample';
import { generateMessageSignal } from './signals';
import { AUDIO_BW, FS, N_SAMPLES, SimParams, SimResult } from './types';

export * from './types';
export * from './fft';
export * from './filters';
export * from './resample';
export * from './signals';
export * from './modulation';
export * from './channel';
export * from './metrics';

export const DEFAULT_SIM_PARAMS: SimParams = {
  inputType: 'sine',
  messageFreqHz: 1000,
  messageAmpV: 1.0,
  dutyCyclePct: 50,

  modulation: 'am',
  carrierFreqHz: 50_000,
  modIndex: 0.8,
  freqDeviationHz: 5000,
  receiverType: 'envelope',
  phaseErrorDeg: 0,
  freqErrorHz: 0,
  preEmphasisEnabled: false,
  emphasisTauUs: 75,

  attenuationDb: 0,
  awgnEnabled: true,
  snrDb: 25,
};

/**
 * Executes one complete end-to-end simulation frame at fs = 200 kHz.
 */
export function runSimulationFrame(
  params: SimParams,
  audioSamples200k?: Float64Array | null,
  audioOffsetSamples = 0,
  noiseSeed = 2026
): SimResult {
  const { timeSec, message } = generateMessageSignal(
    {
      inputType: params.inputType,
      freqHz: params.messageFreqHz,
      ampV: params.messageAmpV,
      dutyCyclePct: params.dutyCyclePct,
      audioSamples200k,
      audioOffsetSamples,
    },
    FS,
    N_SAMPLES
  );

  const msgBwHz = getMessageBandwidthHz(params.inputType, params.messageFreqHz);

  const modOut = modulateSignal(
    message,
    FS,
    {
      modulation: params.modulation,
      carrierFreqHz: params.carrierFreqHz,
      modIndex: params.modIndex,
      freqDeviationHz: params.freqDeviationHz,
      preEmphasisEnabled: params.preEmphasisEnabled,
      emphasisTauUs: params.emphasisTauUs,
    },
    msgBwHz
  );

  const chanOut = applyChannel(
    modOut.modulated,
    params.attenuationDb,
    params.awgnEnabled,
    params.snrDb,
    noiseSeed,
    AUDIO_BW,
    FS
  );

  let maxTxMsg = 0;
  for (let i = 0; i < modOut.txMessage.length; i++) {
    const a = Math.abs(modOut.txMessage[i]);
    if (a > maxTxMsg) maxTxMsg = a;
  }

  const ifBandwidthHz = getIfNoiseBandwidthHz(
    params.modulation,
    params.freqDeviationHz * maxTxMsg,
    AUDIO_BW
  );

  const demodOpts = {
    modulation: params.modulation,
    receiverType: params.receiverType,
    carrierFreqHz: params.carrierFreqHz,
    modIndex: params.modIndex,
    freqDeviationHz: params.freqDeviationHz,
    phaseErrorDeg: params.phaseErrorDeg,
    freqErrorHz: params.freqErrorHz,
    ifBandwidthHz,
    preEmphasisEnabled: params.preEmphasisEnabled,
    emphasisTauUs: params.emphasisTauUs,
    attenuationGain: chanOut.attenuationGain,
  };

  // Clean demodulation (for exact residual noise & output SNR measurement)
  const cleanDemodOut = demodulateSignal(chanOut.cleanReceived, FS, demodOpts);
  // Actual noisy demodulation
  const noisyDemodOut = demodulateSignal(chanOut.received, FS, demodOpts);

  const messageSpectrum = computeSpectrum(message, FS, 'hann');
  const modulatedSpectrum = computeSpectrum(modOut.modulated, FS, 'hann');
  const receivedSpectrum = computeSpectrum(chanOut.received, FS, 'hann');
  const demodSpectrum = computeSpectrum(noisyDemodOut.demodulated, FS, 'hann');

  const messageHilbert = hilbertTransform(message, FS);
  const modulatedHilbert = hilbertTransform(modOut.modulated, FS);

  const metrics = computeAllMetrics({
    params,
    fs: FS,
    message,
    txMessage: modOut.txMessage,
    modulated: modOut.modulated,
    cleanReceived: chanOut.cleanReceived,
    noise: chanOut.noise,
    demodClean: cleanDemodOut.demodulated,
    demodulated: noisyDemodOut.demodulated,
    ifLowHz: noisyDemodOut.ifLowHz,
    ifHighHz: noisyDemodOut.ifHighHz,
    theoreticalBwHz: modOut.theoreticalBwHz,
  });

  return {
    timeSec,
    message,
    modulated: modOut.modulated,
    modulatedEnvelope: modOut.envelope,
    cleanReceived: chanOut.cleanReceived,
    noise: chanOut.noise,
    received: chanOut.received,
    ifFiltered: noisyDemodOut.ifFiltered,
    demodulated: noisyDemodOut.demodulated,
    demodClean: cleanDemodOut.demodulated,
    messageSpectrum,
    modulatedSpectrum,
    receivedSpectrum,
    demodSpectrum,
    messageHilbert,
    modulatedHilbert,
    metrics,
  };
}

/**
 * Processes an uploaded audio clip (already at fs = 200 kHz, band-limited to 5 kHz)
 * through the active modulation, channel, and demodulation system in chunked blocks,
 * returning recovered audio resampled to playbackSampleRate (e.g. 48 kHz) for Web Audio.
 */
export async function processAudioThroughSystem(
  audio200k: Float64Array,
  params: SimParams,
  playbackSampleRate: number,
  onProgress?: (pct: number) => void
): Promise<{
  originalPlayback: Float32Array;
  recoveredPlayback: Float32Array;
  measuredOutputSnrDb: number;
}> {
  const chunkLen = 16384; // power of 2 for FFT Hilbert/Modulation
  const overlap = 1024;
  const step = chunkLen - overlap;
  const totalLen = audio200k.length;
  const recovered200k = new Float64Array(totalLen);
  const cleanRecovered200k = new Float64Array(totalLen);

  const ifBandwidthHz = getIfNoiseBandwidthHz(
    params.modulation,
    params.freqDeviationHz,
    AUDIO_BW
  );

  let pos = 0;
  let chunkIdx = 0;
  while (pos < totalLen) {
    const chunk = new Float64Array(chunkLen);
    const copyLen = Math.min(chunkLen, totalLen - pos);
    for (let i = 0; i < copyLen; i++) {
      chunk[i] = audio200k[pos + i] * params.messageAmpV;
    }

    const modOut = modulateSignal(
      chunk,
      FS,
      {
        modulation: params.modulation,
        carrierFreqHz: params.carrierFreqHz,
        modIndex: params.modIndex,
        freqDeviationHz: params.freqDeviationHz,
        preEmphasisEnabled: params.preEmphasisEnabled,
        emphasisTauUs: params.emphasisTauUs,
      },
      AUDIO_BW
    );

    const chanOut = applyChannel(
      modOut.modulated,
      params.attenuationDb,
      params.awgnEnabled,
      params.snrDb,
      5000 + chunkIdx * 97,
      AUDIO_BW,
      FS
    );

    const demodOpts = {
      modulation: params.modulation,
      receiverType: params.receiverType,
      carrierFreqHz: params.carrierFreqHz,
      modIndex: params.modIndex,
      freqDeviationHz: params.freqDeviationHz,
      phaseErrorDeg: params.phaseErrorDeg,
      freqErrorHz: params.freqErrorHz,
      ifBandwidthHz,
      preEmphasisEnabled: params.preEmphasisEnabled,
      emphasisTauUs: params.emphasisTauUs,
      attenuationGain: chanOut.attenuationGain,
    };

    const cleanDemod = demodulateSignal(chanOut.cleanReceived, FS, demodOpts);
    const noisyDemod = demodulateSignal(chanOut.received, FS, demodOpts);

    // Keep interior valid samples (discard edge transient from overlap)
    const startOffset = pos === 0 ? 0 : overlap >> 1;
    const endOffset = pos + chunkLen >= totalLen ? copyLen : chunkLen - (overlap >> 1);
    for (let i = startOffset; i < endOffset && pos + i < totalLen; i++) {
      recovered200k[pos + i] = noisyDemod.demodulated[i];
      cleanRecovered200k[pos + i] = cleanDemod.demodulated[i];
    }

    pos += step;
    chunkIdx++;
    if (onProgress) {
      onProgress(Math.min(99, Math.round((pos / totalLen) * 100)));
    }
    // Yield to browser UI thread every 4 chunks
    if (chunkIdx % 4 === 0) {
      await new Promise((r) => setTimeout(r, 0));
    }
  }

  // Compute real clip SNR
  let sigSum = 0;
  let errSum = 0;
  for (let i = 0; i < totalLen; i++) {
    const c = cleanRecovered200k[i];
    const e = recovered200k[i] - c;
    sigSum += c * c;
    errSum += e * e;
  }
  const measuredOutputSnrDb =
    !params.awgnEnabled || errSum <= 1e-18 ? Infinity : 10 * Math.log10(sigSum / errSum);

  // Resample original (scaled by ampV) and recovered back to Web Audio sample rate
  const origScaled = new Float64Array(totalLen);
  for (let i = 0; i < totalLen; i++) {
    origScaled[i] = audio200k[i] * params.messageAmpV;
  }

  const origDown = resampleSignal(origScaled, FS, playbackSampleRate);
  const recDown = resampleSignal(recovered200k, FS, playbackSampleRate);

  // Soft-clip playback to [-1, 1] for Web Audio safety
  const originalPlayback = new Float32Array(origDown.length);
  const recoveredPlayback = new Float32Array(recDown.length);
  for (let i = 0; i < origDown.length; i++) {
    originalPlayback[i] = Math.max(-1, Math.min(1, origDown[i]));
  }
  for (let i = 0; i < recDown.length; i++) {
    recoveredPlayback[i] = Math.max(-1, Math.min(1, recDown[i]));
  }

  if (onProgress) onProgress(100);
  return { originalPlayback, recoveredPlayback, measuredOutputSnrDb };
}
