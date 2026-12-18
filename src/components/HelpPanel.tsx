import React from 'react';
import { BookOpen, Info, X } from 'lucide-react';
import { TabId } from '../dsp';
import { useSimulation } from '../state/SimulationContext';

export const TAB_GUIDE: Record<
  TabId,
  { title: string; summary: string; formula: string; checks: string[] }
> = {
  simulator: {
    title: 'Main Communication Chain',
    summary:
      'Compare measured power, occupied bandwidth, efficiency, and pre-/post-detection SNR directly against textbook derivations using explicit noise bandwidths B_T and W.',
    formula: 'AM: SNR_o = [μ²Pm/(1+μ²Pm)]·SNR_C | DSB/SSB: SNR_o = SNR_C | FM: 3β_W² Pm,norm SNR_C',
    checks: [
      'Set AM μ > 1 with Envelope detector to see overmodulation distortion & theory invalidation.',
      'Check Pre-Det SNR (over B_T = 2W or W) vs Output SNR (over W = 5 kHz) across 10–40 dB.',
      'Toggle AWGN off to isolate filter and detector fidelity.',
    ],
  },
  transforms: {
    title: 'Fourier & Hilbert Transforms',
    summary:
      'Inspect the DFT magnitude spectrum (dBV) and FFT-computed Hilbert transform z(t) = x(t) + j·H{x(t)} before and after modulation, overlaid with theoretical harmonic & instantaneous frequency lines.',
    formula: 'z(t) = x(t) + j·x̂(t),  |z(t)| = env,  f_inst = (1/2π)·dφ/dt',
    checks: [
      'Verify that Hilbert shifts a cosine by -90° into sine (orthogonality ≈ 0.0000).',
      'Check triangle vs pulse harmonic decay rates (1/n² vs 1/n) and carrier/sideband positions.',
      'Compare FM f_inst(t) directly against theoretical fc + kf·m(t).',
    ],
  },
  coherent: {
    title: 'Coherent AM / DSB-SC / SSB',
    summary:
      'Test product detection with local oscillator phase error (Δφ) and frequency offset (Δf). Compare recovered peak amplitude relative to m(t) against μ·|cos Δφ|, |cos Δφ|, or 1.',
    formula: 'y_AM = μ·m(t)cos(Δφ) (DC removed) | y_DSB = m(t)cos(Δφ) | y_SSB = m cos(Δφ) ∓ m̂ sin(Δφ)',
    checks: [
      'At Δφ = 90°, DSB-SC and AM undergo complete quadrature nulling.',
      'For SSB at Δφ = 90°, amplitude ratio remains 1.000 while waveform becomes ±m̂(t).',
      'Compare the Amplitude Ratio vs Δφ sweep curve against |cos(Δφ)| (normalized ρ = ±1 for AM/DSB-SC, cos Δφ for SSB).',
    ],
  },
  fm_bessel: {
    title: 'FM & Bessel Spectrum Explorer',
    summary:
      'Explore narrowband vs wideband FM sideband amplitudes J_n(β) and Carson bandwidth rule with theoretical spectral markers.',
    formula: 's(t) = Σ J_n(β) cos((ωc + nωm)t),  B_C = 2(β + 1)fm',
    checks: [
      'Set β ≈ 2.405 or 5.520 to observe the carrier null J_0(β) = 0.',
      'Compare measured FFT peaks directly against computed |J_n(β)|.',
      'Verify 99% power bandwidth stays close to Carson’s rule.',
    ],
  },
  superhet: {
    title: 'Superheterodyne Tuner & Image Rejection',
    summary:
      'Tune an AM broadcast RF band using high-side LO injection into a fixed 455 kHz IF filter, inject an adjustable image interferer at f_LO + f_IF, and test a tunable RF front-end filter (f0, Q).',
    formula: 'f_LO = f_RF + f_IF,  f_image = f_LO + f_IF,  |H_RF(f)| = [1 + Q²(f/f0 - f0/f)²]^(-1/2)',
    checks: [
      'Inject an image interferer at f_image and vary RF filter Q to verify measured vs theoretical rejection (dB).',
      'Compare and audition demodulated audio with vs without the RF front-end filter.',
    ],
  },
  awgn_snr: {
    title: 'AWGN Channel & SNR Sweep Explorer',
    summary:
      'Sweep Channel SNR_C = P_T/(N_0 W) from -5 to 40 dB in a Web Worker for AM, DSB-SC, SSB, and FM, comparing measured Output SNR and SNR Improvement against theory.',
    formula: 'SNR_C = P_T/(N0·W),  W = 5 kHz,  SNR_pre = SNR_C·(W/B_T),  ΔSNR = SNR_o − SNR_C',
    checks: [
      'Verify DSB-SC and SSB achieve SNR_o = SNR_C (0 dB improvement relative to W).',
      'Confirm AM (μ = 0.8) tracks μ²Pm/(1 + μ²Pm) ≈ -6.15 dB relative to SNR_C.',
      'Observe FM quadratic gain above threshold and sharp threshold drop below ~10 dB IF CNR.',
    ],
  },
  fm_threshold: {
    title: 'FM Threshold & Pre-/De-Emphasis',
    summary:
      'Sweep FM vs AM envelope across SNR_C to pinpoint the FM threshold knee below ~10 dB IF CNR, and test selectable τ (default 75 µs) pre-/de-emphasis improvement.',
    formula: 'SNR_o,FM = 3β_W² Pm,norm SNR_C,  G_pe = (∫₀^W f² df) / (∫₀^W f² |H_de(f)|² df)  [f₁ = 1/2πτ, f₂ = 25 kHz]',
    checks: [
      'Inspect the SNR sweep to locate where measured FM departs (>1 dB) from the 3β_W² line.',
      'Compare FM against AM Envelope across the threshold region.',
      'Adjust τ (25–100 µs) and check measured vs theoretical de-emphasis SNR improvement (dB).',
    ],
  },
  link_budget: {
    title: 'Link Budget & Cascade Noise Figure',
    summary:
      'Compute Friis cascaded Noise Figure across up to 4 RF/IF stages, system noise temperature, Free-Space Path Loss, kTB + NF noise floor, and link margin above required SNR.',
    formula: 'F_tot = F1 + (F2−1)/G1 + (F3−1)/(G1G2) + ...,  Te = T0(F_tot−1),  Margin = SNR − SNR_req',
    checks: [
      'Notice how Stage 1 LNA gain suppresses noise figure contributions from later stages.',
      'Check how Required SNR sets the maximum operating range on the SNR vs Distance plot.',
    ],
  },
  receiver_chain: {
    title: 'Complete AM/FM Receiver Chain',
    summary:
      'Trace the live signal stage-by-stage through RF Filter, Mixer, IF Filter, Detector, and 5 kHz Audio LPF.',
    formula: 'RF BPF → Mixer (× LO) → IF BPF (25 kHz) → Detector → Audio LPF (5 kHz)',
    checks: [
      'Watch out-of-band noise shrink at RF BPF and IF BPF stages.',
      'Compare detector output before vs after the final 5 kHz audio LPF.',
    ],
  },
  media: {
    title: 'Audio & Video Frame Reconstruction Lab',
    summary:
      'Upload audio or video (up to 30 s). Audition 5 kHz band-limited audio through the DSP chain and transmit raster-scanned 64×64 grayscale video frames through modulation + AWGN.',
    formula: 'Frame (64×64) → 1-D Raster (32 samp/px) → Mod + AWGN → Demod → Reconstruction & PSNR',
    checks: [
      'Scrub the video frame timestamp and vary Channel SNR_C to watch analog snow and PSNR respond.',
      'Compare AM vs FM image reconstruction quality and threshold behavior.',
    ],
  },
};

export const BottomReferenceStrip: React.FC = () => {
  const { activeTab } = useSimulation();
  const guide = TAB_GUIDE[activeTab];

  return (
    <footer className="border-t border-slate-200 bg-white px-4 lg:px-6 py-2.5 text-[11px] text-slate-600">
      <div className="max-w-[1440px] mx-auto flex flex-wrap items-center justify-between gap-x-6 gap-y-1">
        <div className="flex items-center gap-2 min-w-0">
          <span className="font-semibold text-slate-900 shrink-0">{guide.title}</span>
          <span aria-hidden="true" className="text-slate-300">·</span>
          <span className="font-mono text-amber-700 truncate">{guide.formula}</span>
        </div>
        <div className="text-slate-500 shrink-0">
          <span className="font-mono text-slate-800 font-medium">fs = 200 kHz</span> · Baseband{' '}
          <span className="font-mono text-slate-800 font-medium">W = 5 kHz</span>
        </div>
      </div>
    </footer>
  );
};

export const HelpDrawer: React.FC<{ open: boolean; onClose: () => void }> = ({
  open,
  onClose,
}) => {
  const { activeTab } = useSimulation();
  const guide = TAB_GUIDE[activeTab];

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div
        className="fixed inset-0 bg-slate-900/25 backdrop-blur-[1px]"
        onClick={onClose}
        aria-hidden="true"
      />
      <aside className="relative z-10 w-full max-w-md bg-white border-l border-slate-200 p-5 flex flex-col gap-5 overflow-y-auto shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 pb-3">
          <div className="flex items-center gap-2">
            <BookOpen className="w-4 h-4 text-sky-600 shrink-0" />
            <h3 className="text-sm font-semibold text-slate-900">Lab Guide &amp; Theory</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Help Panel"
            className="p-1 text-slate-500 hover:text-slate-900 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex flex-col gap-2">
          <h4 className="text-xs font-semibold text-sky-700">{guide.title}</h4>
          <p className="text-xs text-slate-600 leading-relaxed">{guide.summary}</p>
          <div className="bg-slate-50 border border-slate-200 rounded p-2.5 text-[11px] font-mono text-amber-700 leading-relaxed break-words">
            {guide.formula}
          </div>
        </div>

        <div className="flex flex-col gap-2">
          <div className="text-xs font-semibold text-slate-900">Theory Checks</div>
          <ul className="flex flex-col gap-2 text-xs text-slate-600 leading-relaxed list-disc pl-4">
            {guide.checks.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </div>

        {/* Explicit Noise Bandwidth Definitions & SNR Derivations */}
        <div className="border-t border-slate-200 pt-4 flex flex-col gap-2.5 text-[11px] text-slate-600 leading-relaxed">
          <div className="flex items-center gap-1.5 font-semibold text-slate-800">
            <Info className="w-3.5 h-3.5 text-sky-600 shrink-0" />
            <span>Noise Bandwidth Definitions &amp; SNR Derivation</span>
          </div>

          <div className="bg-slate-50 border border-slate-200 rounded p-3 flex flex-col gap-2 font-mono text-[10.5px] text-slate-700">
            <div>
              <span className="font-semibold text-slate-900">1. Bandwidths:</span> W = 5.0 kHz
              (audio LPF). B_T = 2W (10 kHz) for AM/DSB-SC; B_T = W (5 kHz) for SSB; Carson
              B_T = 2(Δf_pk + W) for FM.
            </div>
            <div>
              <span className="font-semibold text-slate-900">2. Channel SNR_C:</span> Defined
              over message bandwidth W as SNR_C = P_T / (N₀·W). Discrete Nyquist AWGN power across
              [0, fs/2 = 100 kHz] is σ_n² = N₀(fs/2) = (P_T / SNR_C)·(100 kHz / W).
            </div>
            <div>
              <span className="font-semibold text-slate-900">3. Pre-Det SNR (over B_T):</span>{' '}
              SNR_pre = P_T / (N₀·B_T) = SNR_C·(W / B_T) (i.e., −3.01 dB for AM/DSB-SC, 0 dB for
              SSB).
            </div>
            <div>
              <span className="font-semibold text-slate-900">4. Coherent DSB-SC &amp; SSB:</span>{' '}
              IF noise over B_T maps to [0, W] with N_o = N₀·W relative to recovered S_o = P_T,
              giving SNR_o = P_T / (N₀·W) = SNR_C.
            </div>
            <div>
              <span className="font-semibold text-slate-900">5. AM (μ ≤ 1):</span>{' '}
              P_T = ½(1 + μ²P_m,norm) carrier + sideband, while only sideband carries signal:
              SNR_o = [μ²P_m,norm / (1 + μ²P_m,norm)] · SNR_C.
            </div>
            <div>
              <span className="font-semibold text-slate-900">6. FM (above threshold):</span>{' '}
              Discriminator PSD G_n(f) = N₀f²/(k_f² P_T) integrated over [0, W] yields
              N_o = N₀W³/(3k_f² P_T). With β_W = Δf_pk/W and normalized P_m,norm = P_tx/V_p² (0.5
              for sine): SNR_o = 3·β_W²·P_m,norm·SNR_C.
            </div>
          </div>

          <p>
            Sample rate <span className="font-mono text-slate-900">fs = 200 kHz</span>, FFT{' '}
            <span className="font-mono text-slate-900">N = 8192</span> (Δf = 24.4 Hz), sharp
            3073-tap zero-phase FIR filters.
          </p>
          <p>
            Readout match dots indicate agreement within{' '}
            <span className="font-mono text-emerald-700 font-medium">±5%</span> (linear units) or{' '}
            <span className="font-mono text-emerald-700 font-medium">±0.5 dB</span> (dB values).
          </p>
        </div>
      </aside>
    </div>
  );
};
