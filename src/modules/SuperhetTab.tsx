import React, { useEffect, useMemo, useState } from 'react';
import {
  applyFirZeroPhase,
  computeSpectrum,
  designSincBandpass,
  designSincLowpass,
  hilbertTransform,
} from '../dsp';
import { useSimulation } from '../state/SimulationContext';
import { Plot } from '../components/Plot';
import { ParameterSlider, ReadoutCard, ToggleSwitch } from '../components/Controls';

const FS_RF = 5_000_000;
const N_RF = 8192;
const IF_KHZ = 455;

interface Station {
  freqKhz: number;
  toneKhz: number;
  amp: number;
  label: string;
}

const STATIONS: Station[] = [
  { freqKhz: 600, toneKhz: 1.5, amp: 1.0, label: '600 kHz (1.5 kHz)' },
  { freqKhz: 850, toneKhz: 2.5, amp: 0.9, label: '850 kHz (2.5 kHz)' },
  { freqKhz: 1100, toneKhz: 3.5, amp: 0.95, label: '1100 kHz (3.5 kHz)' },
  { freqKhz: 1350, toneKhz: 2.0, amp: 0.85, label: '1350 kHz (2.0 kHz)' },
  { freqKhz: 1510, toneKhz: 4.5, amp: 0.9, label: '1510 kHz (4.5 kHz · Image)' },
];

export const SuperhetTab: React.FC = () => {
  const { resetCounter } = useSimulation();
  const [loKhz, setLoKhz] = useState<number>(1055);
  const [rfPreselector, setRfPreselector] = useState<boolean>(true);
  const [ifBwKhz, setIfBwKhz] = useState<number>(15);

  useEffect(() => {
    setLoKhz(1055);
    setRfPreselector(true);
    setIfBwKhz(15);
  }, [resetCounter]);

  const sim = useMemo(() => {
    const tunedRfKhz = loKhz - IF_KHZ;
    const imageKhz = loKhz + IF_KHZ;

    const rfSignal = new Float64Array(N_RF);
    const timeMs = new Float64Array(N_RF);

    for (let i = 0; i < N_RF; i++) {
      const t = i / FS_RF;
      timeMs[i] = t * 1000;
      let sum = 0;
      for (const st of STATIONS) {
        const msg = 0.7 * Math.cos(2 * Math.PI * st.toneKhz * 1000 * t);
        sum += st.amp * (1 + msg) * Math.cos(2 * Math.PI * st.freqKhz * 1000 * t);
      }
      rfSignal[i] = sum;
    }

    let afterPreselector: Float64Array = rfSignal;
    if (rfPreselector && tunedRfKhz > 200) {
      const rfLow = Math.max(100_000, (tunedRfKhz - 120) * 1000);
      const rfHigh = Math.min(FS_RF * 0.48, (tunedRfKhz + 120) * 1000);
      const preCoeffs = designSincBandpass(rfLow, rfHigh, FS_RF, 129);
      afterPreselector = applyFirZeroPhase(rfSignal, preCoeffs);
    }

    const mixed = new Float64Array(N_RF);
    const twoPiLo = 2 * Math.PI * loKhz * 1000;
    for (let i = 0; i < N_RF; i++) {
      const t = i / FS_RF;
      mixed[i] = afterPreselector[i] * 2 * Math.cos(twoPiLo * t);
    }

    const ifLow = (IF_KHZ - ifBwKhz * 0.5) * 1000;
    const ifHigh = (IF_KHZ + ifBwKhz * 0.5) * 1000;
    const ifCoeffs = designSincBandpass(ifLow, ifHigh, FS_RF, 255);
    const ifOut = applyFirZeroPhase(mixed, ifCoeffs);

    const hilb = hilbertTransform(ifOut, FS_RF);
    const audioLpf = designSincLowpass(15_000, FS_RF, 129);
    const envAc = new Float64Array(N_RF);
    let mean = 0;
    for (let i = 0; i < N_RF; i++) mean += hilb.envelope[i];
    mean /= N_RF;
    for (let i = 0; i < N_RF; i++) envAc[i] = hilb.envelope[i] - mean;
    const audioOut = applyFirZeroPhase(envAc, audioLpf);

    const rfSpec = computeSpectrum(rfSignal, FS_RF, 'hann');
    const mixedSpec = computeSpectrum(mixed, FS_RF, 'hann');
    const ifSpec = computeSpectrum(ifOut, FS_RF, 'hann');
    const freqsKhz = rfSpec.freqsHz.map((f) => f / 1000);

    let ifPower = 0;
    for (let i = 0; i < ifOut.length; i++) ifPower += ifOut[i] * ifOut[i];
    ifPower /= ifOut.length;

    const nearestStation = STATIONS.reduce((best, st) =>
      Math.abs(st.freqKhz - tunedRfKhz) < Math.abs(best.freqKhz - tunedRfKhz) ? st : best
    );
    const imageInterferingStation = STATIONS.find(
      (st) => Math.abs(st.freqKhz - imageKhz) <= ifBwKhz
    );

    return {
      tunedRfKhz,
      imageKhz,
      freqsKhz,
      rfMagDb: rfSpec.magDb,
      mixedMagDb: mixedSpec.magDb,
      ifMagDb: ifSpec.magDb,
      timeMs,
      ifOut,
      audioOut,
      ifPower,
      nearestStation,
      imageInterferingStation,
    };
  }, [loKhz, rfPreselector, ifBwKhz]);

  return (
    <div className="flex flex-col gap-5">
      {/* 1. HERO SCOPE */}
      <Plot
        hero
        title="Primary Scope: RF Broadcast Spectrum (530–1700 kHz) & Image Marker"
        subtitle="5 active AM stations · Desired RF, Local Oscillator (f_LO), and Image Frequency (f_LO + f_IF)"
        xLabel="Frequency (kHz)"
        yLabel="Magnitude (dBV)"
        xRange={[450, 2200]}
        yRange={[-80, 10]}
        markers={[
          { x: sim.tunedRfKhz, label: `RF=${sim.tunedRfKhz}k`, color: '#0284C7' },
          { x: loKhz, label: `LO=${loKhz}k`, color: '#64748B' },
          { x: sim.imageKhz, label: `IMG=${sim.imageKhz}k`, color: '#D97706' },
        ]}
        series={[
          { label: 'RF Input |X_RF(f)|', x: sim.freqsKhz, y: sim.rfMagDb, color: '#0284C7', lineWidth: 1.6 },
        ]}
      />

      {/* 2. DIGITAL READOUT STRIP */}
      <section className="border border-slate-200 rounded-md overflow-hidden bg-white grid grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 shadow-2xs">
        <ReadoutCard
          label="Tuned RF (f_LO − f_IF)"
          measured={`${sim.tunedRfKhz} kHz`}
          note={sim.nearestStation.label}
        />
        <ReadoutCard
          label="Fixed IF Center"
          measured={`${IF_KHZ} kHz`}
          note={`IF BW = ${ifBwKhz} kHz`}
        />
        <ReadoutCard
          label="Image Frequency"
          measured={sim.imageKhz.toString()}
          unit="kHz"
          theory={`${sim.tunedRfKhz + 2 * IF_KHZ} kHz (f_RF+2·f_IF)`}
        />
        <ReadoutCard
          label="Image Rejection Status"
          measured={
            sim.imageInterferingStation && !rfPreselector
              ? `LEAK (${sim.imageInterferingStation.freqKhz}k)`
              : rfPreselector
                ? 'Rejected'
                : 'Clear'
          }
          note={`IF Power: ${sim.ifPower.toFixed(3)} W`}
        />
      </section>

      {/* 3. SLIM HORIZONTAL CONTROL DECK */}
      <section className="grid grid-cols-1 md:grid-cols-3 gap-5 border-b border-slate-200 pb-4 items-end">
        <div className="flex flex-col gap-2">
          <ParameterSlider
            label="Local Oscillator (f_LO, high-side)"
            value={loKhz}
            min={985}
            max={2155}
            step={5}
            unit="kHz"
            onChange={setLoKhz}
          />
          <div className="flex flex-wrap gap-3 text-[11px] font-mono">
            {STATIONS.map((st) => (
              <button
                key={st.freqKhz}
                type="button"
                onClick={() => setLoKhz(st.freqKhz + IF_KHZ)}
                className={`border-b-2 pb-0.5 transition-colors cursor-pointer whitespace-nowrap ${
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
          label="IF Bandpass Width"
          value={ifBwKhz}
          min={8}
          max={40}
          step={1}
          unit="kHz"
          onChange={setIfBwKhz}
        />

        <ToggleSwitch
          label="RF Preselector Bandpass Filter"
          checked={rfPreselector}
          onChange={setRfPreselector}
          description="Rejects f_img before mixer"
        />
      </section>

      {/* 4. SECONDARY SCOPES */}
      <section className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <Plot
          title="Post-Mixer & 455 kHz IF Filter Output"
          subtitle="Downconverted spectrum around IF"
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
          subtitle="Filtered IF entering detector"
          xLabel="Time (ms)"
          yLabel="Voltage (V)"
          xRange={[0, 1.2]}
          series={[
            { label: 'IF Signal', x: sim.timeMs, y: sim.ifOut, color: '#0284C7', lineWidth: 1.3 },
          ]}
        />

        <Plot
          title="Recovered Baseband Audio"
          subtitle="Image beat leaks when preselector OFF"
          xLabel="Time (ms)"
          yLabel="Amplitude (V)"
          xRange={[0, 1.6]}
          series={[
            { label: 'Audio Out', x: sim.timeMs, y: sim.audioOut, color: '#D97706', lineWidth: 1.6 },
          ]}
        />
      </section>
    </div>
  );
};
