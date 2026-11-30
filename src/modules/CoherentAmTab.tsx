import React, { useMemo } from 'react';
import {
  FS,
  ModulationScheme,
  N_SAMPLES,
  applyChannel,
  computeSpectrum,
  demodulateSignal,
  generateMessageSignal,
  getMessageBandwidthHz,
  getTransmissionBandwidthHz,
  modulateSignal,
  signalPower,
} from '../dsp';
import { useSimulation } from '../state/SimulationContext';
import { Plot } from '../components/Plot';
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

    const msgBw = getMessageBandwidthHz(params.inputType, params.messageFreqHz);
    const modOut = modulateSignal(
      message,
      FS,
      {
        modulation: activeScheme as ModulationScheme,
        carrierFreqHz: params.carrierFreqHz,
        modIndex: params.modIndex,
        freqDeviationHz: params.freqDeviationHz,
      },
      msgBw
    );

    const chanOut = applyChannel(
      modOut.modulated,
      params.attenuationDb,
      params.awgnEnabled,
      params.snrDb,
      2026
    );

    const ifBw = getTransmissionBandwidthHz(activeScheme, msgBw, 0);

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
    });

    const modSpec = computeSpectrum(modOut.modulated, FS, 'hann');
    const demodSpec = computeSpectrum(coherentDemod.demodulated, FS, 'hann');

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
    const gainRatio = pRef > 1e-12 ? Math.sqrt(pMeasured / pRef) : 0;

    return {
      timeMs: timeSec.map((t) => t * 1000),
      message,
      demodulated: coherentDemod.demodulated,
      idealDemod: idealDemod.demodulated,
      modSpec,
      demodSpec,
      pMeasured,
      pRef,
      corr,
      cosPhi,
      gainRatio,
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

  return (
    <div className="flex flex-col gap-5">
      {/* 1. HERO SCOPE */}
      <Plot
        hero
        title="Primary Scope: Coherent Detection Output vs. Original Message"
        subtitle={`LO Phase Error Δφ = ${params.phaseErrorDeg}° · Frequency Offset Δf = ${params.freqErrorHz} Hz`}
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
      <section className="border border-slate-200 rounded-md overflow-hidden bg-white grid grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 shadow-2xs">
        <ReadoutCard
          label="Amplitude Ratio"
          measured={localSim.gainRatio.toFixed(3)}
          theory={
            activeScheme === 'ssb_usb' || activeScheme === 'ssb_lsb'
              ? '1.000'
              : `${Math.abs(localSim.cosPhi).toFixed(3)} (|cos Δφ|)`
          }
        />
        <ReadoutCard
          label="Recovered Power"
          measured={localSim.pMeasured.toFixed(4)}
          unit="W"
          theory={
            activeScheme === 'dsb_sc' && params.freqErrorHz === 0
              ? `${(localSim.pRef * localSim.cosPhi * localSim.cosPhi).toFixed(4)} W`
              : `${localSim.pRef.toFixed(4)} W`
          }
        />
        <ReadoutCard
          label="Correlation ρ"
          measured={localSim.corr.toFixed(3)}
          theory={
            params.freqErrorHz === 0
              ? `${localSim.cosPhi.toFixed(3)} (cos Δφ)`
              : undefined
          }
          note={params.freqErrorHz !== 0 ? 'Beating at Δf' : undefined}
        />
        <ReadoutCard
          label="Active Sideband Mode"
          measured={activeScheme.toUpperCase()}
          note={`fc = ${(params.carrierFreqHz / 1000).toFixed(1)} kHz`}
        />
      </section>

      {/* 3. SLIM HORIZONTAL CONTROL DECK */}
      <section className="grid grid-cols-1 md:grid-cols-4 gap-5 border-b border-slate-200 pb-4 items-end">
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
          title="Modulated RF Sideband Spectrum"
          subtitle="Carrier & sideband symmetry"
          xLabel="Frequency (kHz)"
          yLabel="Magnitude (dBV)"
          xRange={[
            Math.max(0, params.carrierFreqHz / 1000 - 12),
            Math.min(100, params.carrierFreqHz / 1000 + 12),
          ]}
          yRange={[-90, 10]}
          markers={[
            {
              x: params.carrierFreqHz / 1000,
              label: `fc=${params.carrierFreqHz / 1000}k`,
              color: '#D97706',
            },
          ]}
          series={[
            { label: 'Modulated |S(f)|', x: freqsKhz, y: localSim.modSpec.magDb, color: '#0284C7', lineWidth: 1.6 },
          ]}
        />

        <Plot
          title="Demodulated Baseband Spectrum"
          subtitle="Frequency shift by ±Δf"
          xLabel="Frequency (kHz)"
          yLabel="Magnitude (dBV)"
          xRange={[0, 8]}
          yRange={[-90, 10]}
          series={[
            { label: 'Recovered |Y(f)|', x: freqsKhz, y: localSim.demodSpec.magDb, color: '#0284C7', lineWidth: 1.6 },
          ]}
        />

        <Plot
          title="Zero-Error Reference vs. Actual"
          subtitle="20 ms envelope beat inspection"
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
