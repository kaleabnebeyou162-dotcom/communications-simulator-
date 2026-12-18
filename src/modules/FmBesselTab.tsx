import React, { useEffect, useMemo, useState } from 'react';
import {
  FS,
  N_SAMPLES,
  besselJ,
  computeSpectrum,
  measureCarrierPower,
  measureOccupiedBandwidthHz,
} from '../dsp';
import { useSimulation } from '../state/SimulationContext';
import { Plot } from '../components/Plot';
import { ParameterSlider, ReadoutCard } from '../components/Controls';

export const FmBesselTab: React.FC = () => {
  const { resetCounter } = useSimulation();
  const [beta, setBeta] = useState<number>(2.4);
  const [fmHz, setFmHz] = useState<number>(2000);
  const [fcKhz, setFcKhz] = useState<number>(50);

  useEffect(() => {
    setBeta(2.4);
    setFmHz(2000);
    setFcKhz(50);
  }, [resetCounter]);

  const data = useMemo(() => {
    const fc = fcKhz * 1000;
    const signal = new Float64Array(N_SAMPLES);
    for (let i = 0; i < N_SAMPLES; i++) {
      const t = i / FS;
      signal[i] = Math.cos(2 * Math.PI * fc * t + beta * Math.sin(2 * Math.PI * fmHz * t));
    }

    const spec = computeSpectrum(signal, FS, 'hann');
    const freqsKhz = spec.freqsHz.map((f) => f / 1000);

    const categories: string[] = [];
    const measuredBars: number[] = [];
    const theoryBars: number[] = [];
    const df = FS / N_SAMPLES;

    for (let n = 0; n <= 10; n++) {
      categories.push(`n=${n}`);
      const targetUpper = fc + n * fmHz;
      const targetLower = fc - n * fmHz;

      const samplePeak = (fTarget: number) => {
        if (fTarget <= 0 || fTarget >= FS / 2) return 0;
        const centerBin = Math.round(fTarget / df);
        let energy = 0;
        for (
          let b = Math.max(1, centerBin - 2);
          b <= Math.min(spec.magLinear.length - 2, centerBin + 2);
          b++
        ) {
          energy += spec.magLinear[b] * spec.magLinear[b];
        }
        // Hann window equivalent noise bandwidth is exactly 1.5 bins
        return Math.sqrt(energy / 1.5);
      };

      const measVal =
        n === 0
          ? samplePeak(fc)
          : 0.5 * (samplePeak(targetUpper) + samplePeak(targetLower));

      measuredBars.push(measVal);
      theoryBars.push(Math.abs(besselJ(n, beta)));
    }

    const peakDevHz = beta * fmHz;
    const carsonBwHz = 2 * (peakDevHz + fmHz);
    const measured99BwHz = measureOccupiedBandwidthHz(signal, FS);
    const carrierPowerW = measureCarrierPower(signal, FS, fc);
    const theoreticalCarrierW = 0.5 * Math.pow(besselJ(0, beta), 2);

    let totalPowerW = 0;
    for (let i = 0; i < signal.length; i++) totalPowerW += signal[i] * signal[i];
    totalPowerW /= signal.length;

    return {
      freqsKhz,
      magDb: spec.magDb,
      categories,
      measuredBars,
      theoryBars,
      peakDevHz,
      carsonBwHz,
      measured99BwHz,
      carrierPowerW,
      theoreticalCarrierW,
      totalPowerW,
      fc,
    };
  }, [beta, fmHz, fcKhz]);

  const spanHalfKhz = Math.max(15, (data.carsonBwHz / 1000) * 0.75);
  const fmKhz = fmHz / 1000;

  return (
    <div className="flex flex-col gap-5">
      {/* 1. HERO SCOPE */}
      <Plot
        hero
        title="Primary Scope: FM Spectrum with Carson's Bandwidth & Bessel Sideband Bounds"
        subtitle={`fc = ${fcKhz} kHz · fm = ${fmKhz.toFixed(1)} kHz · β = ${beta.toFixed(2)}`}
        xLabel="Frequency (kHz)"
        yLabel="Magnitude (dBV)"
        xRange={[Math.max(0, fcKhz - spanHalfKhz), Math.min(100, fcKhz + spanHalfKhz)]}
        yRange={[-90, 5]}
        markers={[
          { x: fcKhz - data.carsonBwHz / 2000, label: '-Bc/2', color: '#D97706' },
          { x: fcKhz - fmKhz, label: 'fc−fm', color: '#64748B' },
          { x: fcKhz, label: 'fc', color: '#0284C7' },
          { x: fcKhz + fmKhz, label: 'fc+fm', color: '#64748B' },
          { x: fcKhz + data.carsonBwHz / 2000, label: '+Bc/2', color: '#D97706' },
        ]}
        series={[
          { label: 'FM Spectrum |S(f)|', x: data.freqsKhz, y: data.magDb, color: '#0284C7', lineWidth: 1.6 },
        ]}
      />

      {/* 2. DIGITAL READOUT STRIP */}
      <section className="border border-slate-200 rounded-md overflow-hidden bg-white grid grid-cols-2 lg:grid-cols-5 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 shadow-2xs">
        <ReadoutCard
          label="Peak Deviation (Δf)"
          measured={(data.peakDevHz / 1000).toFixed(2)}
          unit="kHz"
          theory={`${((beta * fmHz) / 1000).toFixed(2)} kHz (β·fm)`}
        />
        <ReadoutCard
          label="Measured 99% BW"
          measured={(data.measured99BwHz / 1000).toFixed(2)}
          unit="kHz"
          theory={`${(data.carsonBwHz / 1000).toFixed(2)} kHz (Carson)`}
        />
        <ReadoutCard
          label="Carrier Null |J₀(β)|"
          measured={data.measuredBars[0].toFixed(3)}
          theory={data.theoryBars[0].toFixed(3)}
        />
        <ReadoutCard
          label="Carrier Power P_c"
          measured={data.carrierPowerW.toFixed(4)}
          unit="W"
          theory={`${data.theoreticalCarrierW.toFixed(4)} W`}
        />
        <ReadoutCard
          label="Total FM Power"
          measured={data.totalPowerW.toFixed(4)}
          unit="W"
          theory="0.5000 W"
        />
      </section>

      {/* 3. SLIM HORIZONTAL CONTROL DECK */}
      <section className="grid grid-cols-1 md:grid-cols-4 gap-5 border-b border-slate-200 pb-4 items-end">
        <ParameterSlider
          label="Modulation Index (β = Δf / fm)"
          value={beta}
          min={0.1}
          max={10}
          step={0.05}
          unit="rad"
          onChange={setBeta}
        />

        <ParameterSlider
          label="Modulating Tone (fm)"
          value={fmHz}
          min={500}
          max={4000}
          step={100}
          unit="Hz"
          onChange={setFmHz}
        />

        <ParameterSlider
          label="Carrier Frequency (fc)"
          value={fcKhz}
          min={30}
          max={70}
          step={1}
          unit="kHz"
          onChange={setFcKhz}
        />

        <div className="flex flex-col gap-1.5">
          <span className="text-xs font-medium text-slate-600">Carrier-Null Presets</span>
          <div className="flex gap-3 border-b border-slate-200 pb-1">
            <button
              type="button"
              onClick={() => setBeta(2.405)}
              className="text-xs font-mono font-medium text-sky-700 hover:text-amber-600 transition-colors cursor-pointer whitespace-nowrap"
            >
              β=2.405 (J₀=0)
            </button>
            <button
              type="button"
              onClick={() => setBeta(5.52)}
              className="text-xs font-mono font-medium text-sky-700 hover:text-amber-600 transition-colors cursor-pointer whitespace-nowrap"
            >
              β=5.520 (J₀=0)
            </button>
          </div>
        </div>
      </section>

      {/* 4. SECONDARY SCOPE */}
      <Plot
        title="Bessel Sideband Amplitudes: Measured FFT vs. Theoretical |Jn(β)|"
        subtitle="Sidebands at fc ± n·fm (n = 0 is carrier)"
        xLabel="Sideband Order n"
        yLabel="Normalized Amplitude (V)"
        mode="bar"
        height={240}
        yRange={[0, 1.05]}
        bars={[
          { label: 'Measured |FFT|', categories: data.categories, values: data.measuredBars, color: '#0284C7' },
          { label: 'Theory |Jn(β)|', categories: data.categories, values: data.theoryBars, color: '#D97706' },
        ]}
      />
    </div>
  );
};
