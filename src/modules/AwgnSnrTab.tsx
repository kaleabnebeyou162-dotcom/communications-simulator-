import React, { useMemo } from 'react';
import { FS, computeSpectrum } from '../dsp';
import { useSimulation } from '../state/SimulationContext';
import { Plot } from '../components/Plot';
import { ParameterSlider, ReadoutCard, ToggleSwitch } from '../components/Controls';

export const AwgnSnrTab: React.FC = () => {
  const { params, updateParams, simResult } = useSimulation();

  const data = useMemo(() => {
    const noiseChSpec = computeSpectrum(simResult.noise, FS, 'hann');
    const cleanDemodSpec = computeSpectrum(simResult.demodClean, FS, 'hann');

    const residualNoise = new Float64Array(simResult.demodulated.length);
    for (let i = 0; i < residualNoise.length; i++) {
      residualNoise[i] = simResult.demodulated[i] - simResult.demodClean[i];
    }
    const outNoiseSpec = computeSpectrum(residualNoise, FS, 'hann');

    const freqsKhz = noiseChSpec.freqsHz.map((f) => f / 1000);
    const timeMs = simResult.timeSec.map((t) => t * 1000);

    return {
      freqsKhz,
      timeMs,
      noiseChDb: noiseChSpec.magDb,
      cleanDemodDb: cleanDemodSpec.magDb,
      outNoiseDb: outNoiseSpec.magDb,
      residualNoise,
    };
  }, [simResult]);

  const m = simResult.metrics;
  const snrGainDb =
    Number.isFinite(m.outputSnrDb) && Number.isFinite(m.preDetectionSnrDb)
      ? m.outputSnrDb - m.preDetectionSnrDb
      : 0;

  return (
    <div className="flex flex-col gap-5">
      {/* 1. HERO SCOPE */}
      <Plot
        hero
        title="Primary Scope: Pre-Detection RF Signal + AWGN Floor (0–100 kHz)"
        subtitle="White channel noise floor vs. modulated signal spectrum"
        xLabel="Frequency (kHz)"
        yLabel="Magnitude (dBV)"
        xRange={[0, 100]}
        yRange={[-95, 10]}
        series={[
          { label: 'Received r(t)', x: data.freqsKhz, y: simResult.receivedSpectrum.magDb, color: '#0284C7', lineWidth: 1.5 },
          { label: 'Channel AWGN n(t)', x: data.freqsKhz, y: data.noiseChDb, color: '#D97706', lineWidth: 1.1 },
        ]}
      />

      {/* 2. DIGITAL READOUT STRIP */}
      <section className="border border-slate-200 rounded-md overflow-hidden bg-white grid grid-cols-2 lg:grid-cols-5 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 shadow-2xs">
        <ReadoutCard
          label="Channel Wideband SNR"
          measured={params.awgnEnabled ? params.snrDb.toFixed(1) : '∞'}
          unit={params.awgnEnabled ? 'dB' : ''}
          note="100 kHz Nyquist"
        />
        <ReadoutCard
          label="Normalized CNR (γ)"
          measured={
            Number.isFinite(m.carrierToNoiseRatioGammaDb)
              ? m.carrierToNoiseRatioGammaDb.toFixed(2)
              : '∞'
          }
          unit={Number.isFinite(m.carrierToNoiseRatioGammaDb) ? 'dB' : ''}
          note="Pr / (N₀·5 kHz)"
        />
        <ReadoutCard
          label="Pre-Detection SNR (IF)"
          measured={Number.isFinite(m.preDetectionSnrDb) ? m.preDetectionSnrDb.toFixed(2) : '∞'}
          unit={Number.isFinite(m.preDetectionSnrDb) ? 'dB' : ''}
          theory={
            Number.isFinite(m.theoreticalPreSnrDb)
              ? `${m.theoreticalPreSnrDb.toFixed(2)} dB`
              : '∞'
          }
        />
        <ReadoutCard
          label="Post-Detection Output SNR"
          measured={Number.isFinite(m.outputSnrDb) ? m.outputSnrDb.toFixed(2) : '∞'}
          unit={Number.isFinite(m.outputSnrDb) ? 'dB' : ''}
          theory={
            Number.isFinite(m.theoreticalOutputSnrDb)
              ? `${m.theoreticalOutputSnrDb.toFixed(2)} dB`
              : '∞'
          }
        />
        <ReadoutCard
          label="Processing Gain"
          measured={params.awgnEnabled ? `${snrGainDb >= 0 ? '+' : ''}${snrGainDb.toFixed(2)}` : '—'}
          unit={params.awgnEnabled ? 'dB' : ''}
          note="SNR_out − SNR_pre"
        />
      </section>

      {/* 3. SLIM HORIZONTAL CONTROL DECK */}
      <section className="grid grid-cols-1 md:grid-cols-4 gap-5 border-b border-slate-200 pb-4 items-end">
        <ToggleSwitch
          label="AWGN Noise Generator"
          checked={params.awgnEnabled}
          onChange={(c) => updateParams({ awgnEnabled: c })}
          description="Enable/disable white Gaussian noise"
        />

        <ParameterSlider
          label="Channel SNR (0–100 kHz)"
          value={params.snrDb}
          min={-10}
          max={60}
          step={0.5}
          unit="dB"
          disabled={!params.awgnEnabled}
          onChange={(v) => updateParams({ snrDb: v })}
        />

        <ParameterSlider
          label="Channel Attenuation"
          value={params.attenuationDb}
          min={0}
          max={40}
          step={1}
          unit="dB"
          onChange={(v) => updateParams({ attenuationDb: v })}
        />

        <div className="text-xs text-slate-600 border-b border-slate-200 pb-1.5 flex items-baseline justify-between">
          <span>Active System</span>
          <span className="font-mono font-semibold text-sky-700">
            {params.modulation.toUpperCase()} · {params.receiverType}
          </span>
        </div>
      </section>

      {/* 4. SECONDARY SCOPES */}
      <section className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <Plot
          title="Post-Detection Baseband Spectrum"
          subtitle="Flat AM/DSB vs. f² FM noise floor"
          xLabel="Frequency (kHz)"
          yLabel="Magnitude (dBV)"
          xRange={[0, 10]}
          yRange={[-95, 10]}
          series={[
            { label: 'Clean Demod Signal', x: data.freqsKhz, y: data.cleanDemodDb, color: '#0284C7', lineWidth: 1.5 },
            { label: 'Output Noise Residual', x: data.freqsKhz, y: data.outNoiseDb, color: '#D97706', lineWidth: 1.4 },
          ]}
        />

        <Plot
          title="Demodulated Output vs. Clean Reference"
          subtitle="Time-domain noise distortion"
          xLabel="Time (ms)"
          yLabel="Amplitude (V)"
          xRange={[0, 5]}
          series={[
            { label: 'Noisy Output', x: data.timeMs, y: simResult.demodulated, color: '#0284C7', lineWidth: 1.5 },
            { label: 'Clean Reference', x: data.timeMs, y: simResult.demodClean, color: '#D97706', dashed: true, lineWidth: 1.4 },
          ]}
        />

        <Plot
          title="Isolated Output Noise n_out(t)"
          subtitle="y_noisy(t) − y_clean(t)"
          xLabel="Time (ms)"
          yLabel="Noise (V)"
          xRange={[0, 5]}
          series={[
            { label: 'Residual Noise', x: data.timeMs, y: data.residualNoise, color: '#D97706', lineWidth: 1.3 },
          ]}
        />
      </section>
    </div>
  );
};
