import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Download, Play } from 'lucide-react';
import {
  AUDIO_BW,
  FS,
  N_SAMPLES,
  applyChannel,
  computeEmphasisResponseDb,
  computeEmphasisTheoreticalImprovementDb,
  computeSpectrum,
  demodulateSignal,
  generateMessageSignal,
  getIfNoiseBandwidthHz,
  modulateSignal,
  signalPower,
} from '../dsp';
import { useSimulation } from '../state/SimulationContext';
import { Plot } from '../components/Plot';
import {
  ParameterSlider,
  ReadoutCard,
  SegmentedControl,
  ToggleSwitch,
} from '../components/Controls';
import type {
  FmThresholdSweepResult,
  WorkerRequest,
  WorkerResponse,
} from '../workers/dspWorker';

export const FmThresholdTab: React.FC = () => {
  const { resetCounter } = useSimulation();
  const [snrCDb, setSnrCDb] = useState<number>(14);
  const [betaW, setBetaW] = useState<number>(2.0);
  const [fmHz, setFmHz] = useState<number>(2500);
  const [emphasisOn, setEmphasisOn] = useState<boolean>(true);
  const [tauUs, setTauUs] = useState<number>(75);

  const [sweepResult, setSweepResult] = useState<FmThresholdSweepResult | null>(null);
  const [isSweeping, setIsSweeping] = useState<boolean>(false);
  const [sweepProgress, setSweepProgress] = useState<number>(0);

  const workerRef = useRef<Worker | null>(null);
  const reqIdRef = useRef<number>(0);

  useEffect(() => {
    const worker = new Worker(new URL('../workers/dspWorker.ts', import.meta.url), {
      type: 'module',
    });
    workerRef.current = worker;

    worker.onmessage = (e: MessageEvent<WorkerResponse>) => {
      const msg = e.data;
      if (msg.id !== reqIdRef.current) return;
      if (msg.type === 'progress') {
        setSweepProgress(msg.pct);
      } else if (msg.type === 'result' && msg.task === 'fm_threshold_sweep') {
        setSweepResult(msg.data);
        setIsSweeping(false);
        setSweepProgress(100);
      }
    };

    return () => {
      worker.terminate();
      workerRef.current = null;
    };
  }, []);

  const triggerSweep = (
    bW = betaW,
    fM = fmHz,
    empOn = emphasisOn,
    tUs = tauUs
  ) => {
    if (!workerRef.current) return;
    const id = ++reqIdRef.current;
    setIsSweeping(true);
    setSweepProgress(0);
    const req: WorkerRequest = {
      id,
      task: 'fm_threshold_sweep',
      betaW: bW,
      fmHz: fM,
      emphasisOn: empOn,
      emphasisTauUs: tUs,
      amModIndex: 0.8,
    };
    workerRef.current.postMessage(req);
  };

  useEffect(() => {
    setSnrCDb(14);
    setBetaW(2.0);
    setFmHz(2500);
    setEmphasisOn(true);
    setTauUs(75);
    triggerSweep(2.0, 2500, true, 75);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetCounter]);

  const sim = useMemo(() => {
    const fc = 50_000;
    const kf = betaW * AUDIO_BW;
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

    const flatIfBw = getIfNoiseBandwidthHz('fm', kf, AUDIO_BW);
    let activeIfBw = flatIfBw;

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
          emphasisTauUs: tauUs,
        },
        AUDIO_BW
      );

      let maxTx = 0;
      for (let i = 0; i < modOut.txMessage.length; i++) {
        const a = Math.abs(modOut.txMessage[i]);
        if (a > maxTx) maxTx = a;
      }
      const ifBw = getIfNoiseBandwidthHz('fm', kf * maxTx, AUDIO_BW);
      if (useEmphasis === emphasisOn) activeIfBw = ifBw;

      const chanOut = applyChannel(modOut.modulated, 0, true, snrCDb, 4049, AUDIO_BW, FS);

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
        emphasisTauUs: tauUs,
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
        emphasisTauUs: tauUs,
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
        ifBw,
      };
    };

    const activeRun = runCase(emphasisOn);
    const noEmphRun = emphasisOn ? runCase(false) : activeRun;
    const withEmphRun = emphasisOn ? activeRun : runCase(true);
    const ifBw = activeIfBw;

    // Pre-detection IF CNR = SNR_C * (W / B_T)
    const preDetectionCnrDb = snrCDb + 10 * Math.log10(AUDIO_BW / ifBw);

    // Theoretical above-threshold Flat FM SNR_o = 3 * betaW^2 * Pm_norm * SNR_C
    const normPm = signalPower(message);
    const flatTheoryDb = 10 * Math.log10(3 * betaW * betaW * normPm * Math.pow(10, snrCDb / 10));
    const emphTheoryGainDb = computeEmphasisTheoreticalImprovementDb(AUDIO_BW, tauUs * 1e-6);
    const emphTheoryDb = flatTheoryDb + emphTheoryGainDb;

    const numF = 240;
    const respFreqsHz = new Float64Array(numF);
    const respFreqsKhz = new Float64Array(numF);
    for (let i = 0; i < numF; i++) {
      const f = (i / (numF - 1)) * 12_000;
      respFreqsHz[i] = f;
      respFreqsKhz[i] = f / 1000;
    }
    const emphResp = computeEmphasisResponseDb(respFreqsHz, tauUs * 1e-6);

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
      flatTheoryDb,
      emphTheoryGainDb,
      emphTheoryDb,
      respFreqsKhz,
      emphResp,
      specFreqsKhz,
      activeNoiseDb: activeNoiseSpec.magDb,
      noEmphNoiseDb: noEmphNoiseSpec.magDb,
    };
  }, [snrCDb, betaW, fmHz, emphasisOn, tauUs]);

  const belowThreshold = sim.preDetectionCnrDb < 10;
  const emphGainDb = sim.withEmphRun.outSnr - sim.noEmphRun.outSnr;
  const cornerFreqHz = 1 / (2 * Math.PI * tauUs * 1e-6);

  const exportCsv = () => {
    if (!sweepResult) return;
    const rows = ['SNR_C_dB,FM_Measured_dB,FM_Theory_dB,AM_Envelope_dB'];
    for (const pt of sweepResult.points) {
      rows.push(
        [
          pt.snrCDb.toFixed(2),
          pt.fmMeasuredDb.toFixed(3),
          pt.fmTheoryDb.toFixed(3),
          pt.amMeasuredDb.toFixed(3),
        ].join(',')
      );
    }
    const blob = new Blob([rows.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `commlab_fm_threshold_beta${betaW.toFixed(2)}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="flex flex-col gap-5">
      {/* 1. HERO SCOPE: FM THRESHOLD CURVE + AM COMPARISON */}
      <section className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-slate-600 font-mono">
            Deviation Ratio β_W = Δf / W = {betaW.toFixed(2)} (Δf = {(betaW * 5).toFixed(1)} kHz) ·
            Threshold Knee ≈ {sweepResult ? `${sweepResult.thresholdBoundarySnrCDb.toFixed(1)} dB SNR_C` : '—'}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={isSweeping}
              onClick={() => triggerSweep()}
              className="inline-flex items-center gap-1.5 px-3.5 py-1 rounded bg-[#0284C7] text-white text-xs font-semibold hover:bg-[#0369A1] disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Play className="w-3.5 h-3.5" />
              <span>{isSweeping ? `Sweeping ${sweepProgress}%` : 'Run Threshold Sweep'}</span>
            </button>
            {sweepResult && (
              <button
                type="button"
                onClick={exportCsv}
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded border border-slate-300 bg-white text-slate-700 text-xs font-medium hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Export CSV</span>
              </button>
            )}
          </div>
        </div>

        {isSweeping && (
          <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
            <div
              className="h-full bg-[#0284C7] transition-all duration-150"
              style={{ width: `${sweepProgress}%` }}
            />
          </div>
        )}

        {sweepResult ? (
          <Plot
            hero
            title="Primary Scope: FM Threshold Effect vs. Above-Threshold Theory & AM Envelope"
            subtitle={`Shaded region = sub-threshold IF CNR < 10 dB · Emphasis ${emphasisOn ? `ON (τ=${tauUs} µs)` : 'OFF'}`}
            xLabel="Channel SNR_C (dB, W = 5 kHz)"
            yLabel="Output SNR_o (dB)"
            xRange={[-3, 39]}
            regions={[
              {
                xStart: -3,
                xEnd: sweepResult.thresholdBoundarySnrCDb,
                label: 'Threshold Region (CNR_IF < 10 dB)',
                color: 'rgba(217, 119, 6, 0.11)',
              },
            ]}
            markers={[
              ...(sweepResult.kneeSnrCDb !== null
                ? [
                    {
                      x: sweepResult.kneeSnrCDb,
                      label: `Knee=${sweepResult.kneeSnrCDb}dB`,
                      color: '#DC2626',
                    },
                  ]
                : []),
              { x: snrCDb, label: `Op=${snrCDb}dB`, color: '#0284C7' },
            ]}
            series={[
              {
                label: 'FM Measured',
                x: sweepResult.points.map((p) => p.snrCDb),
                y: sweepResult.points.map((p) => p.fmMeasuredDb),
                color: '#0284C7',
                lineWidth: 2.1,
              },
              {
                label: 'FM Theory (3·β_W²·Pm·SNR_C)',
                x: sweepResult.points.map((p) => p.snrCDb),
                y: sweepResult.points.map((p) => p.fmTheoryDb),
                color: '#D97706',
                dashed: true,
                lineWidth: 1.7,
              },
              {
                label: 'AM Envelope (μ=0.8)',
                x: sweepResult.points.map((p) => p.snrCDb),
                y: sweepResult.points.map((p) => p.amMeasuredDb),
                color: '#059669',
                lineWidth: 1.5,
              },
            ]}
          />
        ) : (
          <Plot
            hero
            title="Primary Scope: FM Discriminator Time Waveform"
            subtitle="Computing FM threshold sweep in worker..."
            xLabel="Time (ms)"
            yLabel="Amplitude (V)"
            xRange={[0, 6]}
            series={[
              { label: 'Original m(t)', x: sim.timeMs, y: sim.message, color: '#0284C7', lineWidth: 1.7 },
              { label: 'Demodulated', x: sim.timeMs, y: sim.activeRun.demod, color: '#D97706', lineWidth: 1.5 },
            ]}
          />
        )}
      </section>

      {/* 2. DIGITAL READOUT STRIP */}
      <section className="border border-slate-200 rounded-md overflow-hidden bg-white grid grid-cols-2 lg:grid-cols-5 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 shadow-2xs">
        <ReadoutCard
          label="Pre-Detection IF CNR"
          measured={sim.preDetectionCnrDb.toFixed(2)}
          unit="dB"
          bandwidth={`B_T=${(sim.ifBw / 1000).toFixed(1)}k`}
          note={belowThreshold ? '< 10 dB (Click Regime)' : '≥ 10 dB (Linear Above-Thresh.)'}
        />
        <ReadoutCard
          label="Output SNR (Flat FM)"
          measured={sim.noEmphRun.outSnr.toFixed(2)}
          unit="dB"
          bandwidth="W=5.0k"
          theory={`${sim.flatTheoryDb.toFixed(2)} dB`}
        />
        <ReadoutCard
          label={`Output SNR (τ=${tauUs} µs)`}
          measured={sim.withEmphRun.outSnr.toFixed(2)}
          unit="dB"
          bandwidth="W=5.0k"
          theory={`${sim.emphTheoryDb.toFixed(2)} dB`}
        />
        <ReadoutCard
          label="Emphasis Gain (ΔSNR)"
          measured={`${emphGainDb >= 0 ? '+' : ''}${emphGainDb.toFixed(2)}`}
          unit="dB"
          bandwidth={`f₁=${(cornerFreqHz / 1000).toFixed(2)}k`}
          theory={belowThreshold ? `+${sim.emphTheoryGainDb.toFixed(2)} dB (above thresh.)` : `+${sim.emphTheoryGainDb.toFixed(2)} dB`}
          note={belowThreshold ? 'Click regime active' : undefined}
        />
        <ReadoutCard
          label="Measured Threshold Knee"
          measured={sweepResult?.kneeSnrCDb !== null && sweepResult ? `${sweepResult.kneeSnrCDb}` : 'None'}
          unit={sweepResult?.kneeSnrCDb !== null ? 'dB' : ''}
          theory={
            sweepResult
              ? `${sweepResult.thresholdBoundarySnrCDb.toFixed(1)} dB (10 dB CNR)`
              : undefined
          }
        />
      </section>

      {/* 3. SLIM HORIZONTAL CONTROL DECK */}
      <section className="grid grid-cols-1 md:grid-cols-5 gap-5 border-b border-slate-200 pb-4 items-end">
        <ParameterSlider
          label="Channel SNR_C (W = 5 kHz)"
          value={snrCDb}
          min={-3}
          max={40}
          step={0.5}
          unit="dB"
          onChange={setSnrCDb}
        />

        <ParameterSlider
          label="Deviation Ratio (β_W = Δf/W)"
          value={betaW}
          min={0.5}
          max={4.5}
          step={0.25}
          unit={`Δf=${(betaW * 5).toFixed(1)}k`}
          onChange={(v) => {
            setBetaW(v);
            triggerSweep(v, fmHz, emphasisOn, tauUs);
          }}
        />

        <ParameterSlider
          label="Message Tone (fm)"
          value={fmHz}
          min={500}
          max={4500}
          step={100}
          unit="Hz"
          onChange={(v) => {
            setFmHz(v);
            triggerSweep(betaW, v, emphasisOn, tauUs);
          }}
        />

        <SegmentedControl<string>
          label={`Time Constant τ (f₁=${(cornerFreqHz / 1000).toFixed(2)} kHz)`}
          value={String(tauUs)}
          options={[
            { value: '25', label: '25 µs' },
            { value: '50', label: '50 µs' },
            { value: '75', label: '75 µs' },
            { value: '100', label: '100 µs' },
          ]}
          onChange={(val) => {
            const num = Number(val);
            setTauUs(num);
            triggerSweep(betaW, fmHz, emphasisOn, num);
          }}
        />

        <ToggleSwitch
          label="Pre-/De-Emphasis"
          checked={emphasisOn}
          onChange={(c) => {
            setEmphasisOn(c);
            triggerSweep(betaW, fmHz, c, tauUs);
          }}
          description={`τ = ${tauUs} µs`}
        />
      </section>

      {/* 4. SECONDARY SCOPES */}
      <section className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <Plot
          title="Discriminator Time Waveform (Clicks vs. Clean)"
          subtitle={belowThreshold ? 'Sub-threshold 2π phase-slip clicks visible' : 'Linear above-threshold operation'}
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

        <Plot
          title={`${tauUs} µs Pre-Emphasis & De-Emphasis Responses`}
          subtitle={`Corner frequency f₁ = ${(cornerFreqHz / 1000).toFixed(2)} kHz`}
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
          subtitle="f² discriminator noise vs. de-emphasis cut"
          xLabel="Frequency (kHz)"
          yLabel="Noise (dBV)"
          xRange={[0, 8]}
          yRange={[-90, 5]}
          markers={[{ x: AUDIO_BW / 1000, label: 'W=5k', color: '#64748B' }]}
          series={[
            { label: 'Without Emphasis', x: sim.specFreqsKhz, y: sim.noEmphNoiseDb, color: '#D97706', lineWidth: 1.4 },
            { label: 'Active Output Noise', x: sim.specFreqsKhz, y: sim.activeNoiseDb, color: '#0284C7', lineWidth: 1.5 },
          ]}
        />
      </section>
    </div>
  );
};
