import {
  AUDIO_BW,
  FS,
  ModulationScheme,
  ReceiverType,
  SimParams,
  applyChannel,
  computeEmphasisTheoreticalImprovementDb,
  demodulateSignal,
  getIfNoiseBandwidthHz,
  modulateSignal,
  runSimulationFrame,
} from '../dsp';

export type SnrSweepScheme = 'am' | 'dsb_sc' | 'ssb_usb' | 'fm';

export interface SnrSweepPoint {
  snrCDb: number;
  preDetectionSnrDb: number;
  theoreticalPreSnrDb: number;
  outputSnrDb: number;
  theoreticalOutputSnrDb: number | null;
  snrImprovementDb: number;
  theoreticalSnrImprovementDb: number | null;
}

export interface SnrSweepResult {
  snrPoints: number[];
  schemes: Record<SnrSweepScheme, SnrSweepPoint[]>;
}

export interface FmThresholdPoint {
  snrCDb: number;
  ifCnrDb: number;
  fmMeasuredDb: number;
  fmTheoryDb: number;
  amMeasuredDb: number;
  amTheoryDb: number;
}

export interface FmThresholdSweepResult {
  points: FmThresholdPoint[];
  kneeSnrCDb: number | null;
  kneeIfCnrDb: number | null;
  thresholdBoundarySnrCDb: number;
  ifBwHz: number;
  emphTheoreticalGainDb: number;
}

export interface VideoFrameSimResult {
  reconstructedPixels: Uint8ClampedArray;
  psnrDb: number;
  mse: number;
  measuredOutputSnrDb: number;
}

export type WorkerRequest =
  | {
      id: number;
      task: 'snr_sweep';
      baseParams: SimParams;
      schemes: SnrSweepScheme[];
    }
  | {
      id: number;
      task: 'fm_threshold_sweep';
      betaW: number;
      fmHz: number;
      emphasisOn: boolean;
      emphasisTauUs: number;
      amModIndex: number;
    }
  | {
      id: number;
      task: 'video_frame_sim';
      pixels: Uint8ClampedArray;
      width: number;
      height: number;
      params: SimParams;
    };

export type WorkerResponse =
  | { id: number; type: 'progress'; pct: number }
  | { id: number; type: 'result'; task: 'snr_sweep'; data: SnrSweepResult }
  | { id: number; type: 'result'; task: 'fm_threshold_sweep'; data: FmThresholdSweepResult }
  | { id: number; type: 'result'; task: 'video_frame_sim'; data: VideoFrameSimResult };

function defaultReceiverFor(scheme: ModulationScheme): ReceiverType {
  if (scheme === 'am') return 'envelope';
  if (scheme === 'fm') return 'fm_discriminator';
  return 'coherent';
}

function runSnrSweep(
  id: number,
  baseParams: SimParams,
  schemes: SnrSweepScheme[]
): SnrSweepResult {
  const snrPoints: number[] = [];
  for (let s = -5; s <= 40; s += 3) {
    snrPoints.push(s);
  }

  const out: Record<SnrSweepScheme, SnrSweepPoint[]> = {
    am: [],
    dsb_sc: [],
    ssb_usb: [],
    fm: [],
  };

  const totalSteps = Math.max(1, schemes.length * snrPoints.length);
  let stepDone = 0;

  for (const scheme of schemes) {
    const rx = defaultReceiverFor(scheme);
    for (let i = 0; i < snrPoints.length; i++) {
      const snrCDb = snrPoints[i];
      const p: SimParams = {
        ...baseParams,
        inputType: baseParams.inputType === 'audio' ? 'sine' : baseParams.inputType,
        modulation: scheme,
        receiverType: rx,
        awgnEnabled: true,
        snrDb: snrCDb,
        phaseErrorDeg: 0,
        freqErrorHz: 0,
      };
      const res = runSimulationFrame(p, null, 0, 2026 + i * 31);
      const m = res.metrics;
      out[scheme].push({
        snrCDb,
        preDetectionSnrDb: m.preDetectionSnrDb,
        theoreticalPreSnrDb: m.theoreticalPreSnrDb,
        outputSnrDb: m.outputSnrDb,
        theoreticalOutputSnrDb:
          m.theoreticalOutputSnrApplicable && Number.isFinite(m.theoreticalOutputSnrDb)
            ? m.theoreticalOutputSnrDb
            : null,
        snrImprovementDb: m.snrImprovementDb,
        theoreticalSnrImprovementDb: m.theoreticalSnrImprovementDb,
      });

      stepDone++;
      if (stepDone % 4 === 0 || stepDone === totalSteps) {
        self.postMessage({
          id,
          type: 'progress',
          pct: Math.round((stepDone / totalSteps) * 100),
        } satisfies WorkerResponse);
      }
    }
  }

  return { snrPoints, schemes: out };
}

function runFmThresholdSweep(
  id: number,
  betaW: number,
  fmHz: number,
  emphasisOn: boolean,
  emphasisTauUs: number,
  amModIndex: number
): FmThresholdSweepResult {
  const snrPoints: number[] = [];
  for (let s = -3; s <= 39; s += 3) {
    snrPoints.push(s);
  }

  const kfHzPerV = betaW * AUDIO_BW;
  const ifBwHz = getIfNoiseBandwidthHz('fm', kfHzPerV, AUDIO_BW);
  const thresholdBoundarySnrCDb = 10 + 10 * Math.log10(ifBwHz / AUDIO_BW);
  const emphTheoreticalGainDb = emphasisOn
    ? computeEmphasisTheoreticalImprovementDb(AUDIO_BW, emphasisTauUs * 1e-6)
    : 0;

  const baseFm: SimParams = {
    inputType: 'sine',
    messageFreqHz: fmHz,
    messageAmpV: 1.0,
    dutyCyclePct: 50,
    modulation: 'fm',
    carrierFreqHz: 50_000,
    modIndex: amModIndex,
    freqDeviationHz: kfHzPerV,
    receiverType: 'fm_discriminator',
    phaseErrorDeg: 0,
    freqErrorHz: 0,
    preEmphasisEnabled: emphasisOn,
    emphasisTauUs,
    attenuationDb: 0,
    awgnEnabled: true,
    snrDb: 20,
  };

  const baseAm: SimParams = {
    ...baseFm,
    modulation: 'am',
    receiverType: 'envelope',
    preEmphasisEnabled: false,
  };

  const points: FmThresholdPoint[] = [];
  const total = snrPoints.length;

  for (let i = 0; i < total; i++) {
    const snrCDb = snrPoints[i];
    const fmRes = runSimulationFrame({ ...baseFm, snrDb: snrCDb }, null, 0, 4049 + i * 29);
    const amRes = runSimulationFrame({ ...baseAm, snrDb: snrCDb }, null, 0, 4049 + i * 29);

    points.push({
      snrCDb,
      ifCnrDb: fmRes.metrics.preDetectionSnrDb,
      fmMeasuredDb: fmRes.metrics.outputSnrDb,
      fmTheoryDb: fmRes.metrics.theoreticalOutputSnrDb,
      amMeasuredDb: amRes.metrics.outputSnrDb,
      amTheoryDb: amRes.metrics.theoreticalOutputSnrDb,
    });

    if ((i + 1) % 2 === 0 || i + 1 === total) {
      self.postMessage({
        id,
        type: 'progress',
        pct: Math.round(((i + 1) / total) * 100),
      } satisfies WorkerResponse);
    }
  }

  // Detect knee from high SNR downward: first point where measured drops > 1.2 dB below above-threshold theory
  let kneeSnrCDb: number | null = null;
  let kneeIfCnrDb: number | null = null;
  for (let i = points.length - 1; i >= 0; i--) {
    const pt = points[i];
    if (pt.fmTheoryDb - pt.fmMeasuredDb > 1.2) {
      kneeSnrCDb = pt.snrCDb;
      kneeIfCnrDb = pt.ifCnrDb;
      break;
    }
  }

  return {
    points,
    kneeSnrCDb,
    kneeIfCnrDb,
    thresholdBoundarySnrCDb,
    ifBwHz,
    emphTheoreticalGainDb,
  };
}

function runVideoFrameSim(
  id: number,
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  params: SimParams
): VideoFrameSimResult {
  const numPixels = width * height;
  const samplesPerPixel = 32; // 4096 * 32 = 131072 samples @ 200 kHz -> pixel toggle rate = 3.125 kHz < 5 kHz BW
  const totalLen = numPixels * samplesPerPixel;
  const baseband = new Float64Array(totalLen);

  // Convert grayscale [0..255] to [-1..1] raster scan
  for (let p = 0; p < numPixels; p++) {
    const v = ((pixels[p] ?? 0) / 127.5 - 1.0) * Math.min(1.0, Math.max(0.2, params.messageAmpV));
    const baseIdx = p * samplesPerPixel;
    for (let s = 0; s < samplesPerPixel; s++) {
      baseband[baseIdx + s] = v;
    }
  }

  // Process in 16384-sample overlapping chunks through exact DSP modulation/channel/demodulation
  const chunkLen = 16384;
  const overlap = 1024;
  const step = chunkLen - overlap;
  const recovered = new Float64Array(totalLen);
  const cleanRecovered = new Float64Array(totalLen);

  const ifBandwidthHz = getIfNoiseBandwidthHz(
    params.modulation,
    params.freqDeviationHz * Math.min(1.0, params.messageAmpV),
    AUDIO_BW
  );

  let pos = 0;
  let chunkIdx = 0;
  while (pos < totalLen) {
    const chunk = new Float64Array(chunkLen);
    const copyLen = Math.min(chunkLen, totalLen - pos);
    for (let i = 0; i < copyLen; i++) {
      chunk[i] = baseband[pos + i];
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
      7000 + chunkIdx * 97,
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

    const startOffset = pos === 0 ? 0 : overlap >> 1;
    const endOffset = pos + chunkLen >= totalLen ? copyLen : chunkLen - (overlap >> 1);
    for (let i = startOffset; i < endOffset && pos + i < totalLen; i++) {
      recovered[pos + i] = noisyDemod.demodulated[i];
      cleanRecovered[pos + i] = cleanDemod.demodulated[i];
    }

    pos += step;
    chunkIdx++;
    self.postMessage({
      id,
      type: 'progress',
      pct: Math.min(99, Math.round((pos / totalLen) * 100)),
    } satisfies WorkerResponse);
  }

  // Reconstruct 64x64 grayscale pixels from interior samples of each 32-sample slot
  const reconstructedPixels = new Uint8ClampedArray(numPixels);
  const scaleBack = 1 / Math.min(1.0, Math.max(0.2, params.messageAmpV));
  let mseSum = 0;

  for (let p = 0; p < numPixels; p++) {
    const baseIdx = p * samplesPerPixel;
    let avg = 0;
    // Average center 12 samples [10..21] to avoid pixel edge transitions
    for (let s = 10; s < 22; s++) {
      avg += recovered[baseIdx + s];
    }
    avg = (avg / 12) * scaleBack;
    const pixelVal = Math.max(0, Math.min(255, Math.round((avg + 1.0) * 127.5)));
    reconstructedPixels[p] = pixelVal;
    const diff = pixelVal - (pixels[p] ?? 0);
    mseSum += diff * diff;
  }

  const mse = mseSum / Math.max(1, numPixels);
  const psnrDb = mse > 1e-9 ? 10 * Math.log10((255 * 255) / mse) : 99.9;

  let sigSum = 0;
  let errSum = 0;
  for (let i = 0; i < totalLen; i++) {
    const c = cleanRecovered[i];
    const e = recovered[i] - c;
    sigSum += c * c;
    errSum += e * e;
  }
  const measuredOutputSnrDb =
    !params.awgnEnabled || errSum <= 1e-18 ? Infinity : 10 * Math.log10(sigSum / errSum);

  self.postMessage({ id, type: 'progress', pct: 100 } satisfies WorkerResponse);
  return { reconstructedPixels, psnrDb, mse, measuredOutputSnrDb };
}

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const req = event.data;
  if (req.task === 'snr_sweep') {
    const data = runSnrSweep(req.id, req.baseParams, req.schemes);
    self.postMessage({ id: req.id, type: 'result', task: 'snr_sweep', data } satisfies WorkerResponse);
  } else if (req.task === 'fm_threshold_sweep') {
    const data = runFmThresholdSweep(
      req.id,
      req.betaW,
      req.fmHz,
      req.emphasisOn,
      req.emphasisTauUs,
      req.amModIndex
    );
    self.postMessage({
      id: req.id,
      type: 'result',
      task: 'fm_threshold_sweep',
      data,
    } satisfies WorkerResponse);
  } else if (req.task === 'video_frame_sim') {
    const data = runVideoFrameSim(req.id, req.pixels, req.width, req.height, req.params);
    self.postMessage({
      id: req.id,
      type: 'result',
      task: 'video_frame_sim',
      data,
    } satisfies WorkerResponse);
  }
};
