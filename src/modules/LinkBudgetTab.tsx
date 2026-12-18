import React, { useEffect, useMemo, useState } from 'react';
import { useSimulation } from '../state/SimulationContext';
import { Plot } from '../components/Plot';
import { ParameterSlider, ReadoutCard, SegmentedControl, ToggleSwitch } from '../components/Controls';

const SPEED_OF_LIGHT = 299_792_458;
const BOLTZMANN_K = 1.380649e-23;
const T0_KELVIN = 290;

interface RfStage {
  name: string;
  gainDb: number;
  nfDb: number;
}

const DEFAULT_STAGES: RfStage[] = [
  { name: 'Stage 1: LNA', gainDb: 18, nfDb: 1.4 },
  { name: 'Stage 2: Mixer', gainDb: -6, nfDb: 7.0 },
  { name: 'Stage 3: IF Amp', gainDb: 25, nfDb: 4.0 },
  { name: 'Stage 4: Post Amp', gainDb: 10, nfDb: 6.0 },
];

export const LinkBudgetTab: React.FC = () => {
  const { resetCounter } = useSimulation();
  const [txPowerDbm, setTxPowerDbm] = useState<number>(30);
  const [txGainDbi, setTxGainDbi] = useState<number>(6);
  const [rxGainDbi, setRxGainDbi] = useState<number>(3);
  const [distanceKm, setDistanceKm] = useState<number>(25);
  const [freqMhz, setFreqMhz] = useState<number>(915);
  const [bwKhz, setBwKhz] = useState<number>(200);
  const [manualNfDb, setManualNfDb] = useState<number>(4.5);
  const [miscLossDb, setMiscLossDb] = useState<number>(2.0);
  const [requiredSnrDb, setRequiredSnrDb] = useState<number>(15.0);

  // Friis Cascade Noise Figure state
  const [useCascadeNf, setUseCascadeNf] = useState<boolean>(true);
  const [numStages, setNumStages] = useState<number>(3);
  const [stages, setStages] = useState<RfStage[]>(DEFAULT_STAGES);

  useEffect(() => {
    setTxPowerDbm(30);
    setTxGainDbi(6);
    setRxGainDbi(3);
    setDistanceKm(25);
    setFreqMhz(915);
    setBwKhz(200);
    setManualNfDb(4.5);
    setMiscLossDb(2.0);
    setRequiredSnrDb(15.0);
    setUseCascadeNf(true);
    setNumStages(3);
    setStages(DEFAULT_STAGES);
  }, [resetCounter]);

  const updateStage = (idx: number, patch: Partial<RfStage>) => {
    setStages((prev) => prev.map((s, i) => (i === idx ? { ...s, ...patch } : s)));
  };

  // Friis cascaded noise figure & equivalent noise temperature
  const cascade = useMemo(() => {
    const activeStages = stages.slice(0, numStages);
    let fTotal = 1;
    let cumGainLin = 1;

    const stageContributionsDb: number[] = [];
    for (let i = 0; i < activeStages.length; i++) {
      const fLin = Math.pow(10, activeStages[i].nfDb / 10);
      const gLin = Math.pow(10, activeStages[i].gainDb / 10);
      if (i === 0) {
        fTotal = fLin;
        stageContributionsDb.push(10 * Math.log10(fLin));
      } else {
        const contrib = (fLin - 1) / Math.max(cumGainLin, 1e-9);
        fTotal += contrib;
        stageContributionsDb.push(contrib);
      }
      cumGainLin *= gLin;
    }

    const totalNfDb = 10 * Math.log10(Math.max(fTotal, 1));
    const equivTempK = T0_KELVIN * (fTotal - 1);
    const totalGainDb = activeStages.reduce((acc, s) => acc + s.gainDb, 0);

    return {
      fTotal,
      totalNfDb,
      equivTempK,
      totalGainDb,
      stageContributionsDb,
    };
  }, [stages, numStages]);

  const activeNfDb = useCascadeNf ? cascade.totalNfDb : manualNfDb;

  const calc = useMemo(() => {
    const fHz = freqMhz * 1e6;
    const dM = distanceKm * 1000;
    const bHz = bwKhz * 1000;
    const lambdaM = SPEED_OF_LIGHT / fHz;

    const fsplDb = 20 * Math.log10((4 * Math.PI * dM) / lambdaM);
    const eirpDbm = txPowerDbm + txGainDbi;
    const rxPowerDbm = eirpDbm + rxGainDbi - fsplDb - miscLossDb;

    const thermalNoiseW = BOLTZMANN_K * T0_KELVIN * bHz;
    const thermalNoiseDbm = 10 * Math.log10(thermalNoiseW * 1000);
    const totalNoiseDbm = thermalNoiseDbm + activeNfDb;
    const snrDb = rxPowerDbm - totalNoiseDbm;
    const linkMarginDb = snrDb - requiredSnrDb;
    const cn0DbHz = rxPowerDbm - (10 * Math.log10(BOLTZMANN_K * T0_KELVIN * 1000) + activeNfDb);
    const maxFsplDb = eirpDbm + rxGainDbi - miscLossDb - totalNoiseDbm - requiredSnrDb;
    const maxRangeKm = (lambdaM / (4 * Math.PI * 1000)) * Math.pow(10, maxFsplDb / 20);

    const maxDist = Math.max(50, distanceKm * 2.5);
    const pts = 160;
    const distArr = new Float64Array(pts);
    const rxCurve = new Float64Array(pts);
    const snrCurve = new Float64Array(pts);
    const reqCurve = new Float64Array(pts);

    for (let i = 0; i < pts; i++) {
      const dk = 0.5 + (i / (pts - 1)) * (maxDist - 0.5);
      distArr[i] = dk;
      const loss = 20 * Math.log10((4 * Math.PI * dk * 1000) / lambdaM);
      const pr = eirpDbm + rxGainDbi - loss - miscLossDb;
      rxCurve[i] = pr;
      snrCurve[i] = pr - totalNoiseDbm;
      reqCurve[i] = requiredSnrDb;
    }

    return {
      lambdaM,
      fsplDb,
      eirpDbm,
      rxPowerDbm,
      thermalNoiseDbm,
      totalNoiseDbm,
      snrDb,
      linkMarginDb,
      cn0DbHz,
      maxRangeKm,
      distArr,
      rxCurve,
      snrCurve,
      reqCurve,
      maxDist,
    };
  }, [
    txPowerDbm,
    txGainDbi,
    rxGainDbi,
    distanceKm,
    freqMhz,
    bwKhz,
    activeNfDb,
    miscLossDb,
    requiredSnrDb,
  ]);

  return (
    <div className="flex flex-col gap-5">
      {/* 1. HERO SCOPE */}
      <Plot
        hero
        title="Primary Scope: Link SNR vs. Propagation Distance & Required SNR Threshold"
        subtitle={`d = ${distanceKm} km · fc = ${freqMhz} MHz · Active NF = ${activeNfDb.toFixed(2)} dB (${useCascadeNf ? 'Friis Cascade' : 'Manual'}) · d_max = ${calc.maxRangeKm >= 10 ? calc.maxRangeKm.toFixed(1) : calc.maxRangeKm.toFixed(2)} km`}
        xLabel="Distance (km)"
        yLabel="SNR (dB)"
        xRange={[0, calc.maxDist]}
        markers={[
          { x: distanceKm, label: `d=${distanceKm}km`, color: '#D97706' },
          ...(calc.maxRangeKm > 0 && calc.maxRangeKm <= calc.maxDist
            ? [
                {
                  x: calc.maxRangeKm,
                  label: `d_max=${calc.maxRangeKm >= 10 ? calc.maxRangeKm.toFixed(1) : calc.maxRangeKm.toFixed(2)}km`,
                  color: '#059669',
                },
              ]
            : []),
        ]}
        series={[
          { label: 'Link SNR (dB)', x: calc.distArr, y: calc.snrCurve, color: '#0284C7', lineWidth: 1.9 },
          {
            label: `Required SNR (${requiredSnrDb.toFixed(1)} dB)`,
            x: calc.distArr,
            y: calc.reqCurve,
            color: '#D97706',
            dashed: true,
            lineWidth: 1.6,
          },
        ]}
      />

      {/* 2. DIGITAL READOUT STRIP */}
      <section className="border border-slate-200 rounded-md overflow-hidden bg-white grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 shadow-2xs">
        <ReadoutCard
          label="Free-Space Path Loss"
          measured={calc.fsplDb.toFixed(2)}
          unit="dB"
          note={`λ = ${(calc.lambdaM * 100).toFixed(2)} cm`}
        />
        <ReadoutCard
          label="Received Power (Pr)"
          measured={calc.rxPowerDbm.toFixed(2)}
          unit="dBm"
          note={`EIRP = ${calc.eirpDbm.toFixed(1)} dBm`}
        />
        <ReadoutCard
          label="Total Cascade NF"
          measured={cascade.totalNfDb.toFixed(2)}
          unit="dB"
          bandwidth={`${numStages} stages`}
          note={`T_e = ${cascade.equivTempK.toFixed(1)} K`}
        />
        <ReadoutCard
          label="Equiv. Noise Temp (Te)"
          measured={cascade.equivTempK.toFixed(1)}
          unit="K"
          theory={`${(T0_KELVIN * (Math.pow(10, cascade.totalNfDb / 10) - 1)).toFixed(1)} K`}
        />
        <ReadoutCard
          label="Link Output SNR"
          measured={calc.snrDb.toFixed(2)}
          unit="dB"
          note={`C/N₀ = ${calc.cn0DbHz.toFixed(1)} dB·Hz`}
        />
        <ReadoutCard
          label="Link Margin (vs Req)"
          measured={`${calc.linkMarginDb >= 0 ? '+' : ''}${calc.linkMarginDb.toFixed(2)}`}
          unit="dB"
          note={`${calc.linkMarginDb >= 0 ? '● CLOSES' : '▲ SHORT'} · d_max = ${calc.maxRangeKm >= 10 ? calc.maxRangeKm.toFixed(1) : calc.maxRangeKm.toFixed(2)} km`}
        />
      </section>

      {/* 3. FRIIS CASCADE NOISE FIGURE CALCULATOR */}
      <section className="border border-slate-200 rounded-md bg-white p-4 flex flex-col gap-4 shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
          <div>
            <h3 className="text-xs font-mono font-bold tracking-wider text-sky-700 uppercase">
              Friis Cascaded Noise Figure Calculator (F = F₁ + (F₂−1)/G₁ + …)
            </h3>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Configure up to 4 RF stages · Net Rx Chain Gain = {cascade.totalGainDb.toFixed(1)} dB ·
              Total NF = {cascade.totalNfDb.toFixed(2)} dB · T_e = {cascade.equivTempK.toFixed(1)} K
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-4">
            <div className="w-48">
              <SegmentedControl<string>
                label="Number of Stages"
                value={String(numStages)}
                options={[
                  { value: '1', label: '1' },
                  { value: '2', label: '2' },
                  { value: '3', label: '3' },
                  { value: '4', label: '4' },
                ]}
                onChange={(v) => setNumStages(Number(v))}
              />
            </div>

            <div className="w-52">
              <ToggleSwitch
                label="Use Cascade NF in Link"
                checked={useCascadeNf}
                onChange={setUseCascadeNf}
                description={useCascadeNf ? 'Using Friis NF' : 'Using manual NF slider'}
              />
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {stages.slice(0, numStages).map((st, idx) => (
            <div
              key={st.name}
              className="border border-slate-200 rounded-md p-3 bg-[#F8FAFC] flex flex-col gap-2.5"
            >
              <div className="text-xs font-semibold text-slate-800 border-b border-slate-200 pb-1">
                {st.name}
              </div>
              <ParameterSlider
                label="Gain (G)"
                value={st.gainDb}
                min={-12}
                max={35}
                step={0.5}
                unit="dB"
                onChange={(v) => updateStage(idx, { gainDb: v })}
              />
              <ParameterSlider
                label="Noise Figure (NF)"
                value={st.nfDb}
                min={0.5}
                max={15}
                step={0.1}
                unit="dB"
                onChange={(v) => updateStage(idx, { nfDb: v })}
              />
            </div>
          ))}
        </div>
      </section>

      {/* 4. SLIM HORIZONTAL LINK PARAMETERS DECK */}
      <section className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-5 border-b border-slate-200 pb-4">
        <ParameterSlider
          label="Transmit Power (Pt)"
          value={txPowerDbm}
          min={-10}
          max={50}
          step={1}
          unit="dBm"
          onChange={setTxPowerDbm}
        />
        <ParameterSlider
          label="Tx Antenna Gain (Gt)"
          value={txGainDbi}
          min={0}
          max={40}
          step={0.5}
          unit="dBi"
          onChange={setTxGainDbi}
        />
        <ParameterSlider
          label="Rx Antenna Gain (Gr)"
          value={rxGainDbi}
          min={0}
          max={40}
          step={0.5}
          unit="dBi"
          onChange={setRxGainDbi}
        />
        <ParameterSlider
          label="Distance (d)"
          value={distanceKm}
          min={0.5}
          max={300}
          step={0.5}
          unit="km"
          onChange={setDistanceKm}
        />
        <ParameterSlider
          label="Required SNR (Threshold)"
          value={requiredSnrDb}
          min={0}
          max={40}
          step={0.5}
          unit="dB"
          onChange={setRequiredSnrDb}
        />
        <ParameterSlider
          label="Frequency (fc)"
          value={freqMhz}
          min={50}
          max={6000}
          step={5}
          unit="MHz"
          onChange={setFreqMhz}
        />
        <ParameterSlider
          label="Bandwidth (B)"
          value={bwKhz}
          min={5}
          max={2000}
          step={5}
          unit="kHz"
          onChange={setBwKhz}
        />
        <ParameterSlider
          label="Manual NF Override"
          value={manualNfDb}
          min={0.5}
          max={15}
          step={0.5}
          unit="dB"
          disabled={useCascadeNf}
          onChange={setManualNfDb}
        />
        <ParameterSlider
          label="Misc Losses (L)"
          value={miscLossDb}
          min={0}
          max={15}
          step={0.5}
          unit="dB"
          onChange={setMiscLossDb}
        />
      </section>

      {/* 5. SECONDARY SCOPE */}
      <Plot
        title="Link Power Level Breakdown (dBm)"
        subtitle="Tx Power → EIRP → Received Power → Thermal & Receiver Noise Floor"
        xLabel="Link Stage"
        yLabel="Power Level (dBm)"
        mode="bar"
        height={230}
        yRange={[-140, 80]}
        bars={[
          {
            label: 'Stage Level (dBm)',
            categories: ['Pt', 'EIRP', 'Pr (Rx)', 'kTB', 'N_rx (kTB+NF)'],
            values: [
              txPowerDbm,
              calc.eirpDbm,
              calc.rxPowerDbm,
              calc.thermalNoiseDbm,
              calc.totalNoiseDbm,
            ],
            color: '#0284C7',
          },
        ]}
      />
    </div>
  );
};
