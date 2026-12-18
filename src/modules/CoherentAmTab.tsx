import React, { useMemo } from 'react';
import {
  AUDIO_BW,
  FS,
  ModulationScheme,
  N_SAMPLES,
  applyChannel,
  computeSpectrum,
  demodulateSignal,
  generateMessageSignal,
  getIfNoiseBandwidthHz,
  modulateSignal,
  signalPower,
} from '../dsp';
import { useSimulation } from '../state/SimulationContext';
import { Plot, PlotMarker } from '../components/Plot';
import { ParameterSlider, ReadoutCard, SegmentedControl } from '../components/Controls';

type CoherentScheme = 'am' | 'dsb_sc' | 'ssb_usb' | 'ssb_lsb';

export const CoherentAmTab: React.FC = () => {
  const { params, updateParams, audioClip } = useSimulation();

  const activeScheme: CoherentScheme =
    params.modulation === 'fm' ? 'dsb_sc' : (params.modulation as CoherentScheme);

  const localSim = useMemo(() => {
    const { timeSec, message } = generateMessageSignal(
      {
        inputType: params.inputType,
        freqHz: params.messageFreqHz,
        ampV: params.messageAmpV,
        dutyCyclePct: params.dutyCyclePct,
        audioSamples200k: audioClip?.resampled200k ?? null,
      },
      FS,
      N_SAMPLES
    );

    const modOut = modulateSignal(
      message,
      FS,
      {
        modulation: activeScheme as ModulationScheme,
        carrierFreqHz: params.carrierFreqHz,
        modIndex: params.modIndex,
        freqDeviationHz: params.freqDeviationHz,
      },
      AUDIO_BW
    );

    const chanOut = applyChannel(
      modOut.modulated,
      params.attenuationDb,
      params.awgnEnabled,
      params.snrDb,
      2026,
      AUDIO_BW,
      FS
    );

    const ifBw = getIfNoiseBandwidthHz(activeScheme, 0, AUDIO_BW);

    // For Coherent AM verification, keep normalizeAmByIndex: false so DC-removed output is ka*m(t)*cos(dphi)
    const coherentDemod = demodulateSignal(chanOut.received, FS, {
      modulation: activeScheme,
      receiverType: 'coherent',
      carrierFreqHz: params.carrierFreqHz,
      modIndex: params.modIndex,
      freqDeviationHz: params.freqDeviationHz,
      phaseErrorDeg: params.phaseErrorDeg,
      freqErrorHz: params.freqErrorHz,
      ifBandwidthHz: ifBw,
      attenuationGain: chanOut.attenuationGain,
      normalizeAmByIndex: false,
    });

    const idealDemod = demodulateSignal(chanOut.cleanReceived, FS, {
      modulation: activeScheme,
      receiverType: 'coherent',
      carrierFreqHz: params.carrierFreqHz,
      modIndex: params.modIndex,
      freqDeviationHz: params.freqDeviationHz,
      phaseErrorDeg: 0,
      freqErrorHz: 0,
      ifBandwidthHz: ifBw,
      attenuationGain: chanOut.attenuationGain,
      normalizeAmByIndex: false,
    });

    const modSpec = computeSpectrum(modOut.modulated, FS, 'hann');
    const demodSpec = computeSpectrum(coherentDemod.demodulated, FS, 'hann');

    let peakMessage = 0;
    for (let i = 0; i < message.length; i++) {
      const a = Math.abs(message[i]);
      if (a > peakMessage) peakMessage = a;
    }

    let peakDemod = 0;
    // Measure steady-state interior peak to exclude edge filter transient
    const startIdx = Math.floor(N_SAMPLES * 0.1);
    const endIdx = Math.floor(N_SAMPLES * 0.9);
    for (let i = startIdx; i < endIdx; i++) {
      const a = Math.abs(coherentDemod.demodulated[i]);
      if (a > peakDemod) peakDemod = a;
    }

    const pMsg = signalPower(message);
    const pRef = signalPower(idealDemod.demodulated);
    const pMeasured = signalPower(coherentDemod.demodulated);

    let dot = 0;
    let normOrig = 0;
    let normDemod = 0;
    for (let i = 0; i < message.length; i++) {
      dot += message[i] * coherentDemod.demodulated[i];
      normOrig += message[i] * message[i];
      normDemod += coherentDemod.demodulated[i] * coherentDemod.demodulated[i];
    }
    const corr = dot / (Math.sqrt(normOrig * normDemod) || 1);
    const cosPhi = Math.cos((params.phaseErrorDeg * Math.PI) / 180);

    // Recovered peak amplitude divided by original message peak amplitude
    const peakAmpRatio = peakMessage > 1e-12 ? peakDemod / peakMessage : 0;
    const amIndexMu = params.modIndex * peakMessage;

    const theoreticalPeakRatio =
      activeScheme === 'am'
        ? params.modIndex * Math.abs(cosPhi)
        : activeScheme === 'dsb_sc'
          ? Math.abs(cosPhi)
          : 1.0;

    // Power ratio relative to m(t) power (when Δf = 0)
    const theoreticalPower =
      activeScheme === 'am'
        ? pMsg * params.modIndex * params.modIndex * cosPhi * cosPhi
        : activeScheme === 'dsb_sc'
          ? pMsg * cosPhi * cosPhi
          : pMsg;

    // Phase-error sweep curve (-180° to +180°) comparing measured vs theoretical peak amplitude ratio
    const sweepDeg: number[] = [];
    const sweepMeas: number[] = [];
    const sweepTheo: number[] = [];
    for (let deg = -180; deg <= 180; deg += 15) {
      const d = demodulateSignal(chanOut.cleanReceived, FS, {
        modulation: activeScheme,
        receiverType: 'coherent',
        carrierFreqHz: params.carrierFreqHz,
        modIndex: params.modIndex,
        freqDeviationHz: params.freqDeviationHz,
        phaseErrorDeg: deg,
        freqErrorHz: 0,
        ifBandwidthHz: ifBw,
        attenuationGain: chanOut.attenuationGain,
        normalizeAmByIndex: false,
      });
      let pk = 0;
      for (let i = startIdx; i < endIdx; i++) {
        const a = Math.abs(d.demodulated[i]);
        if (a > pk) pk = a;
      }
      const c = Math.abs(Math.cos((deg * Math.PI) / 180));
      sweepDeg.push(deg);
      sweepMeas.push(peakMessage > 1e-12 ? pk / peakMessage : 0);
      sweepTheo.push(
        activeScheme === 'am' ? params.modIndex * c : activeScheme === 'dsb_sc' ? c : 1.0
      );
    }

    return {
      timeMs: timeSec.map((t) => t * 1000),
      message,
      demodulated: coherentDemod.demodulated,
      idealDemod: idealDemod.demodulated,
      modSpec,
      demodSpec,
      pMeasured,
      pRef,
      theoreticalPower,
      corr,
      cosPhi,
      peakAmpRatio,
      theoreticalPeakRatio,
      amIndexMu,
      sweepDeg,
      sweepMeas,
      sweepTheo,
    };
  }, [
    params.inputType,
    params.messageFreqHz,
    params.messageAmpV,
    params.dutyCyclePct,
    params.carrierFreqHz,
    params.modIndex,
    params.freqDeviationHz,
    params.attenuationDb,
    params.awgnEnabled,
    params.snrDb,
    params.phaseErrorDeg,
    params.freqErrorHz,
    activeScheme,
    audioClip,
  ]);

  const freqsKhz = useMemo(
    () => localSim.modSpec.freqsHz.map((f) => f / 1000),
    [localSim.modSpec.freqsHz]
  );

  const rfMarkers: PlotMarker[] = useMemo(() => {
    const fcK = params.carrierFreqHz / 1000;
    const fmK = params.messageFreqHz / 1000;
    const list: PlotMarker[] = [{ x: fcK, label: `fc=${fcK}k`, color: '#D97706' }];
    if (params.inputType !== 'audio') {
      if (activeScheme !== 'ssb_lsb') {
        list.push({ x: fcK + fmK, label: 'fc+fm', color: '#64748B' });
      }
      if (activeScheme !== 'ssb_usb') {
        list.push({ x: fcK - fmK, label: 'fc−fm', color: '#64748B' });
      }
    }
    return list;
  }, [params.carrierFreqHz, params.messageFreqHz, params.inputType, activeScheme]);

  const ratioTheoryText =
    activeScheme === 'am'
      ? `${localSim.theoreticalPeakRatio.toFixed(3)} (ka·|cos Δφ|)`
      : activeScheme === 'dsb_sc'
        ? `${localSim.theoreticalPeakRatio.toFixed(3)} (|cos Δφ|)`
        : '1.000 (SSB const. pk)';

  return (
    <div className="flex flex-col gap-5">
      {activeScheme === 'am' && localSim.amIndexMu > 1.0001 && (
        <div className="px-4 py-2 rounded-md border border-sky-200 bg-sky-50 text-sky-900 text-xs">
          <span className="font-semibold">Overmodulated AM (μ = {localSim.amIndexMu.toFixed(2)} &gt; 1):</span>{' '}
          Coherent (synchronous) detection preserves polarity and recovers m(t) cleanly without envelope distortion.
        </div>
      )}
      {/* 1. HERO SCOPE */}
      <Plot
        hero
        title="Primary Scope: Coherent Detection Output y(t) vs. Original Message m(t)"
        subtitle={`LO Phase Error Δφ = ${params.phaseErrorDeg}° · Frequency Offset Δf = ${params.freqErrorHz} Hz · DC removed for AM (μ = ${localSim.amIndexMu.toFixed(2)})`}
        xLabel="Time (ms)"
        yLabel="Amplitude (V)"
        xRange={[0, params.freqErrorHz !== 0 ? 15 : 4]}
        series={[
          { label: 'Original m(t)', x: localSim.timeMs, y: localSim.message, color: '#0284C7', lineWidth: 1.8 },
          {
            label: 'Coherent Output y(t)',
            x: localSim.timeMs,
            y: localSim.demodulated,
            color: '#D97706',
            lineWidth: 1.6,
          },
        ]}
      />

      {/* 2. DIGITAL READOUT STRIP */}
      <section className="border border-slate-200 rounded-md overflow-hidden bg-white grid grid-cols-2 lg:grid-cols-5 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 shadow-2xs">
        <ReadoutCard
          label="Peak Ratio (Peak y / Peak m)"
          measured={localSim.peakAmpRatio.toFixed(3)}
          theory={params.freqErrorHz === 0 ? ratioTheoryText : undefined}
          note={params.freqErrorHz !== 0 ? 'Relative to m(t) peak (beat)' : 'Relative to m(t) peak'}
        />
        <ReadoutCard
          label="Recovered Power (1 Ω)"
          measured={localSim.pMeasured.toFixed(4)}
          unit="W"
          theory={
            params.freqErrorHz === 0
              ? `${localSim.theoreticalPower.toFixed(4)} W`
              : `${(0.5 * localSim.pRef).toFixed(4)} W`
          }
          bandwidth="rel. to y(t)"
        />
        <ReadoutCard
          label="Normalized Corr. ρ(y, m)"
          measured={localSim.corr.toFixed(3)}
          theory={
            params.freqErrorHz !== 0
              ? undefined
              : activeScheme === 'ssb_usb' || activeScheme === 'ssb_lsb'
                ? `${localSim.cosPhi.toFixed(3)} (cos Δφ)`
                : Math.abs(localSim.cosPhi) < 1e-4
                  ? undefined
                  : `${(localSim.cosPhi >= 0 ? 1 : -1).toFixed(3)} (sgn cos Δφ)`
          }
          note={
            params.freqErrorHz !== 0
              ? 'Beating at Δf'
              : activeScheme !== 'ssb_usb' &&
                  activeScheme !== 'ssb_lsb' &&
                  Math.abs(localSim.cosPhi) < 1e-4
                ? 'Quadrature null (0 output)'
                : 'Relative to m(t)'
          }
        />
        <ReadoutCard
          label="AM Index (μ = ka·Am)"
          measured={localSim.amIndexMu.toFixed(2)}
          theory={activeScheme === 'am' ? `ka=${params.modIndex.toFixed(2)}` : undefined}
          note={activeScheme === 'am' ? 'AM DC removed' : 'Suppressed carrier'}
        />
        <ReadoutCard
          label="Active Sideband Mode"
          measured={activeScheme.toUpperCase()}
          note={`fc = ${(params.carrierFreqHz / 1000).toFixed(1)} kHz`}
        />
      </section>

      {/* 3. SLIM HORIZONTAL CONTROL DECK */}
      <section className="grid grid-cols-1 md:grid-cols-5 gap-5 border-b border-slate-200 pb-4 items-end">
        <SegmentedControl<CoherentScheme>
          label="Linear Modulation"
          value={activeScheme}
          options={[
            { value: 'am', label: 'AM' },
            { value: 'dsb_sc', label: 'DSB-SC' },
            { value: 'ssb_usb', label: 'SSB-USB' },
            { value: 'ssb_lsb', label: 'SSB-LSB' },
          ]}
          onChange={(v) => updateParams({ modulation: v, receiverType: 'coherent' })}
        />

        <ParameterSlider
          label="AM Sensitivity (ka)"
          value={params.modIndex}
          min={0.1}
          max={1.5}
          step={0.05}
          unit={`μ=${localSim.amIndexMu.toFixed(2)}`}
          disabled={activeScheme !== 'am'}
          onChange={(v) => updateParams({ modIndex: v })}
        />

        <ParameterSlider
          label="LO Phase Error (Δφ)"
          value={params.phaseErrorDeg}
          min={-180}
          max={180}
          step={1}
          unit="deg"
          onChange={(v) => updateParams({ phaseErrorDeg: v })}
        />

        <ParameterSlider
          label="LO Frequency Error (Δf)"
          value={params.freqErrorHz}
          min={-500}
          max={500}
          step={5}
          unit="Hz"
          onChange={(v) => updateParams({ freqErrorHz: v })}
        />

        <ParameterSlider
          label="Message Frequency (fm)"
          value={params.messageFreqHz}
          min={200}
          max={4500}
          step={50}
          unit="Hz"
          disabled={params.inputType === 'audio'}
          onChange={(v) => updateParams({ messageFreqHz: v })}
        />
      </section>

      {/* 4. SECONDARY SCOPES */}
      <section className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <Plot
          title="Peak Amplitude Ratio vs. Phase Error Δφ"
          subtitle="Measured peak(y)/peak(m) vs. theoretical curve"
          xLabel="Phase Error Δφ (deg)"
          yLabel="Amplitude Ratio"
          xRange={[-180, 180]}
          yRange={[0, Math.max(1.2, params.modIndex + 0.2)]}
          markers={[{ x: params.phaseErrorDeg, label: `Δφ=${params.phaseErrorDeg}°`, color: '#059669' }]}
          series={[
            { label: 'Measured Ratio', x: localSim.sweepDeg, y: localSim.sweepMeas, color: '#0284C7', lineWidth: 1.7 },
            { label: 'Theory', x: localSim.sweepDeg, y: localSim.sweepTheo, color: '#D97706', dashed: true, lineWidth: 1.6 },
          ]}
        />

        <Plot
          title="Modulated RF Sideband Spectrum"
          subtitle="Carrier & sideband lines at fc ± fm"
          xLabel="Frequency (kHz)"
          yLabel="Magnitude (dBV)"
          xRange={[
            Math.max(0, params.carrierFreqHz / 1000 - 12),
            Math.min(100, params.carrierFreqHz / 1000 + 12),
          ]}
          yRange={[-90, 10]}
          markers={rfMarkers}
          series={[
            { label: 'Modulated |S(f)|', x: freqsKhz, y: localSim.modSpec.magDb, color: '#0284C7', lineWidth: 1.6 },
          ]}
        />

        <Plot
          title="Zero-Error Reference vs. Actual"
          subtitle="20 ms envelope beat inspection (y vs ideal Δφ=0, Δf=0)"
          xLabel="Time (ms)"
          yLabel="Amplitude (V)"
          xRange={[0, 20]}
          series={[
            { label: 'Ideal (Δφ=0, Δf=0)', x: localSim.timeMs, y: localSim.idealDemod, color: '#D97706', dashed: true, lineWidth: 1.3 },
            { label: 'Actual Coherent', x: localSim.timeMs, y: localSim.demodulated, color: '#0284C7', lineWidth: 1.4 },
          ]}
        />
      </section>
    </div>
  );
};
