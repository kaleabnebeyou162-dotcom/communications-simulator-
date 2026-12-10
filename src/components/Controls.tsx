import React, { useEffect, useRef, useState } from 'react';

interface SliderProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  unit: string;
  onChange: (val: number) => void;
  disabled?: boolean;
  formatValue?: (val: number) => string;
}

export const ParameterSlider: React.FC<SliderProps> = ({
  label,
  value,
  min,
  max,
  step,
  unit,
  onChange,
  disabled = false,
  formatValue,
}) => {
  const display = formatValue ? formatValue(value) : Number(value.toFixed(2)).toString();
  return (
    <label className="flex flex-col gap-1.5 text-xs min-w-0">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-slate-600 font-medium truncate">{label}</span>
        <span className="font-mono font-semibold text-sky-700 whitespace-nowrap shrink-0">
          {display} <span className="text-slate-500 font-normal text-[11px]">{unit}</span>
        </span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(parseFloat(e.target.value))}
        className="w-full disabled:opacity-40"
      />
    </label>
  );
};

interface SegmentedOption<T extends string> {
  value: T;
  label: string;
}

export function SegmentedControl<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: SegmentedOption<T>[];
  onChange: (val: T) => void;
}) {
  return (
    <div className="flex flex-col gap-1.5 min-w-0">
      <span className="text-xs font-medium text-slate-600 truncate">{label}</span>
      <div className="flex flex-wrap gap-1 border-b border-slate-200 pb-1">
        {options.map((opt) => {
          const active = opt.value === value;
          return (
            <button
              key={opt.value}
              type="button"
              onClick={() => onChange(opt.value)}
              className={`px-2 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer border-b-2 -mb-[5px] ${
                active
                  ? 'border-[#0284C7] text-[#0284C7] font-semibold'
                  : 'border-transparent text-slate-500 hover:text-slate-900'
              }`}
            >
              {opt.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export const ToggleSwitch: React.FC<{
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  description?: string;
}> = ({ label, checked, onChange, description }) => (
  <button
    type="button"
    onClick={() => onChange(!checked)}
    className="w-full flex items-center justify-between gap-3 py-1.5 border-b border-slate-200 hover:border-slate-400 transition-colors text-left cursor-pointer"
  >
    <div className="min-w-0">
      <div className="text-xs font-medium text-slate-800 truncate">{label}</div>
      {description && <div className="text-[11px] text-slate-500 truncate">{description}</div>}
    </div>
    <span
      className={`text-[11px] font-mono font-semibold tracking-wide shrink-0 ${
        checked ? 'text-sky-700' : 'text-slate-400'
      }`}
    >
      {checked ? '● ON' : '○ OFF'}
    </span>
  </button>
);

function evaluateTheoryMatch(
  measured: string,
  theory: string | undefined,
  unit?: string
): 'match' | 'drift' | null {
  if (!theory) return null;
  const measNum = parseFloat(measured);
  const theoMatch = theory.match(/-?\d+(\.\d+)?/);
  if (!Number.isFinite(measNum) || !theoMatch) return null;
  const theoNum = parseFloat(theoMatch[0]);
  if (!Number.isFinite(theoNum)) return null;

  const isLogUnit =
    (unit && unit.toLowerCase().includes('db')) || theory.toLowerCase().includes('db');
  if (isLogUnit) {
    return Math.abs(measNum - theoNum) <= 0.5 ? 'match' : 'drift';
  }
  if (Math.abs(theoNum) < 0.02) {
    return Math.abs(measNum - theoNum) <= 0.05 ? 'match' : 'drift';
  }
  return Math.abs(measNum - theoNum) / Math.abs(theoNum) <= 0.05 ? 'match' : 'drift';
}

function useAnimatedDisplay(raw: string): string {
  const numeric = Number(raw);
  const isPureNumber = raw.trim() !== '' && Number.isFinite(numeric) && !raw.includes('/');
  const [shown, setShown] = useState<number>(isPureNumber ? numeric : 0);
  const currentRef = useRef<number>(isPureNumber ? numeric : 0);

  useEffect(() => {
    if (!isPureNumber) return;
    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReducedMotion) {
      currentRef.current = numeric;
      setShown(numeric);
      return;
    }

    const start = currentRef.current;
    const target = numeric;
    if (Math.abs(target - start) < 1e-9) return;
    const startTime = performance.now();
    const duration = 180;
    let raf = 0;

    const tick = (now: number) => {
      const p = Math.min(1, (now - startTime) / duration);
      const eased = 1 - Math.pow(1 - p, 3);
      const val = start + (target - start) * eased;
      currentRef.current = val;
      setShown(val);
      if (p < 1) raf = window.requestAnimationFrame(tick);
    };
    raf = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(raf);
  }, [numeric, isPureNumber]);

  if (!isPureNumber) return raw;
  const dotIdx = raw.indexOf('.');
  const decimals = dotIdx >= 0 ? raw.length - dotIdx - 1 : 0;
  return shown.toFixed(Math.min(4, Math.max(0, decimals)));
}

export const ReadoutCard: React.FC<{
  label: string;
  measured: string;
  unit?: string;
  theory?: string;
  note?: string;
  bandwidth?: string;
}> = ({ label, measured, unit, theory, note, bandwidth }) => {
  const animatedVal = useAnimatedDisplay(measured);
  const matchStatus = evaluateTheoryMatch(measured, theory, unit);

  return (
    <div className="bg-white px-3.5 py-2.5 flex flex-col justify-between gap-0.5 min-w-0">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-medium text-slate-500 truncate">{label}</span>
        <div className="flex items-center gap-1.5 shrink-0">
          {bandwidth && (
            <span className="text-[10px] font-mono text-slate-400 whitespace-nowrap">
              {bandwidth}
            </span>
          )}
          {matchStatus && (
            <span
              title={
                matchStatus === 'match'
                  ? 'Measured matches theory within tolerance (±5% linear / ±0.5 dB)'
                  : 'Measured deviates from theory (>5% linear / >0.5 dB)'
              }
              className={`w-2 h-2 rounded-full shrink-0 ${
                matchStatus === 'match' ? 'bg-emerald-500' : 'bg-amber-500'
              }`}
            />
          )}
        </div>
      </div>

      <div className="flex items-baseline gap-1 min-w-0">
        <span className="text-base font-mono font-semibold text-sky-700 tracking-tight truncate">
          {animatedVal}
        </span>
        {unit && <span className="text-[11px] font-mono text-slate-500 shrink-0">{unit}</span>}
      </div>

      {theory !== undefined ? (
        <div className="text-[11px] font-mono text-amber-600 truncate" title={`Theory: ${theory}`}>
          Theory: {theory}
        </div>
      ) : note ? (
        <div className="text-[11px] text-slate-500 truncate" title={note}>
          {note}
        </div>
      ) : null}
    </div>
  );
};
