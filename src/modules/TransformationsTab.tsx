import React, { useMemo, useState } from 'react';
import { FS, InputSignalType } from '../dsp';
import { useSimulation } from '../state/SimulationContext';
import { Plot } from '../components/Plot';
import { ParameterSlider, ReadoutCard, SegmentedControl } from '../components/Controls';

export const TransformationsTab: React.FC = () => {
  const { params, updateParams, simResult } = useSimulation();
  const [stage, setStage] = useState<'before' | 'after'>('before');
  const [timeSpanMs, setTimeSpanMs] = useState<number>(3.0);

  const timeMs = useMemo(() => {
    const arr = new Float64Array(simResult.timeSec.length);
    for (let i = 0; i < arr.length; i++) arr[i] = simResult.timeSec[i] * 1000;
    return arr;
  }, [simResult.timeSec]);

  const freqsKhz = useMemo(() => {
    const f = simResult.messageSpectrum.freqsHz;
    const out = new Float64Array(f.length);
    for (let i = 0; i < f.length; i++) out[i] = f[i] / 1000;
    return out;
  }, [simResult.messageSpectrum.freqsHz]);

  const activeHilbert =
    stage === 'before' ? simResult.messageHilbert : simResult.modulatedHilbert;
  const activeSpectrum =
    stage === 'before' ? simResult.messageSpectrum : simResult.modulatedSpectrum;

  const instFreqKhz = useMemo(() => {
    const out = new Float64Array(activeHilbert.instFreqHz.length);
    for (let i = 0; i < out.length; i++) {
      const khz = activeHilbert.instFreqHz[i] / 1000;
      out[i] = Math.max(-100, Math.min(100, khz));
    }
    return out;
  }, [activeHilbert.instFreqHz]);

  const stats = useMemo(() => {
    const sig = activeHilbert.real;
    const hilb = activeHilbert.imag;
    let dotProduct = 0;
    let rmsReal = 0;
    let rmsImag = 0;
    let minEnv = Infinity;
    let maxEnv = -Infinity;

    for (let i = 0; i < sig.length; i++) {
      dotProduct += sig[i] * hilb[i];
      rmsReal += sig[i] * sig[i];
      rmsImag += hilb[i] * hilb[i];
      const e = activeHilbert.envelope[i];
      if (e < minEnv) minEnv = e;
      if (e > maxEnv) maxEnv = e;
    }
    const n = sig.length || 1;
    const orthogCorr = dotProduct / (Math.sqrt(rmsReal * rmsImag) || 1);

    let peakIdx = 0;
    let peakMag = -Infinity;
    for (let i = 1; i < activeSpectrum.magLinear.length; i++) {
      if (activeSpectrum.magLinear[i] > peakMag) {
        peakMag = activeSpectrum.magLinear[i];
        peakIdx = i;
      }
    }
    const peakFreqHz = activeSpectrum.freqsHz[peakIdx] ?? 0;

    return {
      orthogCorr,
      rmsReal: Math.sqrt(rmsReal / n),
      rmsImag: Math.sqrt(rmsImag / n),
      minEnv,
      maxEnv,
      peakFreqHz,
      peakDb: activeSpectrum.magDb[peakIdx] ?? -100,
    };
  }, [activeHilbert, activeSpectrum]);

  void FS;

  return (
    <div className="flex flex-col gap-5">
      {/* 1. HERO SCOPE */}
      <Plot
        hero
        title={`Primary Scope: Hilbert Analytic Pair (${stage === 'before' ? 'Input m(t)' : 'Modulated s(t)'})`}
        subtitle="Real x(t), 90°-shifted Hilbert x̂(t) = H{x(t)}, and envelope |z(t)|"
        xLabel="Time (ms)"
        yLabel="Amplitude (V)"
        xRange={[0, stage === 'after' ? Math.min(timeSpanMs, 1.5) : timeSpanMs]}
        series={[
          { label: 'Real x(t)', x: timeMs, y: activeHilbert.real, color: '#0284C7', lineWidth: 1.8 },
          { label: 'Hilbert x̂(t)', x: timeMs, y: activeHilbert.imag, color: '#64748B', lineWidth: 1.4 },
          { label: 'Envelope |z(t)|', x: timeMs, y: activeHilbert.envelope, color: '#D97706', lineWidth: 1.6 },
        ]}
      />

      {/* 2. DIGITAL READOUT STRIP */}
      <section className="border border-slate-200 rounded-md overflow-hidden bg-white grid grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 shadow-2xs">
        <ReadoutCard
          label="Hilbert Orthogonality ⟨x, x̂⟩"
          measured={stats.orthogCorr.toFixed(4)}
          theory="0.0000"
        />
        <ReadoutCard
          label="RMS: x(t) vs. H{x(t)}"
          measured={`${stats.rmsReal.toFixed(3)} / ${stats.rmsImag.toFixed(3)}`}
          unit="V"
          note="Equal RMS (all-pass)"
        />
        <ReadoutCard
          label="Envelope Range |z(t)|"
          measured={`${stats.minEnv.toFixed(3)} – ${stats.maxEnv.toFixed(3)}`}
          unit="V"
          note={stage === 'after' && params.modulation === 'fm' ? 'FM constant env.' : 'Analytic peak'}
        />
        <ReadoutCard
          label="Dominant Spectral Peak"
          measured={(stats.peakFreqHz / 1000).toFixed(2)}
          unit={`kHz (${stats.peakDb.toFixed(1)} dBV)`}
          theory={
            stage === 'before'
              ? `${(params.messageFreqHz / 1000).toFixed(2)} kHz`
              : `${(params.carrierFreqHz / 1000).toFixed(2)} kHz`
          }
        />
      </section>

      {/* 3. SLIM HORIZONTAL CONTROL DECK */}
      <section className="grid grid-cols-1 md:grid-cols-4 gap-5 border-b border-slate-200 pb-4 items-end">
        <SegmentedControl<'before' | 'after'>
          label="Transform Stage"
          value={stage}
          options={[
            { value: 'before', label: 'Before Mod: m(t)' },
            { value: 'after', label: 'After Mod: s(t)' },
          ]}
          onChange={setStage}
        />

        <SegmentedControl<InputSignalType>
          label="Input Waveform"
          value={params.inputType}
          options={[
            { value: 'sine', label: 'Sine' },
            { value: 'triangle', label: 'Triangle' },
            { value: 'pulse', label: 'Pulse' },
            { value: 'audio', label: 'Audio' },
          ]}
          onChange={(v) => updateParams({ inputType: v })}
        />

        <ParameterSlider
          label="Input Frequency (fm)"
          value={params.messageFreqHz}
          min={200}
          max={5000}
          step={50}
          unit="Hz"
          disabled={params.inputType === 'audio'}
          onChange={(v) => updateParams({ messageFreqHz: v })}
        />

        <ParameterSlider
          label="Time Window Span"
          value={timeSpanMs}
          min={0.5}
          max={10}
          step={0.5}
          unit="ms"
          onChange={setTimeSpanMs}
        />
      </section>

      {/* 4. SECONDARY SCOPES */}
      <section className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <Plot
          title={`Fourier Magnitude Spectrum (${stage === 'before' ? 'Baseband' : 'RF'})`}
          subtitle="8192-point Hann FFT"
          xLabel="Frequency (kHz)"
          yLabel="Magnitude (dBV)"
          xRange={stage === 'before' ? [0, 20] : [0, 100]}
          yRange={[-90, 10]}
          series={
            stage === 'before'
              ? [
                  { label: '|M(f)| Input', x: freqsKhz, y: simResult.messageSpectrum.magDb, color: '#0284C7', lineWidth: 1.6 },
                  {
                    label: '|M̂(f)| Demod',
                    x: freqsKhz,
                    y: simResult.demodSpectrum.magDb,
                    color: '#D97706',
                    dashed: true,
                    lineWidth: 1.4,
                  },
                ]
              : [
                  { label: '|S(f)| Modulated', x: freqsKhz, y: activeSpectrum.magDb, color: '#0284C7', lineWidth: 1.6 },
                  { label: '|R(f)| Received', x: freqsKhz, y: simResult.receivedSpectrum.magDb, color: '#D97706', lineWidth: 1.2 },
                ]
          }
        />

        <Plot
          title="Instantaneous Phase φ(t)"
          subtitle="Unwrapped arctan2(H{x}, x)"
          xLabel="Time (ms)"
          yLabel="Phase (rad)"
          xRange={[0, stage === 'after' ? Math.min(timeSpanMs, 1.0) : timeSpanMs]}
          series={[
            { label: 'φ(t)', x: timeMs, y: activeHilbert.instPhaseRad, color: '#0284C7', lineWidth: 1.6 },
          ]}
        />

        <Plot
          title="Instantaneous Frequency f_inst(t)"
          subtitle="(1/2π) · dφ/dt"
          xLabel="Time (ms)"
          yLabel="Frequency (kHz)"
          xRange={[0, timeSpanMs]}
          yRange={stage === 'after' ? [0, 100] : [-10, 15]}
          series={[
            { label: 'f_inst(t)', x: timeMs, y: instFreqKhz, color: '#D97706', lineWidth: 1.5 },
          ]}
        />
      </section>
    </div>
  );
};
