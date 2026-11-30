import React, { useMemo, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import {
  AUDIO_BW,
  FS,
  applyFirZeroPhase,
  computeSpectrum,
  designSincBandpass,
  designSincLowpass,
  getMessageBandwidthHz,
  getTransmissionBandwidthHz,
  hilbertTransform,
} from '../dsp';
import { useSimulation } from '../state/SimulationContext';
import { Plot } from '../components/Plot';
import { SegmentedControl } from '../components/Controls';

const FIXED_IF_HZ = 25_000;

export const ReceiverChainTab: React.FC = () => {
  const { params, simResult } = useSimulation();
  const [domain, setDomain] = useState<'freq' | 'time'>('freq');
  const [focusedStageIdx, setFocusedStageIdx] = useState<number>(2); // Default focus: IF Filter

  const stages = useMemo(() => {
    const fc = params.carrierFreqHz;
    const msgBw = getMessageBandwidthHz(params.inputType, params.messageFreqHz);
    const txBw = getTransmissionBandwidthHz(
      params.modulation,
      msgBw,
      params.freqDeviationHz * params.messageAmpV
    );
    const halfBw = Math.max(2500, txBw * 0.55);

    const rfLow = Math.max(1000, fc - halfBw * 1.4);
    const rfHigh = Math.min(FS * 0.48, fc + halfBw * 1.4);
    const rfCoeffs = designSincBandpass(rfLow, rfHigh, FS, 141);
    const rfOut = applyFirZeroPhase(simResult.received, rfCoeffs);

    const fLo = fc <= 70_000 ? fc + FIXED_IF_HZ : fc - FIXED_IF_HZ;
    const n = rfOut.length;
    const mixerOut = new Float64Array(n);
    const twoPiLo = 2 * Math.PI * fLo;
    for (let i = 0; i < n; i++) {
      const t = i / FS;
      mixerOut[i] = rfOut[i] * 2 * Math.cos(twoPiLo * t);
    }

    const ifLow = Math.max(1000, FIXED_IF_HZ - halfBw);
    const ifHigh = Math.min(FS * 0.45, FIXED_IF_HZ + halfBw);
    const ifCoeffs = designSincBandpass(ifLow, ifHigh, FS, 161);
    const ifOut = applyFirZeroPhase(mixerOut, ifCoeffs);

    const rawDet = new Float64Array(n);
    const gainComp = Math.pow(10, params.attenuationDb / 20);
    if (params.receiverType === 'envelope') {
      const hilb = hilbertTransform(ifOut, FS);
      const ka = Math.max(params.modIndex, 0.05);
      for (let i = 0; i < n; i++) {
        rawDet[i] =
          params.modulation === 'am'
            ? (hilb.envelope[i] * gainComp - 1.0) / ka
            : hilb.envelope[i] * gainComp;
      }
    } else if (params.receiverType === 'coherent') {
      const twoPiIf = 2 * Math.PI * FIXED_IF_HZ;
      for (let i = 0; i < n; i++) {
        const t = i / FS;
        rawDet[i] = ifOut[i] * gainComp * 2 * Math.cos(twoPiIf * t);
      }
      if (params.modulation === 'am') {
        const ka = Math.max(params.modIndex, 0.05);
        for (let i = 0; i < n; i++) rawDet[i] = (rawDet[i] - 1.0) / ka;
      }
    } else {
      const hilb = hilbertTransform(ifOut, FS);
      const kf = Math.max(params.freqDeviationHz, 1);
      const signFlip = fLo > fc ? -1 : 1;
      for (let i = 1; i < n; i++) {
        const cross = hilb.imag[i] * hilb.real[i - 1] - hilb.real[i] * hilb.imag[i - 1];
        const dot = hilb.real[i] * hilb.real[i - 1] + hilb.imag[i] * hilb.imag[i - 1];
        const instF = (Math.atan2(cross, dot) * FS) / (2 * Math.PI);
        rawDet[i] = (signFlip * (instF - FIXED_IF_HZ)) / kf;
      }
    }

    const audioLpf = designSincLowpass(AUDIO_BW, FS, 129);
    const audioOut = applyFirZeroPhase(rawDet, audioLpf);

    const s1 = computeSpectrum(rfOut, FS, 'hann');
    const s2 = computeSpectrum(mixerOut, FS, 'hann');
    const s3 = computeSpectrum(ifOut, FS, 'hann');
    const s4 = computeSpectrum(rawDet, FS, 'hann');
    const s5 = computeSpectrum(audioOut, FS, 'hann');

    return {
      fLo,
      freqsKhz: s1.freqsHz.map((f) => f / 1000),
      timeMs: simResult.timeSec.map((t) => t * 1000),
      list: [
        {
          id: '1. RF Filter',
          desc: `BPF @ ${(fc / 1000).toFixed(0)} kHz`,
          time: rfOut,
          specDb: s1.magDb,
          xRangeFreq: [0, 100] as [number, number],
          xRangeTime: [0, 0.8] as [number, number],
          color: '#0284C7',
        },
        {
          id: '2. Mixer (× LO)',
          desc: `f_LO = ${(fLo / 1000).toFixed(0)} kHz`,
          time: mixerOut,
          specDb: s2.magDb,
          xRangeFreq: [0, 100] as [number, number],
          xRangeTime: [0, 0.8] as [number, number],
          color: '#D97706',
        },
        {
          id: '3. IF Filter',
          desc: 'Fixed 25 kHz IF',
          time: ifOut,
          specDb: s3.magDb,
          xRangeFreq: [0, 60] as [number, number],
          xRangeTime: [0, 1.0] as [number, number],
          color: '#0284C7',
        },
        {
          id: '4. Detector',
          desc: `${params.receiverType.replace('_', ' ')}`,
          time: rawDet,
          specDb: s4.magDb,
          xRangeFreq: [0, 60] as [number, number],
          xRangeTime: [0, 3.0] as [number, number],
          color: '#D97706',
        },
        {
          id: '5. Audio LPF',
          desc: '5 kHz Baseband',
          time: audioOut,
          specDb: s5.magDb,
          xRangeFreq: [0, 15] as [number, number],
          xRangeTime: [0, 4.0] as [number, number],
          color: '#0284C7',
        },
      ],
    };
  }, [params, simResult.received, simResult.timeSec]);

  const focused = stages.list[focusedStageIdx] ?? stages.list[2];

  return (
    <div className="flex flex-col gap-5">
      {/* 1. HERO SCOPE (Active Stage Probe) */}
      <Plot
        hero
        title={`Primary Stage Probe: ${focused.id}`}
        subtitle={`${focused.desc} · Click any block below to probe on main scope`}
        xLabel={domain === 'freq' ? 'Frequency (kHz)' : 'Time (ms)'}
        yLabel={domain === 'freq' ? 'Magnitude (dBV)' : 'Voltage (V)'}
        xRange={domain === 'freq' ? focused.xRangeFreq : focused.xRangeTime}
        yRange={domain === 'freq' ? [-90, 10] : undefined}
        series={[
          {
            label: focused.id,
            x: domain === 'freq' ? stages.freqsKhz : stages.timeMs,
            y: domain === 'freq' ? focused.specDb : focused.time,
            color: focused.color,
            lineWidth: 1.7,
          },
        ]}
      />

      {/* 2. SLIM BLOCK DIAGRAM & STAGE PROBE SELECTOR */}
      <section className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-y border-slate-200 bg-white px-4 py-3 rounded-md shadow-2xs">
        <div className="flex flex-wrap items-center gap-2">
          {stages.list.map((st, idx) => {
            const active = idx === focusedStageIdx;
            return (
              <React.Fragment key={st.id}>
                <button
                  type="button"
                  onClick={() => setFocusedStageIdx(idx)}
                  className={`px-3 py-1.5 text-left transition-colors cursor-pointer border-b-2 ${
                    active
                      ? 'border-[#0284C7] text-[#0284C7]'
                      : 'border-transparent text-slate-700 hover:text-slate-950'
                  }`}
                >
                  <div className="text-xs font-semibold whitespace-nowrap">{st.id}</div>
                  <div className="text-[11px] font-mono text-slate-500 whitespace-nowrap">
                    {st.desc}
                  </div>
                </button>
                {idx < stages.list.length - 1 && (
                  <ArrowRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                )}
              </React.Fragment>
            );
          })}
        </div>

        <div className="w-56 shrink-0">
          <SegmentedControl<'freq' | 'time'>
            label="Scope Domain"
            value={domain}
            options={[
              { value: 'freq', label: 'Frequency (dBV)' },
              { value: 'time', label: 'Time (V)' },
            ]}
            onChange={setDomain}
          />
        </div>
      </section>

      {/* 3. ALL 5 STAGE MINI SCOPES */}
      <section className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
        {stages.list.map((st) => (
          <Plot
            key={st.id}
            title={st.id}
            subtitle={st.desc}
            xLabel={domain === 'freq' ? 'Frequency (kHz)' : 'Time (ms)'}
            yLabel={domain === 'freq' ? 'Magnitude (dBV)' : 'Voltage (V)'}
            xRange={domain === 'freq' ? st.xRangeFreq : st.xRangeTime}
            yRange={domain === 'freq' ? [-90, 10] : undefined}
            height={195}
            series={[
              {
                label: st.id,
                x: domain === 'freq' ? stages.freqsKhz : stages.timeMs,
                y: domain === 'freq' ? st.specDb : st.time,
                color: st.color,
                lineWidth: 1.5,
              },
            ]}
          />
        ))}
      </section>
    </div>
  );
};
