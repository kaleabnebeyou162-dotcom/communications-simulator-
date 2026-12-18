import React, { useMemo, useState } from 'react';
import { AlertTriangle, Volume2, Square } from 'lucide-react';
import {
  AUDIO_BW,
  FS,
  InputSignalType,
  ModulationScheme,
  ReceiverType,
  computeSpectrum,
  hilbertTransform,
} from '../dsp';
import { useSimulation } from '../state/SimulationContext';
import { Plot, PlotMarker, WaterfallData } from '../components/Plot';
import {
  ParameterSlider,
  ReadoutCard,
  SegmentedControl,
  ToggleSwitch,
} from '../components/Controls';

function fmtSnr(val: number): string {
  if (!Number.isFinite(val)) return '∞';
  return val.toFixed(2);
}

export const SimulatorTab: React.FC = () => {
  const {
    params,
    updateParams,
    setModulationScheme,
    simResult,
    audioClip,
    loadSyntheticTestClip,
    setActiveTab,
    playingTrack,
    playSamples,
    stopPlayback,
  } = useSimulation();

  const [heroView, setHeroView] = useState<'baseband' | 'modulated' | 'spectrum'>('baseband');
  const [timeSpanMs, setTimeSpanMs] = useState<number>(4.0);
  const [rfZoomMs, setRfZoomMs] = useState<number>(1.0);

  const timeMs = useMemo(() => {
    const arr = new Float64Array(simResult.timeSec.length);
    for (let i = 0; i < arr.length; i++) arr[i] = simResult.timeSec[i] * 1000;
    return arr;
  }, [simResult.timeSec]);

  const freqsKhz = useMemo(() => {
    const f = simResult.modulatedSpectrum.freqsHz;
    const out = new Float64Array(f.length);
    for (let i = 0; i < f.length; i++) out[i] = f[i] / 1000;
    return out;
  }, [simResult.modulatedSpectrum.freqsHz]);

  const negEnvelope = useMemo(() => {
    const out = new Float64Array(simResult.modulatedEnvelope.length);
    for (let i = 0; i < out.length; i++) out[i] = -simResult.modulatedEnvelope[i];
    return out;
  }, [simResult.modulatedEnvelope]);

  // Theoretical envelope for overlay verification
  const theoryEnvelope = useMemo(() => {
    const n = simResult.message.length;
    const out = new Float64Array(n);
    if (params.modulation === 'am') {
      for (let i = 0; i < n; i++) {
        out[i] = Math.abs(1 + params.modIndex * simResult.message[i]);
      }
    } else if (params.modulation === 'dsb_sc') {
      for (let i = 0; i < n; i++) {
        out[i] = Math.abs(simResult.message[i]);
      }
    } else if (params.modulation === 'fm') {
      out.fill(1.0);
    } else {
      out.set(simResult.modulatedEnvelope);
    }
    return out;
  }, [simResult.message, simResult.modulatedEnvelope, params.modulation, params.modIndex]);

  const spectrumMarkers: PlotMarker[] = useMemo(() => {
    const fcKhz = params.carrierFreqHz / 1000;
    const fmKhz = params.messageFreqHz / 1000;
    const list: PlotMarker[] = [{ x: fcKhz, label: `fc=${fcKhz}k`, color: '#D97706' }];
    if (params.inputType === 'sine') {
      if (params.modulation === 'am' || params.modulation === 'dsb_sc') {
        list.push({ x: fcKhz - fmKhz, label: 'fc−fm', color: '#64748B' });
        list.push({ x: fcKhz + fmKhz, label: 'fc+fm', color: '#64748B' });
      } else if (params.modulation === 'ssb_usb') {
        list.push({ x: fcKhz + fmKhz, label: 'fc+fm (USB)', color: '#059669' });
      } else if (params.modulation === 'ssb_lsb') {
        list.push({ x: fcKhz - fmKhz, label: 'fc−fm (LSB)', color: '#059669' });
      } else if (params.modulation === 'fm') {
        const halfCarson = simResult.metrics.theoreticalBwHz / 2000;
        list.push({ x: Math.max(0, fcKhz - halfCarson), label: '−Bc/2', color: '#64748B' });
        list.push({ x: Math.min(100, fcKhz + halfCarson), label: '+Bc/2', color: '#64748B' });
      }
    }
    return list;
  }, [
    params.carrierFreqHz,
    params.messageFreqHz,
    params.inputType,
    params.modulation,
    simResult.metrics.theoreticalBwHz,
  ]);

  const carrierBasebandPhasor = useMemo(() => {
    const n = Math.min(2048, simResult.modulated.length);
    const slice = simResult.modulated.subarray(0, n);
    const hilb = hilbertTransform(slice, FS);
    const re = new Float64Array(n);
    const im = new Float64Array(n);
    const twoPiFc = 2 * Math.PI * params.carrierFreqHz;
    for (let i = 0; i < n; i++) {
      const t = i / FS;
      const c = Math.cos(twoPiFc * t);
      const s = Math.sin(twoPiFc * t);
      re[i] = hilb.real[i] * c + hilb.imag[i] * s;
      im[i] = hilb.imag[i] * c - hilb.real[i] * s;
    }
    return { re, im };
  }, [simResult.modulated, params.carrierFreqHz]);

  const waterfallData: WaterfallData = useMemo(() => {
    const winLen = 512;
    const numRows = 16;
    const hop = Math.floor((simResult.received.length - winLen) / (numRows - 1));
    const rows: Float64Array[] = [];
    const timesMs: number[] = [];
    let freqsOut = new Float64Array(0);

    for (let r = 0; r < numRows; r++) {
      const start = r * hop;
      const seg = simResult.received.subarray(start, start + winLen);
      const spec = computeSpectrum(seg, FS, 'hann');
      rows.push(spec.magDb);
      timesMs.push(((start + winLen / 2) / FS) * 1000);
      if (r === 0) {
        freqsOut = new Float64Array(spec.freqsHz.length);
        for (let i = 0; i < spec.freqsHz.length; i++) {
          freqsOut[i] = spec.freqsHz[i] / 1000;
        }
      }
    }
    return { rows, freqsKhz: freqsOut, timesMs, minDb: -75, maxDb: 5 };
  }, [simResult.received]);

  const m = simResult.metrics;
  const isOvermodulatedEnvelope =
    params.modulation === 'am' &&
    params.receiverType === 'envelope' &&
    m.effectiveModIndex > 1.0001;

  return (
    <div className="flex flex-col gap-5">
      {isOvermodulatedEnvelope && (
        <div
          role="alert"
          className="flex items-center gap-3 px-4 py-2.5 rounded-md border border-amber-400 bg-amber-50 text-amber-900 text-xs"
        >
          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
          <div>
            <span className="font-semibold">AM Overmodulation Warning (μ = {m.effectiveModIndex.toFixed(2)} &gt; 1.0):</span>{' '}
            The carrier phase reverses when 1 + ka·m(t) &lt; 0, causing envelope distortion. Linear
            envelope SNR theory does not apply — switch to Coherent detection or reduce ka·Am ≤ 1.
          </div>
        </div>
      )}

      {/* 1. HERO SCOPE PANEL */}
      <section className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-4">
            <span className="text-[11px] font-mono tracking-wider text-slate-500 font-semibold">
              DISPLAYS · CH1 / CH2
            </span>
            <div className="flex items-center gap-3 text-xs">
              {(
                [
                  { id: 'baseband', label: 'Baseband vs. Demod' },
                  { id: 'modulated', label: 'Modulated & Envelope' },
                  { id: 'spectrum', label: 'RF Spectrum' },
                ] as const
              ).map((v) => (
                <button
                  key={v.id}
                  type="button"
                  onClick={() => setHeroView(v.id)}
                  className={`pb-0.5 border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
                    heroView === v.id
                      ? 'border-[#0284C7] text-[#0284C7] font-semibold'
                      : 'border-transparent text-slate-500 hover:text-slate-900'
                  }`}
                >
                  {v.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-3 text-xs">
            <label className="flex items-center gap-1.5 text-slate-600">
              <span>Baseband:</span>
              <select
                value={timeSpanMs}
                onChange={(e) => setTimeSpanMs(Number(e.target.value))}
                className="bg-white border border-slate-300 rounded px-1.5 py-0.5 text-xs text-slate-800 font-mono"
              >
                <option value={2}>2 ms</option>
                <option value={4}>4 ms</option>
                <option value={10}>10 ms</option>
                <option value={40}>40 ms</option>
              </select>
            </label>
            <label className="flex items-center gap-1.5 text-slate-600">
              <span>RF Span:</span>
              <select
                value={rfZoomMs}
                onChange={(e) => setRfZoomMs(Number(e.target.value))}
                className="bg-white border border-slate-300 rounded px-1.5 py-0.5 text-xs text-slate-800 font-mono"
              >
                <option value={0.5}>0.5 ms</option>
                <option value={1}>1 ms</option>
                <option value={2}>2 ms</option>
                <option value={5}>5 ms</option>
              </select>
            </label>
          </div>
        </div>

        {heroView === 'baseband' && (
          <Plot
            hero
            title="Primary Scope: Message m(t) vs. Demodulated Output m̂(t)"
            subtitle="Recovered waveform overlaid on transmitted baseband"
            xLabel="Time (ms)"
            yLabel="Amplitude (V)"
            xRange={[0, timeSpanMs]}
            series={[
              { label: 'Original m(t)', x: timeMs, y: simResult.message, color: '#0284C7', lineWidth: 1.9 },
              {
                label: 'Demodulated m̂(t)',
                x: timeMs,
                y: simResult.demodulated,
                color: '#D97706',
                dashed: true,
                lineWidth: 1.6,
              },
            ]}
          />
        )}

        {heroView === 'modulated' && (
          <Plot
            hero
            title="Primary Scope: Modulated Carrier s(t) & Theoretical Envelope"
            subtitle="RF carrier oscillation with measured |z(t)| and theoretical envelope overlay"
            xLabel="Time (ms)"
            yLabel="Voltage (V)"
            xRange={[0, rfZoomMs]}
            series={[
              { label: 'Modulated s(t)', x: timeMs, y: simResult.modulated, color: '#0284C7', lineWidth: 1.3 },
              {
                label: 'Theory Envelope',
                x: timeMs,
                y: theoryEnvelope,
                color: '#D97706',
                dashed: true,
                lineWidth: 1.7,
              },
              { label: '-|z(t)|', x: timeMs, y: negEnvelope, color: '#64748B', dashed: true, lineWidth: 1.1 },
            ]}
          />
        )}

        {heroView === 'spectrum' && (
          <Plot
            hero
            title="Primary Scope: Modulated vs. Received RF Spectrum"
            subtitle="8192-point Hann-windowed FFT magnitude with theoretical spectral lines"
            xLabel="Frequency (kHz)"
            yLabel="Magnitude (dBV)"
            xRange={[0, 100]}
            yRange={[-90, 10]}
            markers={spectrumMarkers}
            series={[
              { label: 'Modulated s(t)', x: freqsKhz, y: simResult.modulatedSpectrum.magDb, color: '#0284C7', lineWidth: 1.6 },
              { label: 'Received r(t)', x: freqsKhz, y: simResult.receivedSpectrum.magDb, color: '#D97706', lineWidth: 1.2 },
            ]}
          />
        )}
      </section>

      {/* 2. COMPACT DIGITAL READOUT STRIP */}
      <section className="border border-slate-200 rounded-md overflow-hidden bg-white grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 shadow-2xs">
        <ReadoutCard
          label="Occupied BW (99%)"
          measured={(m.occupiedBwHz / 1000).toFixed(2)}
          unit="kHz"
          theory={`${(m.theoreticalBwHz / 1000).toFixed(2)} kHz`}
          bandwidth={`B_T=${(m.ifNoiseBandwidthHz / 1000).toFixed(1)}k`}
        />
        <ReadoutCard
          label="Total Power (1 Ω)"
          measured={m.totalPowerW.toFixed(3)}
          unit="W"
          theory={`${m.theoreticalTotalPowerW.toFixed(3)} W`}
        />
        <ReadoutCard
          label="Carrier Power (Pc)"
          measured={m.carrierPowerW.toFixed(3)}
          unit="W"
          theory={`${m.theoreticalCarrierPowerW.toFixed(3)} W`}
          bandwidth={`Psb=${m.sidebandPowerW.toFixed(3)}W`}
        />
        <ReadoutCard
          label="Efficiency (η)"
          measured={m.efficiencyPct.toFixed(1)}
          unit="%"
          theory={
            m.theoreticalEfficiencyPct !== null
              ? `${m.theoreticalEfficiencyPct.toFixed(1)}%`
              : 'Const. Env.'
          }
        />
        <ReadoutCard
          label="Pre-Det SNR (IF)"
          measured={fmtSnr(m.preDetectionSnrDb)}
          unit={Number.isFinite(m.preDetectionSnrDb) ? 'dB' : ''}
          bandwidth={`B_T=${(m.ifNoiseBandwidthHz / 1000).toFixed(1)}k`}
          theory={
            Number.isFinite(m.theoreticalPreSnrDb)
              ? `${m.theoreticalPreSnrDb.toFixed(2)} dB`
              : '∞'
          }
        />
        <ReadoutCard
          label="Output SNR"
          measured={fmtSnr(m.outputSnrDb)}
          unit={Number.isFinite(m.outputSnrDb) ? 'dB' : ''}
          bandwidth={`W=${(AUDIO_BW / 1000).toFixed(1)}k`}
          theory={
            !m.theoreticalOutputSnrApplicable
              ? 'not applicable (overmodulated)'
              : Number.isFinite(m.theoreticalOutputSnrDb)
                ? `${m.theoreticalOutputSnrDb.toFixed(2)} dB`
                : '∞'
          }
        />
      </section>

      {/* 3. SLIM HORIZONTAL CONTROL DECK: INPUT | SYSTEM | CHANNEL */}
      <section className="grid grid-cols-1 md:grid-cols-3 gap-6 py-1 border-b border-slate-200 pb-5">
        {/* INPUT */}
        <div className="flex flex-col gap-3">
          <div className="flex items-center justify-between border-b border-slate-200 pb-1.5">
            <h3 className="text-[11px] font-mono font-bold tracking-wider text-sky-700">INPUT</h3>
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() =>
                  playingTrack === 'sim-orig'
                    ? stopPlayback()
                    : playSamples('sim-orig', simResult.message, FS)
                }
                className="inline-flex items-center gap-1 text-[11px] text-slate-600 hover:text-sky-700 cursor-pointer whitespace-nowrap"
              >
                {playingTrack === 'sim-orig' ? (
                  <Square className="w-3 h-3 text-amber-600" />
                ) : (
                  <Volume2 className="w-3 h-3 text-sky-600" />
                )}
                <span>Orig</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  playingTrack === 'sim-rec'
                    ? stopPlayback()
                    : playSamples('sim-rec', simResult.demodulated, FS)
                }
                className="inline-flex items-center gap-1 text-[11px] text-slate-600 hover:text-amber-700 cursor-pointer whitespace-nowrap"
              >
                {playingTrack === 'sim-rec' ? (
                  <Square className="w-3 h-3 text-amber-600" />
                ) : (
                  <Volume2 className="w-3 h-3 text-amber-600" />
                )}
                <span>Demod</span>
              </button>
            </div>
          </div>

          <SegmentedControl<InputSignalType>
            label="Waveform Source"
            value={params.inputType}
            options={[
              { value: 'sine', label: 'Sinusoid' },
              { value: 'triangle', label: 'Triangle' },
              { value: 'pulse', label: 'Pulse' },
              { value: 'audio', label: 'Audio' },
            ]}
            onChange={(val) => {
              if (val === 'audio' && !audioClip) {
                loadSyntheticTestClip();
              }
              updateParams({ inputType: val });
            }}
          />

          {params.inputType !== 'audio' ? (
            <ParameterSlider
              label="Message Frequency (fm)"
              value={params.messageFreqHz}
              min={200}
              max={5000}
              step={50}
              unit="Hz"
              onChange={(v) => updateParams({ messageFreqHz: v })}
            />
          ) : (
            <div className="flex items-center justify-between gap-2 text-xs py-1">
              <span className="text-slate-600 truncate">
                {audioClip ? audioClip.name : 'No audio clip loaded'}
              </span>
              <div className="flex gap-2 shrink-0">
                <button
                  type="button"
                  onClick={loadSyntheticTestClip}
                  className="text-[11px] font-mono text-sky-700 hover:underline cursor-pointer"
                >
                  Default Audio
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('media')}
                  className="text-[11px] font-mono text-amber-700 hover:underline cursor-pointer"
                >
                  Media Lab
                </button>
              </div>
            </div>
          )}

          <ParameterSlider
            label="Amplitude (Am)"
            value={params.messageAmpV}
            min={0.1}
            max={2.0}
            step={0.05}
            unit="V"
            onChange={(v) => updateParams({ messageAmpV: v })}
          />

          {params.inputType === 'pulse' && (
            <ParameterSlider
              label="Pulse Duty Cycle"
              value={params.dutyCyclePct}
              min={10}
              max={90}
              step={5}
              unit="%"
              onChange={(v) => updateParams({ dutyCyclePct: v })}
            />
          )}
        </div>

        {/* SYSTEM */}
        <div className="flex flex-col gap-3 md:border-l md:border-slate-200 md:pl-6">
          <div className="flex items-center justify-between border-b border-slate-200 pb-1.5">
            <h3 className="text-[11px] font-mono font-bold tracking-wider text-sky-700">SYSTEM</h3>
            <span className="text-[11px] text-slate-500">Tx &amp; Rx</span>
          </div>

          <SegmentedControl<ModulationScheme>
            label="Modulation"
            value={params.modulation}
            options={[
              { value: 'am', label: 'AM' },
              { value: 'dsb_sc', label: 'DSB-SC' },
              { value: 'ssb_usb', label: 'USB' },
              { value: 'ssb_lsb', label: 'LSB' },
              { value: 'fm', label: 'FM' },
            ]}
            onChange={setModulationScheme}
          />

          <ParameterSlider
            label="Carrier Frequency (fc)"
            value={params.carrierFreqHz / 1000}
            min={20}
            max={80}
            step={1}
            unit="kHz"
            onChange={(v) => updateParams({ carrierFreqHz: v * 1000 })}
          />

          {params.modulation === 'am' && (
            <ParameterSlider
              label="AM Sensitivity (ka)"
              value={params.modIndex}
              min={0.1}
              max={1.5}
              step={0.05}
              unit={`μ=${m.effectiveModIndex.toFixed(2)}`}
              onChange={(v) => updateParams({ modIndex: v })}
            />
          )}

          {params.modulation === 'fm' && (
            <ParameterSlider
              label="FM Deviation (kf)"
              value={params.freqDeviationHz / 1000}
              min={1}
              max={15}
              step={0.5}
              unit={`kHz/V (βW=${m.effectiveBetaBw.toFixed(2)})`}
              onChange={(v) => updateParams({ freqDeviationHz: v * 1000 })}
            />
          )}

          <SegmentedControl<ReceiverType>
            label="Demodulator"
            value={params.receiverType}
            options={[
              { value: 'envelope', label: 'Envelope' },
              { value: 'coherent', label: 'Coherent' },
              { value: 'fm_discriminator', label: 'FM Discrim.' },
            ]}
            onChange={(val) => updateParams({ receiverType: val })}
          />
        </div>

        {/* CHANNEL */}
        <div className="flex flex-col gap-3 md:border-l md:border-slate-200 md:pl-6">
          <div className="flex items-center justify-between border-b border-slate-200 pb-1.5">
            <h3 className="text-[11px] font-mono font-bold tracking-wider text-sky-700">CHANNEL</h3>
            <span className="text-[11px] text-slate-500">Path &amp; AWGN</span>
          </div>

          <ParameterSlider
            label="Attenuation"
            value={params.attenuationDb}
            min={0}
            max={40}
            step={1}
            unit="dB"
            onChange={(v) => updateParams({ attenuationDb: v })}
          />

          <ToggleSwitch
            label="AWGN Noise"
            checked={params.awgnEnabled}
            onChange={(c) => updateParams({ awgnEnabled: c })}
            description="Box-Muller Gaussian noise"
          />

          <ParameterSlider
            label="Channel SNR_C (W = 5 kHz)"
            value={params.snrDb}
            min={-10}
            max={60}
            step={0.5}
            unit="dB"
            disabled={!params.awgnEnabled}
            onChange={(v) => updateParams({ snrDb: v })}
          />
        </div>
      </section>

      {/* 4. SECONDARY DIAGNOSTIC SCOPES */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <Plot
          title="Modulated Carrier & Theoretical Envelope"
          subtitle="RF waveform s(t) with theoretical ±envelope overlay"
          xLabel="Time (ms)"
          yLabel="Voltage (V)"
          xRange={[0, rfZoomMs]}
          series={[
            { label: 'Modulated s(t)', x: timeMs, y: simResult.modulated, color: '#0284C7', lineWidth: 1.2 },
            { label: 'Theory Envelope', x: timeMs, y: theoryEnvelope, color: '#D97706', dashed: true, lineWidth: 1.5 },
            { label: '-|z(t)|', x: timeMs, y: negEnvelope, color: '#64748B', dashed: true, lineWidth: 1.0 },
          ]}
        />

        <Plot
          title="Received Noisy Signal r(t) vs. Clean Reference"
          subtitle="Channel attenuation + AWGN"
          xLabel="Time (ms)"
          yLabel="Voltage (V)"
          xRange={[0, rfZoomMs]}
          series={[
            { label: 'Received r(t)', x: timeMs, y: simResult.received, color: '#0284C7', lineWidth: 1.2 },
            { label: 'Clean Rx (ref)', x: timeMs, y: simResult.cleanReceived, color: '#D97706', dashed: true, lineWidth: 1.2 },
          ]}
        />

        <Plot
          title="RF Frequency Spectrum"
          subtitle="Modulated s(t) vs. Received r(t) with theoretical carrier/sideband markers"
          xLabel="Frequency (kHz)"
          yLabel="Magnitude (dBV)"
          xRange={[0, 100]}
          yRange={[-90, 10]}
          markers={spectrumMarkers}
          series={[
            { label: 'Modulated s(t)', x: freqsKhz, y: simResult.modulatedSpectrum.magDb, color: '#0284C7', lineWidth: 1.5 },
            { label: 'Received r(t)', x: freqsKhz, y: simResult.receivedSpectrum.magDb, color: '#D97706', lineWidth: 1.2 },
          ]}
        />

        <Plot
          title="Baseband Spectrum: Original vs. Demodulated"
          subtitle="0–15 kHz audio band (5 kHz LPF)"
          xLabel="Frequency (kHz)"
          yLabel="Magnitude (dBV)"
          xRange={[0, 15]}
          yRange={[-90, 10]}
          markers={[{ x: AUDIO_BW / 1000, label: 'W=5k', color: '#D97706' }]}
          series={[
            { label: 'Message m(t)', x: freqsKhz, y: simResult.messageSpectrum.magDb, color: '#0284C7', lineWidth: 1.5 },
            { label: 'Demodulated m̂(t)', x: freqsKhz, y: simResult.demodSpectrum.magDb, color: '#D97706', dashed: true, lineWidth: 1.4 },
          ]}
        />

        <Plot
          title="Complex Envelope Phasor (I/Q Plane)"
          subtitle="Smoothly rotating analytic vector"
          xLabel="In-Phase I (V)"
          yLabel="Quadrature Q (V)"
          mode="phasor"
          phasor={{
            re: carrierBasebandPhasor.re,
            im: carrierBasebandPhasor.im,
            color: '#0284C7',
            label: 'Envelope Locus z(t)',
          }}
        />

        <Plot
          title="Spectrum Waterfall (STFT Spectrogram)"
          subtitle="Scrolling time-frequency power distribution"
          xLabel="Frequency (kHz)"
          yLabel="Time (ms)"
          mode="waterfall"
          waterfall={waterfallData}
          showLegend={false}
        />
      </section>
    </div>
  );
};
