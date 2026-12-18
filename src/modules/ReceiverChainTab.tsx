import React, { useMemo, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import {
  AUDIO_BW,
  FS,
  applyFirZeroPhase,
  computeSpectrum,
  designSincBandpass,
  designSincLowpass,
  getIfNoiseBandwidthHz,
  hilbertTransform,
  signalPower,
} from '../dsp';
import { useSimulation } from '../state/SimulationContext';
import { Plot } from '../components/Plot';
import { ReadoutCard, SegmentedControl } from '../components/Controls';

const FIXED_IF_HZ = 25_000;

export const ReceiverChainTab: React.FC = () => {
  const { params, simResult } = useSimulation();
  const [domain, setDomain] = useState<'freq' | 'time'>('freq');
  const [focusedStageIdx, setFocusedStageIdx] = useState<number>(2); // Default focus: IF Filter

  const stages = useMemo(() => {
    const fc = params.carrierFreqHz;
    let maxMsg = 0;
    for (let i = 0; i < simResult.message.length; i++) {
      const a = Math.abs(simResult.message[i]);
      if (a > maxMsg) maxMsg = a;
    }

    const ifBwHz = getIfNoiseBandwidthHz(
      params.modulation,
      params.freqDeviationHz * maxMsg,
      AUDIO_BW
    );
    // Ensure IF passband covers full ±AUDIO_BW for SSB (which shifts to [IF-W, IF] or [IF, IF+W])
    const halfBw =
      params.modulation === 'ssb_usb' || params.modulation === 'ssb_lsb'
        ? AUDIO_BW + 250
        : Math.max(AUDIO_BW + 250, ifBwHz * 0.55);

    const rfLow = Math.max(1000, fc - halfBw * 1.35);
    const rfHigh = Math.min(FS * 0.48, fc + halfBw * 1.35);
    const rfCoeffs = designSincBandpass(rfLow, rfHigh, FS, 257);
    const rfOut = applyFirZeroPhase(simResult.received, rfCoeffs);

    const fLo = fc <= 70_000 ? fc + FIXED_IF_HZ : fc - FIXED_IF_HZ;
    const highSide = fLo > fc;
    const n = rfOut.length;
    const mixerOut = new Float64Array(n);
    const twoPiLo = 2 * Math.PI * fLo;
    for (let i = 0; i < n; i++) {
      const t = i / FS;
      mixerOut[i] = rfOut[i] * 2 * Math.cos(twoPiLo * t);
    }

    const ifLow = Math.max(1000, FIXED_IF_HZ - halfBw);
    const ifHigh = Math.min(FS * 0.45, FIXED_IF_HZ + halfBw);
    const ifCoeffs = designSincBandpass(ifLow, ifHigh, FS, 513);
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
      const signFlip = highSide ? -1 : 1;
      for (let i = 1; i < n; i++) {
        const cross = hilb.imag[i] * hilb.real[i - 1] - hilb.real[i] * hilb.imag[i - 1];
        const dot = hilb.real[i] * hilb.real[i - 1] + hilb.imag[i] * hilb.imag[i - 1];
        const instF = (Math.atan2(cross, dot) * FS) / (2 * Math.PI);
        rawDet[i] = (signFlip * (instF - FIXED_IF_HZ)) / kf;
      }
      rawDet[0] = rawDet[1] ?? 0;
    }

    const audioLpf = designSincLowpass(AUDIO_BW, FS, 513);
    const audioOut = applyFirZeroPhase(rawDet, audioLpf);

    const s1 = computeSpectrum(rfOut, FS, 'hann');
    const s2 = computeSpectrum(mixerOut, FS, 'hann');
    const s3 = computeSpectrum(ifOut, FS, 'hann');
    const s4 = computeSpectrum(rawDet, FS, 'hann');
    const s5 = computeSpectrum(audioOut, FS, 'hann');

    const pRf = signalPower(rfOut);
    const pMix = signalPower(mixerOut);
    const pIf = signalPower(ifOut);
    const pDet = signalPower(rawDet);
    const pAud = signalPower(audioOut);
    const pMsg = signalPower(simResult.message);

    // Correlation between original message and chain output
    let dot = 0;
    let normM = 0;
    let normA = 0;
    for (let i = 0; i < n; i++) {
      dot += simResult.message[i] * audioOut[i];
      normM += simResult.message[i] * simResult.message[i];
      normA += audioOut[i] * audioOut[i];
    }
    const corr = dot / (Math.sqrt(normM * normA) || 1);

    return {
      fLo,
      highSide,
      ifBwHz,
      corr,
      pMsg,
      pRf,
      pIf,
      pAud,
      freqsKhz: s1.freqsHz.map((f) => f / 1000),
      timeMs: simResult.timeSec.map((t) => t * 1000),
      list: [
        {
          id: '1. RF Filter',
          desc: `BPF @ ${(fc / 1000).toFixed(0)} kHz`,
          powerW: pRf,
          time: rfOut,
          specDb: s1.magDb,
          xRangeFreq: [0, 100] as [number, number],
          xRangeTime: [0, 0.8] as [number, number],
          color: '#0284C7',
        },
        {
          id: '2. Mixer (× LO)',
          desc: `f_LO = ${(fLo / 1000).toFixed(0)} kHz`,
          powerW: pMix,
          time: mixerOut,
          specDb: s2.magDb,
          xRangeFreq: [0, 100] as [number, number],
          xRangeTime: [0, 0.8] as [number, number],
          color: '#D97706',
        },
        {
          id: '3. IF Filter',
          desc: 'Fixed 25 kHz IF',
          powerW: pIf,
          time: ifOut,
          specDb: s3.magDb,
          xRangeFreq: [0, 60] as [number, number],
          xRangeTime: [0, 1.0] as [number, number],
          color: '#0284C7',
        },
        {
          id: '4. Detector',
          desc: `${params.receiverType.replace('_', ' ')}`,
          powerW: pDet,
          time: rawDet,
          specDb: s4.magDb,
          xRangeFreq: [0, 60] as [number, number],
          xRangeTime: [0, 3.0] as [number, number],
          color: '#D97706',
        },
        {
          id: '5. Audio LPF',
          desc: '5 kHz Baseband',
          powerW: pAud,
          time: audioOut,
          specDb: s5.magDb,
          xRangeFreq: [0, 15] as [number, number],
          xRangeTime: [0, 4.0] as [number, number],
          color: '#0284C7',
        },
      ],
    };
  }, [params, simResult.received, simResult.timeSec, simResult.message]);

  const focused = stages.list[focusedStageIdx] ?? stages.list[2];

  return (
    <div className="flex flex-col gap-5">
      {/* 1. HERO SCOPE (Active Stage Probe) */}
      <Plot
        hero
        title={`Primary Stage Probe: ${focused.id}`}
        subtitle={`${focused.desc} · Power = ${focused.powerW.toFixed(4)} W · ${stages.highSide ? 'High-side LO (inverted IF)' : 'Low-side LO'}`}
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
          ...(focusedStageIdx === 4 && domain === 'time'
            ? [
                {
                  label: 'Original m(t)',
                  x: stages.timeMs,
                  y: simResult.message,
                  color: '#D97706',
                  dashed: true,
                  lineWidth: 1.4,
                },
              ]
            : []),
        ]}
      />

      {/* 2. COMPACT READOUT STRIP */}
      <section className="border border-slate-200 rounded-md overflow-hidden bg-white grid grid-cols-2 lg:grid-cols-5 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 shadow-2xs">
        <ReadoutCard
          label="Active Stage Power"
          measured={focused.powerW.toFixed(4)}
          unit="W"
          note={focused.id}
        />
        <ReadoutCard
          label="LO Injection"
          measured={(stages.fLo / 1000).toFixed(0)}
          unit="kHz"
          note={stages.highSide ? 'High-side (f_RF + f_IF)' : 'Low-side (f_RF − f_IF)'}
        />
        <ReadoutCard
          label="Fixed IF Center"
          measured={(FIXED_IF_HZ / 1000).toFixed(0)}
          unit="kHz"
          bandwidth={`B_T=${(stages.ifBwHz / 1000).toFixed(1)}k`}
        />
        <ReadoutCard
          label="Output Audio Power"
          measured={stages.pAud.toFixed(4)}
          unit="W"
          theory={`${stages.pMsg.toFixed(4)} W (m)`}
          bandwidth="W=5.0k"
        />
        <ReadoutCard
          label="Chain Corr. ρ(out, m)"
          measured={stages.corr.toFixed(3)}
          theory="1.000"
          note={params.awgnEnabled ? `SNR_C = ${params.snrDb} dB` : 'Noiseless'}
        />
      </section>

      {/* 3. SLIM BLOCK DIAGRAM & STAGE PROBE SELECTOR */}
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

      {/* 4. ALL 5 STAGE MINI SCOPES */}
      <section className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
        {stages.list.map((st, idx) => (
          <Plot
            key={st.id}
            title={st.id}
            subtitle={`${st.desc} · ${st.powerW.toFixed(3)} W`}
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
              ...(idx === 4 && domain === 'time'
                ? [
                    {
                      label: 'Original m(t)',
                      x: stages.timeMs,
                      y: simResult.message,
                      color: '#D97706',
                      dashed: true,
                      lineWidth: 1.2,
                    },
                  ]
                : []),
            ]}
          />
        ))}
      </section>
    </div>
  );
};
