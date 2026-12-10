import React, { useEffect, useRef } from 'react';
import { ArrowRight } from 'lucide-react';
import { AauLogo } from './AauLogo';

/**
 * Editable landing page content constants.
 * Update logoSrc (e.g. "/aau-logo.png") when placing an official logo image in public/.
 */
export const LANDING_CONTENT = {
  university: 'Addis Ababa University',
  college: 'College of Technology and Built Environment',
  school: 'School of Electrical and Computer Engineering',
  course: 'Introduction to Communication Systems',
  projectTitle: 'Introduction to Communication Systems Simulator',
  heroTitle: 'Introduction to Communication Systems Simulator',
  heroSubtitle:
    'Interactive verification bench for analog modulation, spectral analysis, noise theory, and receiver chains.',
  logoSrc: '/assets/aistudio/aau_crest.png' as string,
  highlights: [
    'AM · DSB-SC · SSB · FM',
    'Live measured vs theory',
    'Audio and video through the channel',
    'Superheterodyne and link budget',
  ],
  ctaLabel: 'Launch Simulator',
} as const;

interface LandingPageProps {
  onLaunch: () => void;
}

export const LandingPage: React.FC<LandingPageProps> = ({ onLaunch }) => {
  const sectionRef = useRef<HTMLElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const section = sectionRef.current;
    if (!canvas || !section) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    let rafId = 0;

    const getSize = () => ({
      w: section.clientWidth || window.innerWidth,
      h: section.clientHeight || window.innerHeight,
    });

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const { w, h } = getSize();
      canvas.width = w * dpr;
      canvas.height = h * dpr;
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    resize();
    window.addEventListener('resize', resize);
    const ro =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => resize())
        : null;
    ro?.observe(section);

    const drawBackground = (elapsedMs: number) => {
      const { w, h } = getSize();

      // Crisp bright laboratory canvas
      ctx.fillStyle = '#F4F7FB';
      ctx.fillRect(0, 0, w, h);

      // Soft luminous sky-cyan ambient highlight
      const grad = ctx.createRadialGradient(
        w * 0.5,
        h * 0.45,
        40,
        w * 0.5,
        h * 0.5,
        Math.max(w, h) * 0.7
      );
      grad.addColorStop(0, 'rgba(2, 132, 199, 0.06)');
      grad.addColorStop(1, 'rgba(244, 247, 251, 0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);

      // Faint cool-slate graticule grid
      const cols = 12;
      const rows = 8;
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.05)';
      ctx.lineWidth = 1;

      for (let c = 1; c < cols; c++) {
        const x = (c / cols) * w;
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, h);
        ctx.stroke();
      }
      for (let r = 1; r < rows; r++) {
        const y = (r / rows) * h;
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
        ctx.stroke();
      }

      const midX = w * 0.5;
      const midY = h * 0.5;
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.08)';
      ctx.beginPath();
      ctx.moveTo(0, midY);
      ctx.lineTo(w, midY);
      ctx.moveTo(midX, 0);
      ctx.lineTo(midX, h);
      ctx.stroke();

      // Morph cycle: slowly breathes AM envelope -> morphs smoothly into FM -> loops
      const tSec = prefersReducedMotion ? 2.2 : elapsedMs * 0.001;
      const morph = 0.5 - 0.5 * Math.cos(tSec * 0.35);
      const amBreath = 0.55 + 0.35 * Math.sin(tSec * 0.9);
      const amDepth = amBreath * (1 - morph);
      const fmBeta = 5.2 * morph;
      const carrierCycles = Math.max(22, Math.round(w / 46));
      const ampPx = Math.min(h * 0.16, 120);
      const numSamples = Math.max(360, Math.floor(w / 2));

      // Secondary amber envelope trace
      const envAlpha = 0.24 * (1 - morph * 0.75);
      if (envAlpha > 0.02) {
        ctx.strokeStyle = `rgba(217, 119, 6, ${envAlpha.toFixed(3)})`;
        ctx.lineWidth = 1.3;
        ctx.setLineDash([6, 6]);

        for (const sign of [1, -1]) {
          ctx.beginPath();
          for (let i = 0; i <= numSamples; i++) {
            const u = i / numSamples;
            const x = u * w;
            const modWave = Math.sin(2 * Math.PI * 2.2 * u - tSec * 0.7);
            const env = 1 + amDepth * modWave;
            const y = midY - sign * env * ampPx * 0.68;
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.stroke();
        }
        ctx.setLineDash([]);
      }

      // Main vivid sky-cyan carrier trace
      ctx.strokeStyle = 'rgba(2, 132, 199, 0.25)';
      ctx.lineWidth = 1.7;
      ctx.shadowColor = 'rgba(2, 132, 199, 0.22)';
      ctx.shadowBlur = 6;
      ctx.beginPath();

      for (let i = 0; i <= numSamples; i++) {
        const u = i / numSamples;
        const x = u * w;
        const modArg = 2 * Math.PI * 2.2 * u - tSec * 0.7;
        const env = 1 + amDepth * Math.sin(modArg);
        const carrierPhase =
          2 * Math.PI * carrierCycles * u - tSec * 2.2 + fmBeta * Math.sin(modArg);
        const y = midY - env * Math.sin(carrierPhase) * ampPx * 0.68;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.shadowBlur = 0;
    };

    if (prefersReducedMotion) {
      drawBackground(0);
    } else {
      const start = performance.now();
      const loop = (now: number) => {
        drawBackground(now - start);
        rafId = window.requestAnimationFrame(loop);
      };
      rafId = window.requestAnimationFrame(loop);
    }

    return () => {
      window.removeEventListener('resize', resize);
      ro?.disconnect();
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, []);

  const institutionLine = `${LANDING_CONTENT.university.toUpperCase()} · ${LANDING_CONTENT.college.toUpperCase()} · ${LANDING_CONTENT.school.toUpperCase()}`;

  return (
    <main
      id="home-section"
      ref={sectionRef}
      className="relative min-h-screen overflow-hidden bg-[#F4F7FB] text-slate-900 flex flex-col justify-between"
    >
      {/* Live AM -> FM Animated Oscilloscope Canvas Background */}
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-0"
      />

      {/* Foreground Content */}
      <div className="relative z-10 w-full max-w-[1160px] mx-auto flex-1 flex flex-col justify-between px-5 sm:px-8 py-6 lg:py-8 gap-6">
        {/* 1. Top Institutional Header + Addis Ababa University Crest */}
        <header className="flex items-center justify-between gap-4 border-b border-slate-300/80 pb-4 animate-fade-slide-up">
          <div className="flex items-center gap-4 min-w-0">
            <AauLogo
              size={58}
              logoSrc={LANDING_CONTENT.logoSrc}
              alt={`${LANDING_CONTENT.university} Logo`}
              className="drop-shadow-[0_3px_10px_rgba(15,23,42,0.12)]"
            />
            <div className="min-w-0">
              <p className="text-[10px] sm:text-[11px] font-mono tracking-[0.14em] text-slate-600 leading-relaxed">
                {institutionLine}
              </p>
              <p className="text-sm font-semibold text-sky-800 mt-0.5">
                {LANDING_CONTENT.university}
              </p>
            </div>
          </div>

          <span className="hidden sm:inline-block text-[11px] font-mono text-slate-500 border border-slate-300/80 bg-white/85 rounded-md px-2.5 py-1 whitespace-nowrap">
            {LANDING_CONTENT.course}
          </span>
        </header>

        {/* 2. Hero Title + Subtitle + 4 Slim Highlight Chips */}
        <section className="flex flex-col items-center text-center gap-5 my-auto py-4">
          <div className="animate-fade-slide-up flex flex-col items-center gap-3">
            <h1 className="text-3xl sm:text-5xl lg:text-[50px] font-bold tracking-tight text-slate-950 leading-[1.12] max-w-3xl">
              {LANDING_CONTENT.heroTitle}
            </h1>

            <p className="text-sm sm:text-base lg:text-lg text-slate-600 font-normal max-w-2xl">
              {LANDING_CONTENT.heroSubtitle}
            </p>
          </div>

          {/* Row of 4 Slim Highlight Chips */}
          <div
            className="animate-fade-slide-up flex flex-wrap items-center justify-center gap-2.5 pt-1"
            style={{ animationDelay: '90ms' }}
          >
            {LANDING_CONTENT.highlights.map((item) => (
              <span
                key={item}
                className="px-3.5 py-1.5 rounded-md border border-slate-300/90 bg-white/90 text-xs font-mono text-slate-700 whitespace-nowrap shadow-2xs"
              >
                {item}
              </span>
            ))}
          </div>

          <div
            className="animate-fade-slide-up pt-3"
            style={{ animationDelay: '160ms' }}
          >
            <button
              type="button"
              onClick={onLaunch}
              className="animate-cyan-pulse inline-flex items-center gap-2.5 px-8 py-3.5 rounded-lg border border-sky-600 bg-[#0284C7] text-sm sm:text-base font-semibold text-white hover:bg-[#0369A1] transition-all duration-200 cursor-pointer whitespace-nowrap shadow-sm"
            >
              <span>{LANDING_CONTENT.ctaLabel}</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </section>

        {/* 3. Clean Course Footer */}
        <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-300/70 pt-3.5 pb-1 text-xs text-slate-600">
          <span className="font-medium text-slate-800">{LANDING_CONTENT.course}</span>
          <span className="font-mono text-[11px] text-slate-500">
            Measured Signal Simulation · Theory Verification Bench
          </span>
        </footer>
      </div>
    </main>
  );
};
