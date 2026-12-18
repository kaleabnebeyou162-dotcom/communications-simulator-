import { signalPower } from './channel';
import { besselJ, computeSpectrum } from './fft';
import {
  applyFirZeroPhase,
  computeEmphasisTheoreticalImprovementDb,
  computeFirEnbwHz,
  designSincBandpass,
} from './filters';
import { AUDIO_BW, SimMetrics, SimParams } from './types';

/**
 * Coherently projects signal onto cos/sin at fc to measure exact carrier power P_c = (I^2 + Q^2)/2.
 */
export function measureCarrierPower(signal: Float64Array, fs: number, fc: number): number {
  const n = signal.length;
  if (n === 0) return 0;
  const twoPiFc = 2 * Math.PI * fc;
  let sumI = 0;
  let sumQ = 0;
  for (let i = 0; i < n; i++) {
    const t = i / fs;
    const v = signal[i];
    sumI += v * Math.cos(twoPiFc * t);
    sumQ += v * Math.sin(twoPiFc * t);
  }
  const ampI = (2 * sumI) / n;
  const ampQ = (2 * sumQ) / n;
  return 0.5 * (ampI * ampI + ampQ * ampQ);
}

/**
 * Measures 99% occupied power bandwidth around the carrier spectrum.
 */
export function measureOccupiedBandwidthHz(signal: Float64Array, fs: number): number {
  const spec = computeSpectrum(signal, fs, 'hann');
  const mags = spec.magLinear;
  const freqs = spec.freqsHz;
  let totalEnergy = 0;
  const power = new Float64Array(mags.length);
  for (let i = 0; i < mags.length; i++) {
    const p = mags[i] * mags[i];
    power[i] = p;
    totalEnergy += p;
  }
  if (totalEnergy <= 1e-18) return 0;

  let cum = 0;
  let fLow = freqs[0];
  let fHigh = freqs[freqs.length - 1];
  const lowThresh = 0.005 * totalEnergy;
  const highThresh = 0.995 * totalEnergy;

  let foundLow = false;
  for (let i = 0; i < power.length; i++) {
    cum += power[i];
    if (!foundLow && cum >= lowThresh) {
      fLow = freqs[i];
      foundLow = true;
    }
    if (cum >= highThresh) {
      fHigh = freqs[i];
      break;
    }
  }
  return Math.max(0, fHigh - fLow);
}

export interface MetricsInput {
  params: SimParams;
  fs: number;
  message: Float64Array;
  txMessage: Float64Array;
  modulated: Float64Array;
  cleanReceived: Float64Array;
  noise: Float64Array;
  demodClean: Float64Array;
  demodulated: Float64Array;
  ifLowHz: number;
  ifHighHz: number;
  theoreticalBwHz: number;
}

/**
 * Computes measured power, bandwidth, efficiency, and pre/post-detection SNR
 * from the actual simulated signal buffers alongside exact textbook theoretical values.
 *
 * Definitions:
 * - Message bandwidth W = 5000 Hz (AUDIO_BW).
 * - Channel SNR_C = P_T / (N_0 * W) over W.
 * - Pre-detection IF bandwidth B_T = 2W (AM, DSB-SC), W (SSB), or 2(df_peak + W) (FM).
 * - Output SNR_o measured over W = 5000 Hz.
 */
export function computeAllMetrics(inp: MetricsInput): SimMetrics {
  const {
    params,
    fs,
    message,
    txMessage,
    modulated,
    cleanReceived,
    noise,
    demodClean,
    demodulated,
    ifLowHz,
    ifHighHz,
    theoreticalBwHz,
  } = inp;

  const totalPowerW = signalPower(modulated);
  const measuredCarrierW = measureCarrierPower(modulated, fs, params.carrierFreqHz);
  const carrierPowerW = Math.min(totalPowerW, measuredCarrierW);
  const sidebandPowerW = Math.max(0, totalPowerW - carrierPowerW);
  const efficiencyPct = totalPowerW > 1e-12 ? (sidebandPowerW / totalPowerW) * 100 : 0;

  const msgPower = signalPower(message);
  let maxMsgAbs = 0;
  let maxTxMsgAbs = 0;
  for (let i = 0; i < message.length; i++) {
    const a = Math.abs(message[i]);
    if (a > maxMsgAbs) maxMsgAbs = a;
    const b = Math.abs(txMessage[i]);
    if (b > maxTxMsgAbs) maxTxMsgAbs = b;
  }

  const effectiveModIndex = params.modIndex * maxMsgAbs;
  const effectiveBeta =
    (params.freqDeviationHz * maxTxMsgAbs) / Math.max(params.messageFreqHz, 1);
  const effectiveBetaBw = (params.freqDeviationHz * maxTxMsgAbs) / AUDIO_BW;

  let theoreticalEfficiencyPct: number | null = 100;
  let theoreticalTotalPowerW = 0.5 * msgPower;
  let theoreticalCarrierPowerW = 0;

  if (params.modulation === 'am') {
    const muSqPm = params.modIndex * params.modIndex * msgPower;
    theoreticalEfficiencyPct = (muSqPm / (1 + muSqPm)) * 100;
    theoreticalCarrierPowerW = 0.5;
    theoreticalTotalPowerW = 0.5 * (1 + muSqPm);
  } else if (params.modulation === 'dsb_sc') {
    theoreticalTotalPowerW = 0.5 * msgPower;
    theoreticalCarrierPowerW = 0;
    theoreticalEfficiencyPct = 100;
  } else if (params.modulation === 'ssb_usb' || params.modulation === 'ssb_lsb') {
    theoreticalTotalPowerW = msgPower;
    theoreticalCarrierPowerW = 0;
    theoreticalEfficiencyPct = 100;
  } else {
    theoreticalEfficiencyPct = null;
    theoreticalTotalPowerW = 0.5;
    theoreticalCarrierPowerW = 0.5 * Math.pow(besselJ(0, effectiveBeta), 2);
  }

  const occupiedBwHz = measureOccupiedBandwidthHz(modulated, fs);

  // Pre-detection SNR measured at the IF bandpass filter output (sharp 3073-tap BPF)
  const bpCoeffs = designSincBandpass(ifLowHz, ifHighHz, fs, 3073);
  const cleanIf = applyFirZeroPhase(cleanReceived, bpCoeffs);
  const noiseIf = applyFirZeroPhase(noise, bpCoeffs);

  const cleanIfPower = signalPower(cleanIf);
  const noiseIfPower = signalPower(noiseIf);

  const preDetectionSnrDb =
    !params.awgnEnabled || noiseIfPower <= 1e-18
      ? Infinity
      : 10 * Math.log10(cleanIfPower / noiseIfPower);

  const ifNoiseBandwidthHz = Math.max(200, ifHighHz - ifLowHz);
  const enbwIf = computeFirEnbwHz(bpCoeffs, fs);
  void enbwIf;

  // Channel SNR_C = P_rx / (N_0 * W) directly over W = AUDIO_BW
  const noiseChPower = signalPower(noise);
  const rxPower = signalPower(cleanReceived);
  const nyquistBw = fs * 0.5;
  const audioNoiseFactor = AUDIO_BW / nyquistBw; // (N_0 * W) / (N_0 * fs/2)

  const carrierToNoiseRatioGammaDb =
    !params.awgnEnabled || noiseChPower <= 1e-18
      ? Infinity
      : 10 * Math.log10(rxPower / (noiseChPower * audioNoiseFactor));

  const theoreticalPreSnrDb = !params.awgnEnabled
    ? Infinity
    : params.snrDb + 10 * Math.log10(AUDIO_BW / ifNoiseBandwidthHz);

  // Post-detection Output SNR measured over W = 5 kHz
  const residualNoise = new Float64Array(demodulated.length);
  for (let i = 0; i < demodulated.length; i++) {
    residualNoise[i] = demodulated[i] - demodClean[i];
  }
  const demodCleanPower = signalPower(demodClean);
  const demodNoisePower = signalPower(residualNoise);

  const outputSnrDb =
    !params.awgnEnabled || demodNoisePower <= 1e-18
      ? Infinity
      : 10 * Math.log10(Math.max(demodCleanPower, 1e-18) / demodNoisePower);

  const isOvermodulatedEnvelope =
    params.modulation === 'am' &&
    params.receiverType === 'envelope' &&
    effectiveModIndex > 1.0 + 1e-6;

  let theoreticalOutputSnrDb = Infinity;
  let theoreticalOutputSnrApplicable = !isOvermodulatedEnvelope;

  if (params.awgnEnabled && theoreticalOutputSnrApplicable) {
    const snrCLinear = Math.pow(10, params.snrDb / 10);
    if (
      params.modulation === 'dsb_sc' ||
      params.modulation === 'ssb_usb' ||
      params.modulation === 'ssb_lsb'
    ) {
      const phaseLoss =
        params.receiverType === 'coherent'
          ? Math.pow(Math.cos((params.phaseErrorDeg * Math.PI) / 180), 2)
          : 1;
      theoreticalOutputSnrDb = 10 * Math.log10(Math.max(snrCLinear * phaseLoss, 1e-9));
    } else if (params.modulation === 'am') {
      // AM envelope or coherent: SNR_o = [mu^2 P_m,norm / (1 + mu^2 P_m,norm)] * SNR_C
      // Notice ka^2 * P_m == mu^2 * P_m,norm identically for any message amplitude.
      const muSqPm = params.modIndex * params.modIndex * msgPower;
      const eta = muSqPm / (1 + muSqPm);
      theoreticalOutputSnrDb = 10 * Math.log10(Math.max(eta * snrCLinear, 1e-9));
    } else {
      // FM above threshold: SNR_o = 3 * (kf^2 * P_m / W^2) * G_de * SNR_C
      // Because H_pe(f) * H_de(f) = 1, recovered signal power is P_m (from `message`,
      // not pre-emphasized `txMessage`), and de-emphasis reduces noise power by G_de.
      const msgBetaBw = (params.freqDeviationHz * maxMsgAbs) / AUDIO_BW;
      const normPm = maxMsgAbs > 1e-6 ? msgPower / (maxMsgAbs * maxMsgAbs) : 0.5;
      let fmGain = 3 * msgBetaBw * msgBetaBw * normPm;
      if (params.preEmphasisEnabled) {
        const tauSec = (params.emphasisTauUs ?? 75) * 1e-6;
        const emphGainDb = computeEmphasisTheoreticalImprovementDb(AUDIO_BW, tauSec);
        fmGain *= Math.pow(10, emphGainDb / 10);
      }
      theoreticalOutputSnrDb = 10 * Math.log10(Math.max(fmGain * snrCLinear, 1e-9));
    }
  } else if (!theoreticalOutputSnrApplicable) {
    theoreticalOutputSnrDb = NaN;
  }

  const snrImprovementDb =
    params.awgnEnabled && Number.isFinite(outputSnrDb) ? outputSnrDb - params.snrDb : 0;
  const theoreticalSnrImprovementDb =
    params.awgnEnabled &&
    theoreticalOutputSnrApplicable &&
    Number.isFinite(theoreticalOutputSnrDb)
      ? theoreticalOutputSnrDb - params.snrDb
      : null;

  return {
    totalPowerW,
    theoreticalTotalPowerW,
    carrierPowerW,
    theoreticalCarrierPowerW,
    sidebandPowerW,
    efficiencyPct,
    theoreticalEfficiencyPct,
    occupiedBwHz,
    theoreticalBwHz,
    ifNoiseBandwidthHz,
    messageBandwidthWHz: AUDIO_BW,
    preDetectionSnrDb,
    theoreticalPreSnrDb,
    outputSnrDb,
    theoreticalOutputSnrDb,
    theoreticalOutputSnrApplicable,
    snrImprovementDb,
    theoreticalSnrImprovementDb,
    effectiveModIndex,
    effectiveBeta,
    effectiveBetaBw,
    carrierToNoiseRatioGammaDb,
  };
}
