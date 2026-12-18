import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Download, Play } from 'lucide-react';
import { AUDIO_BW, FS, computeSpectrum } from '../dsp';
import { useSimulation } from '../state/SimulationContext';
import { Plot } from '../components/Plot';
import { ParameterSlider, ReadoutCard, ToggleSwitch } from '../components/Controls';
import type {
  SnrSweepResult,
  SnrSweepScheme,
  WorkerRequest,
  WorkerResponse,
} from '../workers/dspWorker';

const SCHEME_META: Record<SnrSweepScheme, { label: string; color: string }> = {
  am: { label: 'AM Envelope', color: '#0284C7' },
  dsb_sc: { label: 'DSB-SC (Coherent)', color: '#059669' },
  ssb_usb: { label: 'SSB-USB (Coherent)', color: '#4F46E5' },
  fm: { label: 'FM Discriminator', color: '#DC2626' },
};

export const AwgnSnrTab: React.FC = () => {
  const { params, updateParams, simResult, resetCounter } = useSimulation();

  const [selectedSchemes, setSelectedSchemes] = useState<SnrSweepScheme[]>([
    'am',
    'dsb_sc',
    'ssb_usb',
    'fm',
  ]);
  const [focusScheme, setFocusScheme] = useState<SnrSweepScheme>('am');
  const [sweepProgress, setSweepProgress] = useState<number>(0);
  const [isSweeping, setIsSweeping] = useState<boolean>(false);
  const [sweepData, setSweepData] = useState<SnrSweepResult | null>(null);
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
      } else if (msg.type === 'result' && msg.task === 'snr_sweep') {
        setSweepData(msg.data);
        setIsSweeping(false);
        setSweepProgress(100);
      }
    };

    return () => {
      worker.terminate();
      workerRef.current = null;
    };
  }, []);

  useEffect(() => {
    setSweepData(null);
    setSweepProgress(0);
    setIsSweeping(false);
  }, [resetCounter]);

  const runSweep = () => {
    if (!workerRef.current || selectedSchemes.length === 0) return;
    const id = ++reqIdRef.current;
    setIsSweeping(true);
    setSweepProgress(0);
    const req: WorkerRequest = {
      id,
      task: 'snr_sweep',
      baseParams: params,
      schemes: selectedSchemes,
    };
    workerRef.current.postMessage(req);
  };

  const exportSweepCsv = () => {
    if (!sweepData) return;
    const schemes = (Object.keys(sweepData.schemes) as SnrSweepScheme[]).filter(
      (s) => sweepData.schemes[s].length > 0
    );
    const headers = ['SNR_C_dB'];
    for (const s of schemes) {
      headers.push(
        `${s}_out_meas_dB`,
        `${s}_out_theory_dB`,
        `${s}_imp_meas_dB`,
        `${s}_imp_theory_dB`
      );
    }
    const rows = [headers.join(',')];
    for (let i = 0; i < sweepData.snrPoints.length; i++) {
      const vals: string[] = [sweepData.snrPoints[i].toFixed(2)];
      for (const s of schemes) {
        const pt = sweepData.schemes[s][i];
        vals.push(
          pt ? pt.outputSnrDb.toFixed(3) : '',
          pt && pt.theoreticalOutputSnrDb !== null ? pt.theoreticalOutputSnrDb.toFixed(3) : '',
          pt ? pt.snrImprovementDb.toFixed(3) : '',
          pt && pt.theoreticalSnrImprovementDb !== null
            ? pt.theoreticalSnrImprovementDb.toFixed(3)
            : ''
        );
      }
      rows.push(vals.join(','));
    }
    const blob = new Blob([rows.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'commlab_snr_sweep.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const toggleScheme = (scheme: SnrSweepScheme) => {
    setSelectedSchemes((prev) => {
      if (prev.includes(scheme)) {
        if (prev.length === 1) return prev;
        const next = prev.filter((s) => s !== scheme);
        if (focusScheme === scheme) setFocusScheme(next[0]);
        return next;
      }
      return [...prev, scheme];
    });
  };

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
  const isOvermodulatedEnvelope =
    params.modulation === 'am' &&
    params.receiverType === 'envelope' &&
    m.effectiveModIndex > 1.0001;

  const sweepPlots = useMemo(() => {
    if (!sweepData) return null;
    const x = sweepData.snrPoints;
    const activeFocused = sweepData.schemes[focusScheme]?.length
      ? focusScheme
      : (Object.keys(sweepData.schemes) as SnrSweepScheme[]).find(
          (k) => sweepData.schemes[k].length > 0
        ) ?? 'am';

    const focusedPts = sweepData.schemes[activeFocused];
    const outSeries = [
      {
        label: `${SCHEME_META[activeFocused].label} (Measured)`,
        x,
        y: focusedPts.map((p) => p.outputSnrDb),
        color: '#0284C7',
        lineWidth: 2.0,
      },
      {
        label: `${SCHEME_META[activeFocused].label} (Theory)`,
        x,
        y: focusedPts.map((p) => p.theoreticalOutputSnrDb ?? NaN),
        color: '#D97706',
        dashed: true,
        lineWidth: 1.8,
      },
    ];

    // Also include other swept schemes lightly for comparison
    for (const s of selectedSchemes) {
      if (s === activeFocused) continue;
      const pts = sweepData.schemes[s];
      if (!pts || pts.length === 0) continue;
      outSeries.push({
        label: `${SCHEME_META[s].label} (Meas)`,
        x,
        y: pts.map((p) => p.outputSnrDb),
        color: SCHEME_META[s].color,
        lineWidth: 1.4,
      });
    }

    const impSeries = [];
    for (const s of selectedSchemes) {
      const pts = sweepData.schemes[s];
      if (!pts || pts.length === 0) continue;
      impSeries.push({
        label: `${SCHEME_META[s].label} (Meas)`,
        x,
        y: pts.map((p) => p.snrImprovementDb),
        color: SCHEME_META[s].color,
        lineWidth: 1.7,
      });
      impSeries.push({
        label: `${SCHEME_META[s].label} (Theory)`,
        x,
        y: pts.map((p) => p.theoreticalSnrImprovementDb ?? NaN),
        color: SCHEME_META[s].color,
        dashed: true,
        lineWidth: 1.3,
      });
    }

    return { outSeries, impSeries, activeFocused };
  }, [sweepData, focusScheme, selectedSchemes]);

  return (
    <div className="flex flex-col gap-5">
      {isOvermodulatedEnvelope && (
        <div
          role="alert"
          className="flex items-center gap-3 px-4 py-2.5 rounded-md border border-amber-400 bg-amber-50 text-amber-900 text-xs"
        >
          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
          <div>
            <span className="font-semibold">Overmodulated AM (μ = {m.effectiveModIndex.toFixed(2)} &gt; 1):</span>{' '}
            Envelope detector output SNR theory is not applicable above μ = 1.
          </div>
        </div>
      )}

      {/* 1. HERO SCOPE */}
      <Plot
        hero
        title="Primary Scope: Pre-Detection RF Signal + AWGN Floor (0–100 kHz)"
        subtitle={`SNR_C = P_rx / (N₀·W) over W = ${(AUDIO_BW / 1000).toFixed(1)} kHz · IF BW B_T = ${(m.ifNoiseBandwidthHz / 1000).toFixed(1)} kHz`}
        xLabel="Frequency (kHz)"
        yLabel="Magnitude (dBV)"
        xRange={[0, 100]}
        yRange={[-95, 10]}
        markers={[{ x: params.carrierFreqHz / 1000, label: `fc=${params.carrierFreqHz / 1000}k`, color: '#D97706' }]}
        series={[
          { label: 'Received r(t)', x: data.freqsKhz, y: simResult.receivedSpectrum.magDb, color: '#0284C7', lineWidth: 1.5 },
          { label: 'Channel AWGN n(t)', x: data.freqsKhz, y: data.noiseChDb, color: '#D97706', lineWidth: 1.1 },
        ]}
      />

      {/* 2. DIGITAL READOUT STRIP */}
      <section className="border border-slate-200 rounded-md overflow-hidden bg-white grid grid-cols-2 lg:grid-cols-5 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 shadow-2xs">
        <ReadoutCard
          label="Channel SNR_C"
          measured={params.awgnEnabled ? params.snrDb.toFixed(1) : '∞'}
          unit={params.awgnEnabled ? 'dB' : ''}
          bandwidth={`W=${(AUDIO_BW / 1000).toFixed(1)}k`}
          theory={
            params.awgnEnabled && Number.isFinite(m.carrierToNoiseRatioGammaDb)
              ? `${m.carrierToNoiseRatioGammaDb.toFixed(2)} dB (meas)`
              : undefined
          }
        />
        <ReadoutCard
          label="Pre-Detection SNR (IF)"
          measured={Number.isFinite(m.preDetectionSnrDb) ? m.preDetectionSnrDb.toFixed(2) : '∞'}
          unit={Number.isFinite(m.preDetectionSnrDb) ? 'dB' : ''}
          bandwidth={`B_T=${(m.ifNoiseBandwidthHz / 1000).toFixed(1)}k`}
          theory={
            Number.isFinite(m.theoreticalPreSnrDb)
              ? `${m.theoreticalPreSnrDb.toFixed(2)} dB`
              : '∞'
          }
        />
        <ReadoutCard
          label="Output SNR_o"
          measured={Number.isFinite(m.outputSnrDb) ? m.outputSnrDb.toFixed(2) : '∞'}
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
        <ReadoutCard
          label="SNR Improvement (ΔSNR)"
          measured={
            params.awgnEnabled && Number.isFinite(m.outputSnrDb)
              ? `${m.snrImprovementDb >= 0 ? '+' : ''}${m.snrImprovementDb.toFixed(2)}`
              : '—'
          }
          unit={params.awgnEnabled ? 'dB' : ''}
          theory={
            m.theoreticalSnrImprovementDb !== null
              ? `${m.theoreticalSnrImprovementDb >= 0 ? '+' : ''}${m.theoreticalSnrImprovementDb.toFixed(2)} dB`
              : !m.theoreticalOutputSnrApplicable
                ? 'not applicable'
                : undefined
          }
          bandwidth="SNR_o − SNR_C"
        />
        <ReadoutCard
          label="Active System"
          measured={params.modulation.toUpperCase()}
          note={`${params.receiverType} · ${params.modulation === 'fm' ? `βW=${m.effectiveBetaBw.toFixed(2)}` : `μ=${m.effectiveModIndex.toFixed(2)}`}`}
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
          label="Channel SNR_C (W = 5 kHz)"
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
          <span>Noise Bandwidth Ratio</span>
          <span className="font-mono font-semibold text-sky-700">
            B_T / W = {(m.ifNoiseBandwidthHz / AUDIO_BW).toFixed(2)}×
          </span>
        </div>
      </section>

      {/* 4. SNR SWEEP EXPLORER (Web Worker) */}
      <section className="border border-slate-200 rounded-md bg-white p-4 flex flex-col gap-4 shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
          <div>
            <h3 className="text-xs font-mono font-bold tracking-wider text-sky-700 uppercase">
              SNR Sweep Explorer (−5 dB to +40 dB in 3 dB steps)
            </h3>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Runs full end-to-end modulation, AWGN channel, and demodulation in a background Web Worker.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="flex flex-wrap items-center gap-2">
              {(['am', 'dsb_sc', 'ssb_usb', 'fm'] as SnrSweepScheme[]).map((scheme) => {
                const checked = selectedSchemes.includes(scheme);
                return (
                  <label
                    key={scheme}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded border text-xs cursor-pointer transition-colors ${
                      checked
                        ? 'border-sky-600/40 bg-sky-50 text-sky-900 font-medium'
                        : 'border-slate-200 bg-slate-50 text-slate-500'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleScheme(scheme)}
                      className="accent-sky-600"
                    />
                    <span>{SCHEME_META[scheme].label}</span>
                  </label>
                );
              })}
            </div>

            <button
              type="button"
              disabled={isSweeping}
              onClick={runSweep}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded bg-[#0284C7] text-white text-xs font-semibold hover:bg-[#0369A1] disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Play className="w-3.5 h-3.5" />
              <span>{isSweeping ? `Sweeping ${sweepProgress}%` : 'Run Sweep'}</span>
            </button>

            {sweepData && (
              <button
                type="button"
                onClick={exportSweepCsv}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-slate-300 bg-white text-slate-700 text-xs font-medium hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap"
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

        {sweepPlots ? (
          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="text-slate-500">Theory Overlay Focus:</span>
              {selectedSchemes.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setFocusScheme(s)}
                  className={`px-2 py-0.5 border-b-2 text-xs font-medium cursor-pointer transition-colors ${
                    sweepPlots.activeFocused === s
                      ? 'border-[#0284C7] text-[#0284C7] font-semibold'
                      : 'border-transparent text-slate-500 hover:text-slate-900'
                  }`}
                >
                  {SCHEME_META[s].label}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              <Plot
                title="Output SNR_o vs. Channel SNR_C"
                subtitle={`Measured vs. theory for ${SCHEME_META[sweepPlots.activeFocused].label} (plus selected curves)`}
                xLabel="Channel SNR_C (dB, W = 5 kHz)"
                yLabel="Output SNR_o (dB)"
                xRange={[-5, 40]}
                series={sweepPlots.outSeries}
              />

              <Plot
                title="SNR Improvement (SNR_o − SNR_C) vs. Channel SNR_C"
                subtitle="Solid = measured from simulated signals · Dashed = textbook theory"
                xLabel="Channel SNR_C (dB, W = 5 kHz)"
                yLabel="SNR Improvement (dB)"
                xRange={[-5, 40]}
                series={sweepPlots.impSeries}
              />
            </div>
          </div>
        ) : (
          <div className="py-6 text-center text-xs text-slate-500 font-mono">
            Select modulation schemes above and click <span className="text-sky-700 font-semibold">Run Sweep</span> to measure Output SNR and SNR Improvement across −5 dB to 40 dB.
          </div>
        )}
      </section>

      {/* 5. SECONDARY DIAGNOSTIC SCOPES */}
      <section className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <Plot
          title="Post-Detection Baseband Spectrum"
          subtitle="Flat AM/DSB vs. f² FM noise floor (0–10 kHz)"
          xLabel="Frequency (kHz)"
          yLabel="Magnitude (dBV)"
          xRange={[0, 10]}
          yRange={[-95, 10]}
          markers={[{ x: AUDIO_BW / 1000, label: 'W=5k', color: '#D97706' }]}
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
