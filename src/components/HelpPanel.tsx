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
      'Compare measured signal power, occupied bandwidth, efficiency, and pre-/post-detection SNR directly against textbook formulas.',
    formula: 'AM: s(t) = [1 + μ·m(t)]cos(ωc t)  |  FM: s(t) = cos(ωc t + 2πkf ∫m(τ)dτ)',
    checks: [
      'Set AM μ > 1 to observe envelope phase-reversal distortion.',
      'Compare DSB-SC efficiency (100%) vs AM efficiency μ²Pm / (1 + μ²Pm).',
      'Toggle AWGN off to isolate filter and detector fidelity.',
    ],
  },
  transforms: {
    title: 'Fourier & Hilbert Transforms',
    summary:
      'Inspect the DFT magnitude spectrum (dBV) and FFT-computed Hilbert transform z(t) = x(t) + j·H{x(t)} before and after modulation.',
    formula: 'z(t) = x(t) + j·x̂(t),  |z(t)| = env,  f_inst = (1/2π)·dφ/dt',
    checks: [
      'Verify that Hilbert shifts a cosine by -90° into sine.',
      'Check triangle vs pulse harmonic decay rates (1/n² vs 1/n).',
      'Observe constant envelope |z(t)| = 1 for FM vs varying envelope for AM.',
    ],
  },
  coherent: {
    title: 'Coherent AM / DSB-SC / SSB',
    summary:
      'Test product detection with local oscillator phase error (Δφ) and frequency offset (Δf).',
    formula: 'y_DSB(t) = m(t)·cos(Δφ + 2πΔf·t),  y_SSB(t) = m(t)cos(Δφ) ∓ m̂(t)sin(Δφ)',
    checks: [
      'At Δφ = 90°, DSB-SC experiences complete quadrature nulling.',
      'For SSB at Δφ = 90°, output becomes ±m̂(t) (phase distortion, not zero).',
      'Non-zero Δf causes slow amplitude beating at Δf Hz.',
    ],
  },
  fm_bessel: {
    title: 'FM & Bessel Spectrum Explorer',
    summary:
      'Explore narrowband vs wideband FM sideband amplitudes J_n(β) and Carson bandwidth rule.',
    formula: 's(t) = Σ J_n(β) cos((ωc + nωm)t),  B_C = 2(β + 1)fm',
    checks: [
      'Set β ≈ 2.405 or 5.520 to observe the carrier null J_0(β) = 0.',
      'Compare measured FFT peaks directly against computed |J_n(β)|.',
      'Verify 99% power bandwidth stays close to Carson’s rule.',
    ],
  },
  superhet: {
    title: 'Superheterodyne Tuner',
    summary:
      'Tune an AM broadcast RF band (530–1700 kHz) using high-side LO injection into a fixed 455 kHz IF filter.',
    formula: 'f_LO = f_station + f_IF,  f_image = f_LO + f_IF = f_station + 2·f_IF',
    checks: [
      'Tune LO to 1055 kHz (600 kHz station) and disable RF Preselector to see the 1510 kHz image station leak into IF.',
      'Observe how the fixed 455 kHz IF filter isolates one station regardless of RF frequency.',
    ],
  },
  awgn_snr: {
    title: 'AWGN Channel & SNR Explorer',
    summary:
      'Inspect noise PSD across the channel, IF pre-detection band-limiting gain, and post-detection output SNR.',
    formula: 'γ = Pr/(N0·W),  SNR_o,AM = η·γ,  SNR_o,FM = 3β²(Pm/Vp²)γ',
    checks: [
      'Compare SSB/DSB-SC vs AM at equal total power and SNR.',
      'Increase FM deviation kf to see quadratic FM SNR improvement above threshold.',
    ],
  },
  fm_threshold: {
    title: 'FM Threshold & Pre-/De-Emphasis',
    summary:
      'Observe Rice click impulses below FM threshold (~10 dB IF CNR) and SNR improvement from 75 µs pre-/de-emphasis.',
    formula: 'τ = 75 µs (f1 = 2.12 kHz),  H_pe(f) = 1 + jf/f1,  H_de(f) = 1/(1 + jf/f1)',
    checks: [
      'Lower Channel SNR below 5 dB to trigger FM phase-slip clicks in time domain.',
      'Toggle 75 µs Pre-/De-Emphasis ON to attenuate high-frequency f² discriminator noise.',
    ],
  },
  link_budget: {
    title: 'Link Budget & Noise Figure',
    summary:
      'Compute Free-Space Path Loss, received power, thermal noise floor kTB, receiver noise figure degradation, and link SNR.',
    formula: 'FSPL = 20log10(4πd/λ),  N_dBm = -174 + 10log10(B) + NF',
    checks: [
      'Doubling distance d increases FSPL by +6 dB.',
      'Doubling bandwidth B or raising NF by 3 dB reduces SNR by 3 dB.',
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
    title: 'Audio & Video Channel Lab',
    summary:
      'Upload audio or video (up to 30 s), process the audio track through the active modulation and AWGN channel, and audition original vs recovered sound.',
    formula: 'Audio (44.1/48 kHz) → Resample (200 kHz) → 5 kHz LPF → Mod/Ch/Demod → Playback',
    checks: [
      'Upload a clip or generate the 3 s harmonic test clip.',
      'Compare AM vs FM audio clarity at low Channel SNR (e.g. 5 dB).',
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
          <span className="font-mono text-slate-800 font-medium">fs = 200 kHz</span> · Audio resampled &amp;
          band-limited to <span className="font-mono text-slate-800 font-medium">5 kHz</span>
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
      <aside className="relative z-10 w-full max-w-sm bg-white border-l border-slate-200 p-5 flex flex-col gap-5 overflow-y-auto shadow-xl">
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

        <div className="border-t border-slate-200 pt-4 flex flex-col gap-2 text-[11px] text-slate-600 leading-relaxed">
          <div className="flex items-center gap-1.5 font-semibold text-slate-800">
            <Info className="w-3.5 h-3.5 text-sky-600 shrink-0" />
            <span>Engine &amp; Readout Calibration</span>
          </div>
          <p>
            Sample rate <span className="font-mono text-slate-900">fs = 200 kHz</span> (Nyquist 100 kHz),
            default carrier <span className="font-mono text-slate-900">fc = 50 kHz</span>, FFT{' '}
            <span className="font-mono text-slate-900">N = 8192</span> (Δf = 24.4 Hz).
          </p>
          <p>
            Uploaded audio and video tracks are resampled from 44.1/48 kHz to{' '}
            <span className="font-mono text-slate-900">200 kHz</span> and band-limited to{' '}
            <span className="font-mono text-slate-900">5 kHz</span> before modulation to prevent RF
            aliasing.
          </p>
          <p>
            Readout match dots indicate agreement within{' '}
            <span className="font-mono text-emerald-700 font-medium">±5%</span> (linear units) or{' '}
            <span className="font-mono text-emerald-700 font-medium">±0.5 dB</span> (logarithmic dB units).
          </p>
        </div>
      </aside>
    </div>
  );
};
