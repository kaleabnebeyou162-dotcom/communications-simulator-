import React, { useEffect, useMemo, useState } from 'react';
import { useSimulation } from '../state/SimulationContext';
import { Plot } from '../components/Plot';
import { ParameterSlider, ReadoutCard } from '../components/Controls';

const SPEED_OF_LIGHT = 299_792_458;
const BOLTZMANN_K = 1.380649e-23;
const T0_KELVIN = 290;

export const LinkBudgetTab: React.FC = () => {
  const { resetCounter } = useSimulation();
  const [txPowerDbm, setTxPowerDbm] = useState<number>(30);
  const [txGainDbi, setTxGainDbi] = useState<number>(6);
  const [rxGainDbi, setRxGainDbi] = useState<number>(3);
  const [distanceKm, setDistanceKm] = useState<number>(25);
  const [freqMhz, setFreqMhz] = useState<number>(915);
  const [bwKhz, setBwKhz] = useState<number>(200);
  const [noiseFigureDb, setNoiseFigureDb] = useState<number>(4.5);
  const [miscLossDb, setMiscLossDb] = useState<number>(2.0);

  useEffect(() => {
    setTxPowerDbm(30);
    setTxGainDbi(6);
    setRxGainDbi(3);
    setDistanceKm(25);
    setFreqMhz(915);
    setBwKhz(200);
    setNoiseFigureDb(4.5);
    setMiscLossDb(2.0);
  }, [resetCounter]);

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
    const totalNoiseDbm = thermalNoiseDbm + noiseFigureDb;
    const snrDb = rxPowerDbm - totalNoiseDbm;
    const cn0DbHz = rxPowerDbm - (10 * Math.log10(BOLTZMANN_K * T0_KELVIN * 1000) + noiseFigureDb);

    const maxDist = Math.max(50, distanceKm * 2.5);
    const pts = 160;
    const distArr = new Float64Array(pts);
    const rxCurve = new Float64Array(pts);
    const snrCurve = new Float64Array(pts);

    for (let i = 0; i < pts; i++) {
      const dk = 0.5 + (i / (pts - 1)) * (maxDist - 0.5);
      distArr[i] = dk;
      const loss = 20 * Math.log10((4 * Math.PI * dk * 1000) / lambdaM);
      const pr = eirpDbm + rxGainDbi - loss - miscLossDb;
      rxCurve[i] = pr;
      snrCurve[i] = pr - totalNoiseDbm;
    }

    return {
      lambdaM,
      fsplDb,
      eirpDbm,
      rxPowerDbm,
      thermalNoiseDbm,
      totalNoiseDbm,
      snrDb,
      cn0DbHz,
      distArr,
      rxCurve,
      snrCurve,
      maxDist,
    };
  }, [txPowerDbm, txGainDbi, rxGainDbi, distanceKm, freqMhz, bwKhz, noiseFigureDb, miscLossDb]);

  return (
    <div className="flex flex-col gap-5">
      {/* 1. HERO SCOPE */}
      <Plot
        hero
        title="Primary Scope: Link SNR vs. Propagation Distance"
        subtitle={`Operating point d = ${distanceKm} km · fc = ${freqMhz} MHz · NF = ${noiseFigureDb} dB`}
        xLabel="Distance (km)"
        yLabel="SNR (dB)"
        xRange={[0, calc.maxDist]}
        markers={[{ x: distanceKm, label: `d=${distanceKm}km`, color: '#D97706' }]}
        series={[
          { label: 'Link SNR (dB)', x: calc.distArr, y: calc.snrCurve, color: '#0284C7', lineWidth: 1.9 },
        ]}
      />

      {/* 2. DIGITAL READOUT STRIP */}
      <section className="border border-slate-200 rounded-md overflow-hidden bg-white grid grid-cols-2 lg:grid-cols-5 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 shadow-2xs">
        <ReadoutCard
          label="Free-Space Path Loss"
          measured={calc.fsplDb.toFixed(2)}
          unit="dB"
          note={`λ = ${(calc.lambdaM * 100).toFixed(2)} cm`}
        />
        <ReadoutCard
          label="EIRP (Pt + Gt)"
          measured={calc.eirpDbm.toFixed(2)}
          unit="dBm"
          note={`${Math.pow(10, (calc.eirpDbm - 30) / 10).toFixed(2)} W`}
        />
        <ReadoutCard
          label="Received Power (Pr)"
          measured={calc.rxPowerDbm.toFixed(2)}
          unit="dBm"
          note="Friis equation"
        />
        <ReadoutCard
          label="Rx Noise Floor (N)"
          measured={calc.totalNoiseDbm.toFixed(2)}
          unit="dBm"
          theory={`${calc.thermalNoiseDbm.toFixed(1)} + NF`}
        />
        <ReadoutCard
          label="Link Output SNR"
          measured={calc.snrDb.toFixed(2)}
          unit="dB"
          note={`C/N₀ = ${calc.cn0DbHz.toFixed(1)} dB·Hz`}
        />
      </section>

      {/* 3. SLIM HORIZONTAL CONTROL DECK */}
      <section className="grid grid-cols-2 md:grid-cols-4 gap-5 border-b border-slate-200 pb-4">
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
          label="Noise Figure (NF)"
          value={noiseFigureDb}
          min={0.5}
          max={15}
          step={0.5}
          unit="dB"
          onChange={setNoiseFigureDb}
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

      {/* 4. SECONDARY SCOPE */}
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
