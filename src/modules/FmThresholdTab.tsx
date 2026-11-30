import React, { useEffect, useMemo, useState } from 'react';
import {
  FS,
  N_SAMPLES,
  applyChannel,
  computeEmphasisResponseDb,
  computeSpectrum,
  demodulateSignal,
  generateMessageSignal,
  getTransmissionBandwidthHz,
  modulateSignal,
  signalPower,
} from '../dsp';
import { useSimulation } from '../state/SimulationContext';
import { Plot } from '../components/Plot';
import { ParameterSlider, ReadoutCard, ToggleSwitch } from '../components/Controls';

export const FmThresholdTab: React.FC = () => {
  const { resetCounter } = useSimulation();
  const [snrDb, setSnrDb] = useState<number>(4);
  const [kfKhzPerV, setKfKhzPerV] = useState<number>(8);
  const [fmHz, setFmHz] = useState<number>(2500);
  const [emphasisOn, setEmphasisOn] = useState<boolean>(true);

  useEffect(() => {
    setSnrDb(4);
    setKfKhzPerV(8);
    setFmHz(2500);
    setEmphasisOn(true);
  }, [resetCounter]);

  const sim = useMemo(() => {
    const fc = 50_000;
    const kf = kfKhzPerV * 1000;
    const { timeSec, message } = generateMessageSignal(
      {
        inputType: 'sine',
        freqHz: fmHz,
        ampV: 1.0,
        dutyCyclePct: 50,
      },
      FS,
      N_SAMPLES
    );

    const ifBw = getTransmissionBandwidthHz('fm', Math.max(fmHz, 5000), kf);

    const runCase = (useEmphasis: boolean) => {
      const modOut = modulateSignal(
        message,
        FS,
        {
          modulation: 'fm',
          carrierFreqHz: fc,
          modIndex: 0.8,
          freqDeviationHz: kf,
          preEmphasisEnabled: useEmphasis,
        },
        fmHz
      );

      const chanOut = applyChannel(modOut.modulated, 0, true, snrDb, 4049);

      const cleanOut = demodulateSignal(chanOut.cleanReceived, FS, {
        modulation: 'fm',
        receiverType: 'fm_discriminator',
        carrierFreqHz: fc,
        modIndex: 0.8,
        freqDeviationHz: kf,
        phaseErrorDeg: 0,
        freqErrorHz: 0,
        ifBandwidthHz: ifBw,
        preEmphasisEnabled: useEmphasis,
        attenuationGain: chanOut.attenuationGain,
      });

      const noisyOut = demodulateSignal(chanOut.received, FS, {
        modulation: 'fm',
        receiverType: 'fm_discriminator',
        carrierFreqHz: fc,
        modIndex: 0.8,
        freqDeviationHz: kf,
        phaseErrorDeg: 0,
        freqErrorHz: 0,
        ifBandwidthHz: ifBw,
        preEmphasisEnabled: useEmphasis,
        attenuationGain: chanOut.attenuationGain,
      });

      const residual = new Float64Array(N_SAMPLES);
      for (let i = 0; i < N_SAMPLES; i++) {
        residual[i] = noisyOut.demodulated[i] - cleanOut.demodulated[i];
      }
      const pSig = signalPower(cleanOut.demodulated);
      const pErr = signalPower(residual);
      const outSnr = pErr > 1e-18 ? 10 * Math.log10(pSig / pErr) : Infinity;

      return {
        demod: noisyOut.demodulated,
        clean: cleanOut.demodulated,
        residual,
        outSnr,
      };
    };

    const activeRun = runCase(emphasisOn);
    const noEmphRun = emphasisOn ? runCase(false) : activeRun;
    const withEmphRun = emphasisOn ? activeRun : runCase(true);

    const preDetectionCnrDb = snrDb + 10 * Math.log10((FS * 0.5) / ifBw);

    const numF = 240;
    const respFreqsHz = new Float64Array(numF);
    const respFreqsKhz = new Float64Array(numF);
    for (let i = 0; i < numF; i++) {
      const f = (i / (numF - 1)) * 12_000;
      respFreqsHz[i] = f;
      respFreqsKhz[i] = f / 1000;
    }
    const emphResp = computeEmphasisResponseDb(respFreqsHz);

    const activeNoiseSpec = computeSpectrum(activeRun.residual, FS, 'hann');
    const noEmphNoiseSpec = computeSpectrum(noEmphRun.residual, FS, 'hann');
    const specFreqsKhz = activeNoiseSpec.freqsHz.map((f) => f / 1000);

    return {
      timeMs: timeSec.map((t) => t * 1000),
      message,
      activeRun,
      noEmphRun,
      withEmphRun,
      preDetectionCnrDb,
      ifBw,
      respFreqsKhz,
      emphResp,
      specFreqsKhz,
      activeNoiseDb: activeNoiseSpec.magDb,
      noEmphNoiseDb: noEmphNoiseSpec.magDb,
    };
  }, [snrDb, kfKhzPerV, fmHz, emphasisOn]);

  const belowThreshold = sim.preDetectionCnrDb < 10;
  const emphGainDb = sim.withEmphRun.outSnr - sim.noEmphRun.outSnr;

  return (
    <div className="flex flex-col gap-5">
      {/* 1. HERO SCOPE */}
      <Plot
        hero
        title="Primary Scope: FM Discriminator Output (Threshold Clicks & De-Emphasis)"
        subtitle={
          belowThreshold
            ? 'Sub-threshold CNR triggers 2π phase-slip impulses ("clicks")'
            : 'Nominal linear FM operation above 10 dB IF threshold'
        }
        xLabel="Time (ms)"
        yLabel="Amplitude (V)"
        xRange={[0, 6]}
        series={[
          { label: 'Original m(t)', x: sim.timeMs, y: sim.message, color: '#0284C7', lineWidth: 1.7 },
          {
            label: emphasisOn ? 'Demod + De-Emphasis' : 'Demod (Flat)',
            x: sim.timeMs,
            y: sim.activeRun.demod,
            color: '#D97706',
            lineWidth: 1.5,
          },
        ]}
      />

      {/* 2. DIGITAL READOUT STRIP */}
      <section className="border border-slate-200 rounded-md overflow-hidden bg-white grid grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 shadow-2xs">
        <ReadoutCard
          label="Pre-Detection IF CNR"
          measured={sim.preDetectionCnrDb.toFixed(2)}
          unit="dB"
          note={belowThreshold ? '▲ BELOW 10 dB THRESHOLD' : '● ABOVE THRESHOLD'}
        />
        <ReadoutCard
          label="Output SNR (Flat FM)"
          measured={sim.noEmphRun.outSnr.toFixed(2)}
          unit="dB"
          note={`IF BW = ${(sim.ifBw / 1000).toFixed(1)} kHz`}
        />
        <ReadoutCard
          label="Output SNR (75 µs Emphasis)"
          measured={sim.withEmphRun.outSnr.toFixed(2)}
          unit="dB"
          note={emphasisOn ? 'Active' : 'Bypassed'}
        />
        <ReadoutCard
          label="Emphasis Improvement"
          measured={`${emphGainDb >= 0 ? '+' : ''}${emphGainDb.toFixed(2)}`}
          unit="dB"
          note="Measured on active signal"
        />
      </section>

      {/* 3. SLIM HORIZONTAL CONTROL DECK */}
      <section className="grid grid-cols-1 md:grid-cols-4 gap-5 border-b border-slate-200 pb-4 items-end">
        <ParameterSlider
          label="Channel SNR (0–100 kHz)"
          value={snrDb}
          min={-10}
          max={40}
          step={0.5}
          unit="dB"
          onChange={setSnrDb}
        />

        <ParameterSlider
          label="FM Deviation (kf)"
          value={kfKhzPerV}
          min={2}
          max={15}
          step={0.5}
          unit="kHz/V"
          onChange={setKfKhzPerV}
        />

        <ParameterSlider
          label="Message Tone (fm)"
          value={fmHz}
          min={500}
          max={4500}
          step={100}
          unit="Hz"
          onChange={setFmHz}
        />

        <ToggleSwitch
          label="75 µs Pre-/De-Emphasis"
          checked={emphasisOn}
          onChange={setEmphasisOn}
          description="Corner f₁ = 2.12 kHz"
        />
      </section>

      {/* 4. SECONDARY SCOPES */}
      <section className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <Plot
          title="75 µs Pre-Emphasis & De-Emphasis Responses"
          subtitle="Pre-boost vs. de-emphasis cut"
          xLabel="Frequency (kHz)"
          yLabel="Gain (dB)"
          xRange={[0, 12]}
          yRange={[-16, 16]}
          series={[
            { label: '|H_pe(f)| Pre', x: sim.respFreqsKhz, y: sim.emphResp.preDb, color: '#0284C7', lineWidth: 1.6 },
            { label: '|H_de(f)| De', x: sim.respFreqsKhz, y: sim.emphResp.deDb, color: '#D97706', lineWidth: 1.6 },
            { label: 'Combined', x: sim.respFreqsKhz, y: sim.emphResp.combinedDb, color: '#64748B', dashed: true, lineWidth: 1.2 },
          ]}
        />

        <Plot
          title="Post-Detection Noise Spectrum (0–8 kHz)"
          subtitle="f² discriminator noise vs. de-emphasis"
          xLabel="Frequency (kHz)"
          yLabel="Noise (dBV)"
          xRange={[0, 8]}
          yRange={[-90, 5]}
          series={[
            { label: 'Without Emphasis', x: sim.specFreqsKhz, y: sim.noEmphNoiseDb, color: '#D97706', lineWidth: 1.4 },
            { label: 'Active Output Noise', x: sim.specFreqsKhz, y: sim.activeNoiseDb, color: '#0284C7', lineWidth: 1.5 },
          ]}
        />

        <Plot
          title="Isolated Noise & Threshold Clicks"
          subtitle="After 5 kHz audio LPF"
          xLabel="Time (ms)"
          yLabel="Noise (V)"
          xRange={[0, 10]}
          series={[
            { label: 'Residual Noise', x: sim.timeMs, y: sim.activeRun.residual, color: '#D97706', lineWidth: 1.3 },
          ]}
        />
      </section>
    </div>
  );
};
