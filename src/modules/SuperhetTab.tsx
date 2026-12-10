import React, { useEffect, useMemo, useState } from 'react';
import { Play, Square } from 'lucide-react';
import {
  applyFirZeroPhase,
  computeSpectrum,
  designSincBandpass,
  designSincLowpass,
  fft,
  hilbertTransform,
} from '../dsp';
import { useSimulation } from '../state/SimulationContext';
import { Plot } from '../components/Plot';
import { ParameterSlider, ReadoutCard, ToggleSwitch } from '../components/Controls';

const FS_RF = 5_000_000;
const N_RF = 32768; // 6.5536 ms window -> df = 152.6 Hz
const IF_KHZ = 455;
const IMAGE_TONE_KHZ = 3.8; // Distinct audible whistle when image leaks

interface Station {
  freqKhz: number;
  toneKhz: number;
  amp: number;
  label: string;
}

const STATIONS: Station[] = [
  { freqKhz: 600, toneKhz: 1.0, amp: 1.0, label: '600 kHz (1.0 kHz tone)' },
  { freqKhz: 850, toneKhz: 1.8, amp: 0.9, label: '850 kHz (1.8 kHz tone)' },
  { freqKhz: 1100, toneKhz: 2.6, amp: 0.95, label: '1100 kHz (2.6 kHz tone)' },
  { freqKhz: 1350, toneKhz: 1.4, amp: 0.85, label: '1350 kHz (1.4 kHz tone)' },
];

/**
 * Applies a realistic single-tuned RLC RF preselector bandpass transfer function in frequency domain:
 *   H_RF(f) = 1 / (1 + j * Q * (f/f0 - f0/f))
 * Returns filtered time signal and theoretical magnitude response |H_RF(f)| at any f.
 */
function applyTunedRfFilter(
  signal: Float64Array,
  fs: number,
  f0Hz: number,
  qFactor: number
): Float64Array {
  const n = signal.length;
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  re.set(signal);
  fft(re, im, false);

  const half = n >> 1;
  for (let k = 0; k < n; k++) {
    const bin = k <= half ? k : n - k;
    const f = (bin * fs) / n;
    if (f <= 1) {
      re[k] = 0;
      im[k] = 0;
      continue;
    }
    const x = qFactor * (f / f0Hz - f0Hz / f);
    // H(f) = (1 - j*x) / (1 + x^2) for positive bins, conjugate for negative bins
    const denom = 1 + x * x;
    const hRe = 1 / denom;
    const hIm = k <= half ? -x / denom : x / denom;
    const a = re[k];
    const b = im[k];
    re[k] = a * hRe - b * hIm;
    im[k] = a * hIm + b * hRe;
  }

  fft(re, im, true);
  return re;
}

function tunedRfMagGain(fHz: number, f0Hz: number, qFactor: number): number {
  if (fHz <= 1 || f0Hz <= 1) return 0;
  const x = qFactor * (fHz / f0Hz - f0Hz / fHz);
  return 1 / Math.sqrt(1 + x * x);
}

/**
 * Synthesizes 1.5 s of 48 kHz baseband audio using exact measured desired & image channel gains
 * so the user can directly audition the difference with vs. without the RF preselector.
 */
function synthesizeAudibleReceiverOutput(
  desiredAmp: number,
  desiredToneHz: number,
  imageAmp: number,
  imageToneHz: number
): Float32Array {
  const sr = 48_000;
  const n = Math.floor(sr * 1.5);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const dEnv = desiredAmp * (1 + 0.7 * Math.cos(2 * Math.PI * desiredToneHz * t));
    const iEnv = imageAmp * (1 + 0.7 * Math.cos(2 * Math.PI * imageToneHz * t));
    // Envelope combination of two co-channel signals downconverted to IF
    const instSig = Math.hypot(dEnv, iEnv) - (desiredAmp + imageAmp);
    out[i] = Math.max(-0.95, Math.min(0.95, instSig * 0.45));
  }
  return out;
}

export const SuperhetTab: React.FC = () => {
  const { resetCounter, playingTrack, playSamples, stopPlayback } = useSimulation();
  const [loKhz, setLoKhz] = useState<number>(1055); // Tuned RF = 600 kHz, Image = 1510 kHz
  const [rfFilterOn, setRfFilterOn] = useState<boolean>(true);
  const [trackRf, setTrackRf] = useState<boolean>(true);
  const [rfCenterKhz, setRfCenterKhz] = useState<number>(600);
  const [rfQ, setRfQ] = useState<number>(25);
  const [imageLevel, setImageLevel] = useState<number>(0.9);
  const [ifBwKhz, setIfBwKhz] = useState<number>(15);

  useEffect(() => {
    setLoKhz(1055);
    setRfFilterOn(true);
    setTrackRf(true);
    setRfCenterKhz(600);
    setRfQ(25);
    setImageLevel(0.9);
    setIfBwKhz(15);
  }, [resetCounter]);

  const tunedRfKhz = loKhz - IF_KHZ;
  const activeRfF0Khz = trackRf ? tunedRfKhz : rfCenterKhz;

  const sim = useMemo(() => {
    const imageKhz = loKhz + IF_KHZ;
    const rfSignal = new Float64Array(N_RF);
    const imgOnlySignal = new Float64Array(N_RF);
    const timeMs = new Float64Array(N_RF);

    for (let i = 0; i < N_RF; i++) {
      const t = i / FS_RF;
      timeMs[i] = t * 1000;
      let sum = 0;
      for (const st of STATIONS) {
        const msg = 0.7 * Math.cos(2 * Math.PI * st.toneKhz * 1000 * t);
        sum += st.amp * (1 + msg) * Math.cos(2 * Math.PI * st.freqKhz * 1000 * t);
      }
      // Adjustable image interferer exactly at f_image = f_LO + f_IF
      const imgMsg = 0.7 * Math.cos(2 * Math.PI * IMAGE_TONE_KHZ * 1000 * t);
      const imgSig = imageLevel * (1 + imgMsg) * Math.cos(2 * Math.PI * imageKhz * 1000 * t);
      imgOnlySignal[i] = imgSig;
      rfSignal[i] = sum + imgSig;
    }

    const f0Hz = Math.max(150_000, activeRfF0Khz * 1000);
    const afterRfFiltered = applyTunedRfFilter(rfSignal, FS_RF, f0Hz, rfQ);
    const afterRfActive: Float64Array = rfFilterOn ? afterRfFiltered : rfSignal;

    // Mixer + 455 kHz IF filter pipeline
    const ifLow = (IF_KHZ - ifBwKhz * 0.5) * 1000;
    const ifHigh = (IF_KHZ + ifBwKhz * 0.5) * 1000;
    const ifCoeffs = designSincBandpass(ifLow, ifHigh, FS_RF, 513);
    const audioLpf = designSincLowpass(12_000, FS_RF, 257);
    const twoPiLo = 2 * Math.PI * loKhz * 1000;

    const runIfAndDemod = (rfIn: Float64Array) => {
      const mixed = new Float64Array(N_RF);
      for (let i = 0; i < N_RF; i++) {
        const t = i / FS_RF;
        mixed[i] = rfIn[i] * 2 * Math.cos(twoPiLo * t);
      }
      const ifOut = applyFirZeroPhase(mixed, ifCoeffs);
      const hilb = hilbertTransform(ifOut, FS_RF);
      let mean = 0;
      for (let i = 0; i < N_RF; i++) mean += hilb.envelope[i];
      mean /= N_RF;
      const envAc = new Float64Array(N_RF);
      for (let i = 0; i < N_RF; i++) envAc[i] = hilb.envelope[i] - mean;
      const audioOut = applyFirZeroPhase(envAc, audioLpf);
      return { mixed, ifOut, audioOut };
    };

    const withFilterChain = runIfAndDemod(afterRfFiltered);
    const withoutFilterChain = runIfAndDemod(rfSignal);
    const activeChain = rfFilterOn ? withFilterChain : withoutFilterChain;

    // Measure exact image rejection at IF by passing isolated image signal through filter + mixer + IF
    let measuredImgRejectionDb = 0;
    if (imageLevel > 0.01) {
      const imgFiltered = applyTunedRfFilter(imgOnlySignal, FS_RF, f0Hz, rfQ);
      const imgIfNoFilt = runIfAndDemod(imgOnlySignal).ifOut;
      const imgIfWithFilt = runIfAndDemod(imgFiltered).ifOut;

      let pNo = 0;
      let pWith = 0;
      for (let i = 0; i < N_RF; i++) {
        pNo += imgIfNoFilt[i] * imgIfNoFilt[i];
        pWith += imgIfWithFilt[i] * imgIfWithFilt[i];
      }
      measuredImgRejectionDb = 10 * Math.log10(Math.max(pNo, 1e-18) / Math.max(pWith, 1e-18));
    }

    const gainRf = tunedRfMagGain(tunedRfKhz * 1000, f0Hz, rfQ);
    const gainImg = tunedRfMagGain(imageKhz * 1000, f0Hz, rfQ);
    const theoryImgRejectionDb = -20 * Math.log10(Math.max(gainImg, 1e-6));
    const theoryImgVsDesiredRelDb =
      20 * Math.log10(Math.max(gainRf, 1e-6)) - 20 * Math.log10(Math.max(gainImg, 1e-6));

    const rfSpec = computeSpectrum(rfSignal, FS_RF, 'hann');
    const mixedSpec = computeSpectrum(activeChain.mixed, FS_RF, 'hann');
    const ifSpec = computeSpectrum(activeChain.ifOut, FS_RF, 'hann');
    const freqsKhz = rfSpec.freqsHz.map((f) => f / 1000);

    // Compute RF Filter response curve |H_RF(f)| in dB over same frequency grid
    const rfFilterRespDb = new Float64Array(freqsKhz.length);
    for (let i = 0; i < freqsKhz.length; i++) {
      const g = tunedRfMagGain(freqsKhz[i] * 1000, f0Hz, rfQ);
      rfFilterRespDb[i] = 20 * Math.log10(Math.max(g, 1e-5));
    }

    const nearestStation = STATIONS.reduce((best, st) =>
      Math.abs(st.freqKhz - tunedRfKhz) < Math.abs(best.freqKhz - tunedRfKhz) ? st : best
    );
    const desiredPresent = Math.abs(nearestStation.freqKhz - tunedRfKhz) <= ifBwKhz * 0.6;
    const desiredAmpBase = desiredPresent ? nearestStation.amp : 0.05;

    const audioWithFilter = synthesizeAudibleReceiverOutput(
      desiredAmpBase * gainRf,
      nearestStation.toneKhz * 1000,
      imageLevel * gainImg,
      IMAGE_TONE_KHZ * 1000
    );
    const audioWithoutFilter = synthesizeAudibleReceiverOutput(
      desiredAmpBase,
      nearestStation.toneKhz * 1000,
      imageLevel,
      IMAGE_TONE_KHZ * 1000
    );

    void afterRfActive;

    return {
      tunedRfKhz,
      imageKhz,
      freqsKhz,
      rfMagDb: rfSpec.magDb,
      rfFilterRespDb,
      mixedMagDb: mixedSpec.magDb,
      ifMagDb: ifSpec.magDb,
      timeMs,
      ifOut: activeChain.ifOut,
      audioWith: withFilterChain.audioOut,
      audioWithout: withoutFilterChain.audioOut,
      measuredImgRejectionDb,
      theoryImgRejectionDb,
      theoryImgVsDesiredRelDb,
      nearestStation,
      audioWithFilter,
      audioWithoutFilter,
    };
  }, [loKhz, rfFilterOn, activeRfF0Khz, rfQ, imageLevel, ifBwKhz, tunedRfKhz]);

  const rfFilterBwKhz = activeRfF0Khz / rfQ;

  return (
    <div className="flex flex-col gap-5">
      {/* 1. HERO SCOPE */}
      <Plot
        hero
        title="Primary Scope: RF Spectrum & Single-Tuned Preselector Response |H_RF(f)|"
        subtitle={`Desired RF = ${sim.tunedRfKhz} kHz · LO = ${loKhz} kHz · Image Interferer = ${sim.imageKhz} kHz (${IMAGE_TONE_KHZ} kHz tone)`}
        xLabel="Frequency (kHz)"
        yLabel="Magnitude (dBV / dB)"
        xRange={[450, 2350]}
        yRange={[-70, 8]}
        markers={[
          { x: sim.tunedRfKhz, label: `RF=${sim.tunedRfKhz}k`, color: '#0284C7' },
          { x: loKhz, label: `LO=${loKhz}k`, color: '#64748B' },
          { x: sim.imageKhz, label: `IMG=${sim.imageKhz}k`, color: '#DC2626' },
        ]}
        series={[
          { label: 'RF Input |X_RF(f)|', x: sim.freqsKhz, y: sim.rfMagDb, color: '#0284C7', lineWidth: 1.6 },
          {
            label: `RF Filter |H_RF(f)| (Q=${rfQ})`,
            x: sim.freqsKhz,
            y: sim.rfFilterRespDb,
            color: '#D97706',
            dashed: true,
            lineWidth: 1.6,
          },
        ]}
      />

      {/* 2. DIGITAL READOUT STRIP */}
      <section className="border border-slate-200 rounded-md overflow-hidden bg-white grid grid-cols-2 lg:grid-cols-5 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 shadow-2xs">
        <ReadoutCard
          label="Tuned RF (f_LO − f_IF)"
          measured={`${sim.tunedRfKhz}`}
          unit="kHz"
          note={sim.nearestStation.label}
        />
        <ReadoutCard
          label="Image Frequency"
          measured={`${sim.imageKhz}`}
          unit="kHz"
          theory={`${sim.tunedRfKhz + 2 * IF_KHZ} kHz (f_RF+2f_IF)`}
        />
        <ReadoutCard
          label="RF Filter Passband"
          measured={rfFilterBwKhz.toFixed(1)}
          unit="kHz"
          bandwidth={`f₀=${activeRfF0Khz}k`}
          note={`Q = ${rfQ} (f₀ / Q)`}
        />
        <ReadoutCard
          label="Image Rejection (RF Filter)"
          measured={imageLevel > 0.01 ? sim.measuredImgRejectionDb.toFixed(2) : '—'}
          unit={imageLevel > 0.01 ? 'dB' : ''}
          theory={imageLevel > 0.01 ? `${sim.theoryImgRejectionDb.toFixed(2)} dB` : undefined}
        />
        <div className="bg-white px-3.5 py-2 flex flex-col justify-center gap-1.5">
          <span className="text-[11px] font-medium text-slate-500">Audition Demod Audio</span>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() =>
                playingTrack === 'superhet-with'
                  ? stopPlayback()
                  : playSamples('superhet-with', sim.audioWithFilter, 48000)
              }
              className="inline-flex items-center gap-1 text-[11px] font-mono font-medium text-sky-700 hover:underline cursor-pointer"
            >
              {playingTrack === 'superhet-with' ? (
                <Square className="w-3 h-3 text-amber-600" />
              ) : (
                <Play className="w-3 h-3" />
              )}
              <span>With Filter</span>
            </button>
            <button
              type="button"
              onClick={() =>
                playingTrack === 'superhet-without'
                  ? stopPlayback()
                  : playSamples('superhet-without', sim.audioWithoutFilter, 48000)
              }
              className="inline-flex items-center gap-1 text-[11px] font-mono font-medium text-amber-700 hover:underline cursor-pointer"
            >
              {playingTrack === 'superhet-without' ? (
                <Square className="w-3 h-3 text-amber-600" />
              ) : (
                <Play className="w-3 h-3" />
              )}
              <span>No Filter</span>
            </button>
          </div>
        </div>
      </section>

      {/* 3. SLIM HORIZONTAL CONTROL DECK */}
      <section className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-6 gap-4 border-b border-slate-200 pb-4 items-end">
        <div className="flex flex-col gap-1.5">
          <ParameterSlider
            label="LO Frequency (f_LO)"
            value={loKhz}
            min={985}
            max={1900}
            step={5}
            unit="kHz"
            onChange={setLoKhz}
          />
          <div className="flex flex-wrap gap-2 text-[10px] font-mono">
            {STATIONS.map((st) => (
              <button
                key={st.freqKhz}
                type="button"
                onClick={() => setLoKhz(st.freqKhz + IF_KHZ)}
                className={`border-b-2 pb-0.5 cursor-pointer ${
                  Math.abs(sim.tunedRfKhz - st.freqKhz) < 5
                    ? 'border-[#0284C7] text-[#0284C7] font-semibold'
                    : 'border-transparent text-slate-500 hover:text-slate-900'
                }`}
              >
                {st.freqKhz}k
              </button>
            ))}
          </div>
        </div>

        <ParameterSlider
          label="Image Interferer Level"
          value={imageLevel}
          min={0}
          max={2.0}
          step={0.05}
          unit="V"
          onChange={setImageLevel}
        />

        <ParameterSlider
          label="RF Filter Center f₀"
          value={activeRfF0Khz}
          min={500}
          max={1700}
          step={5}
          unit="kHz"
          disabled={trackRf}
          onChange={(v) => {
            setTrackRf(false);
            setRfCenterKhz(v);
          }}
        />

        <ParameterSlider
          label="RF Filter Q (BW = f₀/Q)"
          value={rfQ}
          min={5}
          max={80}
          step={1}
          unit={`${rfFilterBwKhz.toFixed(0)}k`}
          onChange={setRfQ}
        />

        <ParameterSlider
          label="IF Filter Width"
          value={ifBwKhz}
          min={8}
          max={40}
          step={1}
          unit="kHz"
          onChange={setIfBwKhz}
        />

        <div className="flex flex-col gap-1.5">
          <ToggleSwitch
            label="RF Filter Active"
            checked={rfFilterOn}
            onChange={setRfFilterOn}
          />
          <ToggleSwitch
            label="Track f₀ = f_RF"
            checked={trackRf}
            onChange={(c) => {
              setTrackRf(c);
              if (c) setRfCenterKhz(tunedRfKhz);
            }}
          />
        </div>
      </section>

      {/* 4. SECONDARY SCOPES */}
      <section className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <Plot
          title="Post-Mixer & 455 kHz IF Filter Spectrum"
          subtitle="Both RF and Image fold onto 455 kHz before RF filtering"
          xLabel="Frequency (kHz)"
          yLabel="Magnitude (dBV)"
          xRange={[100, 1000]}
          yRange={[-90, 10]}
          markers={[{ x: IF_KHZ, label: `IF=${IF_KHZ}k`, color: '#D97706' }]}
          series={[
            { label: 'Mixer Out', x: sim.freqsKhz, y: sim.mixedMagDb, color: '#64748B', lineWidth: 1.1 },
            { label: 'IF Filter Out', x: sim.freqsKhz, y: sim.ifMagDb, color: '#0284C7', lineWidth: 1.6 },
          ]}
        />

        <Plot
          title="IF Stage Waveform (455 kHz)"
          subtitle={rfFilterOn ? 'RF preselector active' : 'RF preselector bypassed'}
          xLabel="Time (ms)"
          yLabel="Voltage (V)"
          xRange={[0, 1.2]}
          series={[
            { label: 'IF Signal', x: sim.timeMs, y: sim.ifOut, color: '#0284C7', lineWidth: 1.3 },
          ]}
        />

        <Plot
          title="Demodulated Output: With vs. Without RF Filter"
          subtitle={`Comparison showing ${IMAGE_TONE_KHZ} kHz image interference removal`}
          xLabel="Time (ms)"
          yLabel="Amplitude (V)"
          xRange={[0, 2.5]}
          series={[
            { label: 'With RF Filter', x: sim.timeMs, y: sim.audioWith, color: '#0284C7', lineWidth: 1.7 },
            { label: 'Without RF Filter', x: sim.timeMs, y: sim.audioWithout, color: '#D97706', dashed: true, lineWidth: 1.4 },
          ]}
        />
      </section>
    </div>
  );
};
