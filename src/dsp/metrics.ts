import { signalPower } from './channel';
import { computeSpectrum } from './fft';
import { applyFirZeroPhase, designSincBandpass } from './filters';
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
 * from the actual simulated signal buffers alongside textbook theoretical values.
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

  // Theoretical power efficiency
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

  let theoreticalEfficiencyPct: number | null = 100;
  if (params.modulation === 'am') {
    const muSqPm = params.modIndex * params.modIndex * msgPower;
    theoreticalEfficiencyPct = (muSqPm / (1 + muSqPm)) * 100;
  } else if (params.modulation === 'fm') {
    theoreticalEfficiencyPct = null; // FM constant envelope; sidebands carry info, J_0(beta)^2 in carrier
  }

  const occupiedBwHz = measureOccupiedBandwidthHz(modulated, fs);

  // Pre-detection SNR measured at the IF bandpass filter output
  const bpCoeffs = designSincBandpass(ifLowHz, ifHighHz, fs, 161);
  const cleanIf = applyFirZeroPhase(cleanReceived, bpCoeffs);
  const noiseIf = applyFirZeroPhase(noise, bpCoeffs);

  const cleanIfPower = signalPower(cleanIf);
  const noiseIfPower = signalPower(noiseIf);

  const preDetectionSnrDb =
    !params.awgnEnabled || noiseIfPower <= 1e-18
      ? Infinity
      : 10 * Math.log10(cleanIfPower / noiseIfPower);

  const ifBw = Math.max(200, ifHighHz - ifLowHz);
  const nyquistBw = fs * 0.5;
  const theoreticalPreSnrDb = !params.awgnEnabled
    ? Infinity
    : params.snrDb + 10 * Math.log10(nyquistBw / ifBw);

  // Post-detection Output SNR measured from actual demodulator output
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

  // Textbook gamma = P_rx / (N_0 * W_audio), where N_0 = P_noise_ch / (fs/2)
  const noiseChPower = signalPower(noise);
  const rxPower = signalPower(cleanReceived);
  const msgPassBw =
    params.inputType === 'audio' ? AUDIO_BW : Math.min(AUDIO_BW, Math.max(params.messageFreqHz, 500));
  void msgPassBw;
  const audioNoiseFactor = AUDIO_BW / nyquistBw; // N_0 * W / P_noise_ch

  const carrierToNoiseRatioGammaDb =
    !params.awgnEnabled || noiseChPower <= 1e-18
      ? Infinity
      : 10 * Math.log10(rxPower / (noiseChPower * audioNoiseFactor));

  let theoreticalOutputSnrDb = Infinity;
  if (params.awgnEnabled) {
    const gammaLinear = Math.pow(10, carrierToNoiseRatioGammaDb / 10);
    if (params.modulation === 'dsb_sc' || params.modulation === 'ssb_usb' || params.modulation === 'ssb_lsb') {
      // Coherent DSB-SC & SSB: SNR_o = gamma (assuming zero phase error)
      const phaseLoss =
        params.receiverType === 'coherent'
          ? Math.pow(Math.cos((params.phaseErrorDeg * Math.PI) / 180), 2)
          : 1;
      theoreticalOutputSnrDb = 10 * Math.log10(Math.max(gammaLinear * phaseLoss, 1e-9));
    } else if (params.modulation === 'am') {
      const muSqPm = params.modIndex * params.modIndex * msgPower;
      const eta = muSqPm / (1 + muSqPm);
      theoreticalOutputSnrDb = 10 * Math.log10(Math.max(eta * gammaLinear, 1e-9));
    } else {
      // FM: SNR_o = 3 * beta^2 * (P_m / V_p^2) * gamma (above threshold ~10 dB CNR_IF)
      const normPm = maxTxMsgAbs > 1e-6 ? signalPower(txMessage) / (maxTxMsgAbs * maxTxMsgAbs) : 0.5;
      const fmGain = 3 * effectiveBeta * effectiveBeta * normPm;
      theoreticalOutputSnrDb = 10 * Math.log10(Math.max(fmGain * gammaLinear, 1e-9));
    }
  }

  return {
    totalPowerW,
    carrierPowerW,
    sidebandPowerW,
    efficiencyPct,
    theoreticalEfficiencyPct,
    occupiedBwHz,
    theoreticalBwHz,
    preDetectionSnrDb,
    theoreticalPreSnrDb,
    outputSnrDb,
    theoreticalOutputSnrDb,
    effectiveModIndex,
    effectiveBeta,
    carrierToNoiseRatioGammaDb,
  };
}
