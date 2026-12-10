export const FS = 200_000; // 200 kHz simulation sample rate
export const N_SAMPLES = 8192; // 40.96 ms per simulation window (df = 24.414 Hz)
export const AUDIO_BW = 5_000; // 5 kHz audio band-limit

export type InputSignalType = 'sine' | 'triangle' | 'pulse' | 'audio';

export type ModulationScheme = 'am' | 'dsb_sc' | 'ssb_usb' | 'ssb_lsb' | 'fm';

export type ReceiverType = 'envelope' | 'coherent' | 'fm_discriminator';

export type TabId =
  | 'simulator'
  | 'transforms'
  | 'coherent'
  | 'fm_bessel'
  | 'superhet'
  | 'awgn_snr'
  | 'fm_threshold'
  | 'link_budget'
  | 'receiver_chain'
  | 'media';

export interface SimParams {
  // INPUT
  inputType: InputSignalType;
  messageFreqHz: number;
  messageAmpV: number;
  dutyCyclePct: number;

  // SYSTEM
  modulation: ModulationScheme;
  carrierFreqHz: number;
  modIndex: number; // AM modulation index mu
  freqDeviationHz: number; // FM peak frequency deviation per volt (kf)
  receiverType: ReceiverType;
  phaseErrorDeg: number; // Coherent receiver phase error
  freqErrorHz: number; // Coherent receiver frequency offset
  preEmphasisEnabled: boolean; // FM pre-emphasis / de-emphasis toggle
  emphasisTauUs: number; // Pre-/de-emphasis time constant in microseconds (default 75 us)

  // CHANNEL
  attenuationDb: number;
  awgnEnabled: boolean;
  snrDb: number; // Channel SNR_C = P_T / (N0 * W) over message bandwidth W = 5 kHz (-10 to 60 dB)
}

export interface SpectrumData {
  freqsHz: Float64Array;
  magDb: Float64Array;
  magLinear: Float64Array;
}

export interface HilbertData {
  real: Float64Array;
  imag: Float64Array;
  envelope: Float64Array;
  instPhaseRad: Float64Array;
  instFreqHz: Float64Array;
}

export interface SimMetrics {
  totalPowerW: number;
  theoreticalTotalPowerW: number;
  carrierPowerW: number;
  theoreticalCarrierPowerW: number;
  sidebandPowerW: number;
  efficiencyPct: number;
  theoreticalEfficiencyPct: number | null;
  occupiedBwHz: number;
  theoreticalBwHz: number;
  ifNoiseBandwidthHz: number;
  messageBandwidthWHz: number;
  preDetectionSnrDb: number;
  theoreticalPreSnrDb: number;
  outputSnrDb: number;
  theoreticalOutputSnrDb: number;
  theoreticalOutputSnrApplicable: boolean;
  snrImprovementDb: number;
  theoreticalSnrImprovementDb: number | null;
  effectiveModIndex: number;
  effectiveBeta: number; // Tone modulation index df / fm
  effectiveBetaBw: number; // Deviation ratio D = df / W
  carrierToNoiseRatioGammaDb: number;
}

export interface SimResult {
  timeSec: Float64Array;
  message: Float64Array;
  modulated: Float64Array;
  modulatedEnvelope: Float64Array;
  cleanReceived: Float64Array;
  noise: Float64Array;
  received: Float64Array;
  ifFiltered: Float64Array;
  demodulated: Float64Array;
  demodClean: Float64Array;

  messageSpectrum: SpectrumData;
  modulatedSpectrum: SpectrumData;
  receivedSpectrum: SpectrumData;
  demodSpectrum: SpectrumData;

  messageHilbert: HilbertData;
  modulatedHilbert: HilbertData;

  metrics: SimMetrics;
}

export interface AudioClipData {
  name: string;
  sourceType: 'audio' | 'video';
  durationSec: number;
  originalSampleRate: number;
  originalSamples: Float32Array;
  resampled200k: Float64Array;
  videoUrl?: string;
}
