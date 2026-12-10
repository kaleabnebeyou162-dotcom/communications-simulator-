import React, { useEffect, useRef, useState } from 'react';

export interface PlotSeries {
  label: string;
  x: Float64Array | number[];
  y: Float64Array | number[];
  color: string;
  dashed?: boolean;
  lineWidth?: number;
}

export interface PlotMarker {
  x: number;
  label: string;
  color: string;
}

export interface PlotRegion {
  xStart: number;
  xEnd: number;
  label: string;
  color: string;
}

export interface BarSeries {
  label: string;
  categories: string[];
  values: number[];
  color: string;
}

export interface PhasorData {
  re: Float64Array | number[];
  im: Float64Array | number[];
  color?: string;
  label?: string;
  maxRadius?: number;
}

export interface WaterfallData {
  rows: Float64Array[];
  freqsKhz: Float64Array;
  timesMs: number[];
  minDb?: number;
  maxDb?: number;
}

interface PlotProps {
  title: string;
  xLabel: string;
  yLabel: string;
  mode?: 'line' | 'bar' | 'phasor' | 'waterfall';
  series?: PlotSeries[];
  bars?: BarSeries[];
  phasor?: PhasorData;
  waterfall?: WaterfallData;
  markers?: PlotMarker[];
  regions?: PlotRegion[];
  xRange?: [number, number];
  yRange?: [number, number];
  height?: number;
  hero?: boolean;
  showLegend?: boolean;
  subtitle?: string;
}

function niceTicks(min: number, max: number, count = 5): number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [0];
  if (Math.abs(max - min) < 1e-12) {
    return [min - 1, min, min + 1];
  }
  const range = max - min;
  const roughStep = range / Math.max(count - 1, 1);
  const pow10 = Math.pow(10, Math.floor(Math.log10(roughStep)));
  const norm = roughStep / pow10;
  let niceStep = pow10;
  if (norm >= 5) niceStep = 5 * pow10;
  else if (norm >= 2) niceStep = 2 * pow10;

  const start = Math.ceil(min / niceStep) * niceStep;
  const ticks: number[] = [];
  for (let v = start; v <= max + niceStep * 0.001; v += niceStep) {
    ticks.push(Number(v.toPrecision(6)));
  }
  return ticks.length >= 2 ? ticks : [min, 0.5 * (min + max), max];
}

function formatTick(v: number): string {
  if (Math.abs(v) < 1e-9) return '0';
  if (Math.abs(v) >= 1000 || Math.abs(v) < 0.01) {
    return Math.abs(v) >= 10000 ? v.toExponential(1) : Number(v.toPrecision(3)).toString();
  }
  return Number(v.toFixed(2)).toString();
}

/**
 * Bright-theme calibrated spectrogram ramp: soft ice-slate -> sky cyan -> vivid azure -> amber peak.
 */
function scopeHeatmapColor(t: number): [number, number, number] {
  const c = Math.max(0, Math.min(1, t));
  if (c < 0.45) {
    const u = c / 0.45;
    return [
      Math.round(244 - u * 188),
      Math.round(248 - u * 60),
      Math.round(252 - u * 4),
    ];
  }
  if (c < 0.8) {
    const u = (c - 0.45) / 0.35;
    return [
      Math.round(56 - u * 54 + u * 215),
      Math.round(188 - u * 56),
      Math.round(248 - u * 220),
    ];
  }
  const u = (c - 0.8) / 0.2;
  return [
    Math.round(217 - u * 40),
    Math.round(132 - u * 65),
    Math.round(28 - u * 18),
  ];
}

/**
 * Maps trace colors to crisp daylight-readable cyan-azure & amber tones.
 */
function normalizeScopeColor(color: string): string {
  const c = color.toLowerCase();
  if (c === '#f59e0b' || c === '#fbbf24' || c === '#d97706') {
    return '#D97706';
  }
  if (c === '#10b981' || c === '#059669') {
    return '#059669';
  }
  if (c === '#6366f1' || c === '#4f46e5') {
    return '#4F46E5';
  }
  if (c === '#f43f5e' || c === '#dc2626' || c === '#e11d48') {
    return '#DC2626';
  }
  if (c === '#64748b' || c === '#94a3b8') {
    return '#64748B';
  }
  if (c === '#00e5ff' || c === '#0284c7' || c === '#0ea5e9') {
    return '#0284C7';
  }
  return color || '#0284C7';
}

export const Plot: React.FC<PlotProps> = ({
  title,
  xLabel,
  yLabel,
  mode = 'line',
  series = [],
  bars = [],
  phasor,
  waterfall,
  markers = [],
  regions = [],
  xRange,
  yRange,
  height,
  hero = false,
  showLegend = true,
  subtitle,
}) => {
  const resolvedHeight = height ?? (hero ? 320 : 215);
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [width, setWidth] = useState<number>(560);
  const [probe, setProbe] = useState<{ px: number; py: number; xVal: string; yVal: string } | null>(
    null
  );

  const boundsRef = useRef({
    padL: 54,
    padR: 16,
    padT: 12,
    padB: 34,
    plotW: 400,
    plotH: 180,
    xMin: 0,
    xMax: 1,
    yMin: -1,
    yMax: 1,
  });

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.floor(entry.contentRect.width);
        if (w > 100) setWidth(w);
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = width * dpr;
    canvas.height = resolvedHeight * dpr;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const padL = mode === 'phasor' ? 48 : 54;
    const padR = mode === 'waterfall' ? 54 : 14;
    const padT = 10;
    const padB = 34;
    const plotW = Math.max(40, width - padL - padR);
    const plotH = Math.max(40, resolvedHeight - padT - padB);

    let xMin = xRange ? xRange[0] : Infinity;
    let xMax = xRange ? xRange[1] : -Infinity;
    let yMin = yRange ? yRange[0] : Infinity;
    let yMax = yRange ? yRange[1] : -Infinity;

    if (mode === 'line') {
      if (!xRange) {
        for (const s of series) {
          if (s.x.length > 0) {
            if (s.x[0] < xMin) xMin = s.x[0];
            if (s.x[s.x.length - 1] > xMax) xMax = s.x[s.x.length - 1];
          }
        }
      }
      if (!yRange) {
        for (const s of series) {
          for (let i = 0; i < s.y.length; i++) {
            const v = s.y[i];
            if (Number.isFinite(v)) {
              if (v < yMin) yMin = v;
              if (v > yMax) yMax = v;
            }
          }
        }
        if (!Number.isFinite(yMin) || !Number.isFinite(yMax)) {
          yMin = -1;
          yMax = 1;
        } else if (Math.abs(yMax - yMin) < 1e-6) {
          yMin -= 0.5;
          yMax += 0.5;
        } else {
          const pad = (yMax - yMin) * 0.1;
          yMin -= pad;
          yMax += pad;
        }
      }
      if (!Number.isFinite(xMin) || !Number.isFinite(xMax) || xMax <= xMin) {
        xMin = 0;
        xMax = 1;
      }
    } else if (mode === 'phasor' && phasor) {
      let rMax = phasor.maxRadius ?? 0;
      if (!rMax) {
        for (let i = 0; i < phasor.re.length; i++) {
          const r = Math.hypot(phasor.re[i], phasor.im[i]);
          if (r > rMax) rMax = r;
        }
      }
      rMax = Math.max(rMax * 1.15, 0.2);
      xMin = -rMax;
      xMax = rMax;
      yMin = -rMax;
      yMax = rMax;
    } else if (mode === 'bar') {
      xMin = 0;
      xMax = Math.max(1, bars[0]?.categories.length ?? 1);
      if (!yRange) {
        yMin = 0;
        yMax = 1;
        for (const b of bars) {
          for (const v of b.values) {
            if (v > yMax) yMax = v;
            if (v < yMin) yMin = v;
          }
        }
        yMax *= 1.1;
      }
    } else if (mode === 'waterfall' && waterfall) {
      xMin = waterfall.freqsKhz[0] ?? 0;
      xMax = waterfall.freqsKhz[waterfall.freqsKhz.length - 1] ?? 100;
      yMin = waterfall.timesMs[0] ?? 0;
      yMax = waterfall.timesMs[waterfall.timesMs.length - 1] ?? 40;
    }

    boundsRef.current = { padL, padR, padT, padB, plotW, plotH, xMin, xMax, yMin, yMax };

    const mapX = (xv: number) => padL + ((xv - xMin) / (xMax - xMin || 1)) * plotW;
    const mapY = (yv: number) => padT + plotH - ((yv - yMin) / (yMax - yMin || 1)) * plotH;

    const drawGraticule = () => {
      // Faint crisp graticule grid on bright white scope screen
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.065)';
      ctx.lineWidth = 1;
      const cols = 10;
      const rows = 8;
      for (let c = 1; c < cols; c++) {
        const px = padL + (c / cols) * plotW;
        ctx.beginPath();
        ctx.moveTo(px, padT);
        ctx.lineTo(px, padT + plotH);
        ctx.stroke();
      }
      for (let r = 1; r < rows; r++) {
        const py = padT + (r / rows) * plotH;
        ctx.beginPath();
        ctx.moveTo(padL, py);
        ctx.lineTo(padL + plotW, py);
        ctx.stroke();
      }

      const midX = padL + plotW * 0.5;
      const midY = padT + plotH * 0.5;
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.13)';
      ctx.beginPath();
      ctx.moveTo(midX, padT);
      ctx.lineTo(midX, padT + plotH);
      ctx.moveTo(padL, midY);
      ctx.lineTo(padL + plotW, midY);
      ctx.stroke();

      for (let i = 1; i < 40; i++) {
        const tx = padL + (i / 40) * plotW;
        ctx.beginPath();
        ctx.moveTo(tx, midY - 2.5);
        ctx.lineTo(tx, midY + 2.5);
        ctx.stroke();
      }
      for (let i = 1; i < 32; i++) {
        const ty = padT + (i / 32) * plotH;
        ctx.beginPath();
        ctx.moveTo(midX - 2.5, ty);
        ctx.lineTo(midX + 2.5, ty);
        ctx.stroke();
      }

      ctx.font = '10px "JetBrains Mono", monospace';
      ctx.fillStyle = '#475569';
      const yTicks = niceTicks(yMin, yMax, 5);
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      for (const yt of yTicks) {
        const py = mapY(yt);
        if (py < padT - 1 || py > padT + plotH + 1) continue;
        ctx.fillText(formatTick(yt), padL - 6, py);
      }

      if (mode !== 'bar') {
        const xTicks = niceTicks(xMin, xMax, 6);
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        for (const xt of xTicks) {
          const px = mapX(xt);
          if (px < padL - 1 || px > padL + plotW + 1) continue;
          ctx.fillText(formatTick(xt), px, padT + plotH + 5);
        }
      }
    };

    const drawAxesAndLabels = () => {
      if (mode === 'bar' && bars.length > 0) {
        const cats = bars[0].categories;
        const groupW = plotW / Math.max(1, cats.length);
        ctx.font = '10px "JetBrains Mono", monospace';
        ctx.fillStyle = '#475569';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        const labelStep = cats.length > 14 ? Math.ceil(cats.length / 10) : 1;
        for (let c = 0; c < cats.length; c += labelStep) {
          const gx = padL + (c + 0.5) * groupW;
          ctx.fillText(cats[c], gx, padT + plotH + 5);
        }
      }

      ctx.strokeStyle = '#CBD5E1';
      ctx.lineWidth = 1;
      ctx.strokeRect(padL, padT, plotW, plotH);

      ctx.font = '10px "DM Sans", sans-serif';
      ctx.fillStyle = '#475569';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.fillText(xLabel, padL + plotW / 2, resolvedHeight - 2);

      ctx.save();
      ctx.translate(12, padT + plotH / 2);
      ctx.rotate(-Math.PI / 2);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText(yLabel, 0, 0);
      ctx.restore();
    };

    const renderFrame = (timeMsNow: number) => {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, resolvedHeight);

      // Crisp bright white instrument display
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, width, resolvedHeight);
      ctx.fillStyle = '#FAFBFD';
      ctx.fillRect(padL, padT, plotW, plotH);

      if (mode === 'waterfall' && waterfall && waterfall.rows.length > 0) {
        const minDb = waterfall.minDb ?? -80;
        const maxDb = waterfall.maxDb ?? 0;
        const numRows = waterfall.rows.length;
        const numCols = waterfall.rows[0].length;
        const rowH = plotH / numRows;
        const scrollRows = prefersReducedMotion ? 0 : (timeMsNow * 0.003) % numRows;

        ctx.save();
        ctx.beginPath();
        ctx.rect(padL, padT, plotW, plotH);
        ctx.clip();

        for (let r = 0; r < numRows + 1; r++) {
          const srcIdx = (Math.floor(r - scrollRows) % numRows + numRows) % numRows;
          const row = waterfall.rows[srcIdx];
          const fracShift = scrollRows - Math.floor(scrollRows);
          const py = padT + (r - fracShift) * rowH;

          for (let pxOffset = 0; pxOffset < plotW; pxOffset += 2) {
            const binIdx = Math.min(numCols - 1, Math.floor((pxOffset / plotW) * numCols));
            const norm = (row[binIdx] - minDb) / (maxDb - minDb || 1);
            const [cr, cg, cb] = scopeHeatmapColor(norm);
            ctx.fillStyle = `rgb(${cr},${cg},${cb})`;
            ctx.fillRect(padL + pxOffset, py, 2.5, Math.ceil(rowH) + 1);
          }
        }
        ctx.restore();

        const cbX = padL + plotW + 10;
        const cbW = 8;
        for (let y = 0; y < plotH; y++) {
          const t = 1 - y / plotH;
          const [cr, cg, cb] = scopeHeatmapColor(t);
          ctx.fillStyle = `rgb(${cr},${cg},${cb})`;
          ctx.fillRect(cbX, padT + y, cbW, 1.5);
        }
        ctx.strokeStyle = '#CBD5E1';
        ctx.strokeRect(cbX, padT, cbW, plotH);
        ctx.font = '9px "JetBrains Mono", monospace';
        ctx.fillStyle = '#475569';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.fillText(`${maxDb}`, cbX + cbW + 4, padT);
        ctx.textBaseline = 'bottom';
        ctx.fillText(`${minDb}`, cbX + cbW + 4, padT + plotH);

        drawGraticule();
        drawAxesAndLabels();
        return;
      }

      drawGraticule();

      ctx.save();
      ctx.beginPath();
      ctx.rect(padL, padT, plotW, plotH);
      ctx.clip();

      if (mode === 'line') {
        for (const reg of regions) {
          const rx1 = mapX(Math.max(xMin, Math.min(xMax, reg.xStart)));
          const rx2 = mapX(Math.max(xMin, Math.min(xMax, reg.xEnd)));
          if (rx2 > rx1) {
            ctx.fillStyle = reg.color;
            ctx.fillRect(rx1, padT, rx2 - rx1, plotH);
            ctx.font = '10px "JetBrains Mono", monospace';
            ctx.fillStyle = '#B45309';
            ctx.textAlign = 'left';
            ctx.textBaseline = 'top';
            ctx.fillText(reg.label, rx1 + 6, padT + 6);
          }
        }
        for (const s of series) {
          if (s.x.length === 0) continue;
          const strokeColor = normalizeScopeColor(s.color);
          ctx.strokeStyle = strokeColor;
          ctx.lineWidth = s.lineWidth ?? (hero ? 1.9 : 1.6);
          ctx.setLineDash(s.dashed ? [5, 4] : []);
          ctx.shadowColor = s.dashed ? 'transparent' : strokeColor;
          ctx.shadowBlur = s.dashed ? 0 : 2.5;
          ctx.beginPath();

          let startIdx = 0;
          let endIdx = s.x.length - 1;
          for (let i = 0; i < s.x.length; i++) {
            if (s.x[i] >= xMin) {
              startIdx = Math.max(0, i - 1);
              break;
            }
          }
          for (let i = s.x.length - 1; i >= startIdx; i--) {
            if (s.x[i] <= xMax) {
              endIdx = Math.min(s.x.length - 1, i + 1);
              break;
            }
          }

          const count = endIdx - startIdx + 1;
          if (count > plotW * 2) {
            const buckets = Math.max(1, Math.floor(plotW));
            const step = count / buckets;
            let started = false;
            for (let b = 0; b < buckets; b++) {
              const bStart = startIdx + Math.floor(b * step);
              const bEnd = Math.min(endIdx, startIdx + Math.floor((b + 1) * step));
              let minV = Infinity;
              let maxV = -Infinity;
              for (let k = bStart; k <= bEnd; k++) {
                const yv = s.y[k];
                if (yv < minV) minV = yv;
                if (yv > maxV) maxV = yv;
              }
              const px = mapX(s.x[bStart]);
              const pyMin = mapY(minV);
              const pyMax = mapY(maxV);
              if (!started) {
                ctx.moveTo(px, pyMax);
                started = true;
              } else {
                ctx.lineTo(px, pyMax);
              }
              ctx.lineTo(px, pyMin);
            }
          } else {
            let penDown = false;
            for (let i = startIdx; i <= endIdx; i++) {
              const xv = s.x[i];
              const yv = s.y[i];
              if (!Number.isFinite(xv) || !Number.isFinite(yv)) {
                penDown = false;
                continue;
              }
              const px = mapX(xv);
              const py = mapY(yv);
              if (!penDown) {
                ctx.moveTo(px, py);
                penDown = true;
              } else {
                ctx.lineTo(px, py);
              }
            }
          }
          ctx.stroke();
        }
        ctx.shadowBlur = 0;
        ctx.setLineDash([]);

        for (const m of markers) {
          if (m.x < xMin || m.x > xMax) continue;
          const px = mapX(m.x);
          const mCol = normalizeScopeColor(m.color);
          ctx.strokeStyle = mCol;
          ctx.lineWidth = 1.2;
          ctx.setLineDash([4, 3]);
          ctx.beginPath();
          ctx.moveTo(px, padT);
          ctx.lineTo(px, padT + plotH);
          ctx.stroke();
          ctx.setLineDash([]);

          ctx.font = '10px "JetBrains Mono", monospace';
          ctx.fillStyle = mCol;
          ctx.textAlign = px > padL + plotW - 70 ? 'right' : 'left';
          ctx.textBaseline = 'top';
          ctx.fillText(m.label, px + (px > padL + plotW - 70 ? -4 : 4), padT + 4);
        }
      } else if (mode === 'bar' && bars.length > 0) {
        const cats = bars[0].categories;
        const numCats = cats.length;
        const numSeries = bars.length;
        const groupW = plotW / Math.max(1, numCats);
        const barW = Math.min(26, Math.max(4, (groupW * 0.7) / numSeries));
        const y0 = mapY(0);

        for (let c = 0; c < numCats; c++) {
          const groupCenter = padL + (c + 0.5) * groupW;
          for (let sIdx = 0; sIdx < numSeries; sIdx++) {
            const val = bars[sIdx].values[c] ?? 0;
            const xStart = groupCenter - (numSeries * barW) / 2 + sIdx * barW;
            const py = mapY(val);
            const col = normalizeScopeColor(bars[sIdx].color);
            ctx.fillStyle = col;
            ctx.fillRect(xStart, Math.min(py, y0), Math.max(2, barW - 1), Math.abs(y0 - py));
          }
        }
      } else if (mode === 'phasor' && phasor) {
        const cx = mapX(0);
        const cy = mapY(0);
        const scaleR = Math.min(plotW, plotH) / 2;
        const maxR = xMax;

        ctx.strokeStyle = 'rgba(15, 23, 42, 0.12)';
        ctx.lineWidth = 1;
        for (const frac of [0.33, 0.66, 1.0]) {
          const rPx = scaleR * frac * 0.88;
          ctx.beginPath();
          ctx.arc(cx, cy, rPx, 0, 2 * Math.PI);
          ctx.stroke();
        }

        const len = phasor.re.length;
        const step = Math.max(1, Math.floor(len / 1200));

        ctx.strokeStyle = 'rgba(2, 132, 199, 0.55)';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        for (let i = 0; i < len; i += step) {
          const px = cx + (phasor.re[i] / maxR) * (plotW * 0.5);
          const py = cy - (phasor.im[i] / maxR) * (plotH * 0.5);
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.stroke();

        const activeIdx =
          len > 1 && !prefersReducedMotion ? Math.floor((timeMsNow * 0.25) % len) : len - 1;
        const rotAngle = prefersReducedMotion ? 0 : (timeMsNow * 0.0012) % (2 * Math.PI);
        const rawI = phasor.re[activeIdx] ?? 0;
        const rawQ = phasor.im[activeIdx] ?? 0;
        const cosA = Math.cos(rotAngle);
        const sinA = Math.sin(rotAngle);
        const rotI = rawI * cosA - rawQ * sinA;
        const rotQ = rawI * sinA + rawQ * cosA;

        const tipX = cx + (rotI / maxR) * (plotW * 0.5);
        const tipY = cy - (rotQ / maxR) * (plotH * 0.5);

        ctx.strokeStyle = '#D97706';
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(tipX, tipY);
        ctx.stroke();

        ctx.fillStyle = '#0284C7';
        ctx.beginPath();
        ctx.arc(tipX, tipY, 4, 0, 2 * Math.PI);
        ctx.fill();
      }

      ctx.restore();
      drawAxesAndLabels();
    };

    const isAnimated = (mode === 'phasor' || mode === 'waterfall') && !prefersReducedMotion;
    let rafId = 0;

    if (isAnimated) {
      const loop = (t: number) => {
        renderFrame(t);
        rafId = window.requestAnimationFrame(loop);
      };
      rafId = window.requestAnimationFrame(loop);
      return () => window.cancelAnimationFrame(rafId);
    } else {
      renderFrame(0);
    }
  }, [
    width,
    resolvedHeight,
    mode,
    series,
    bars,
    phasor,
    waterfall,
    markers,
    regions,
    xRange,
    yRange,
    xLabel,
    yLabel,
    hero,
  ]);

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;
    const b = boundsRef.current;
    if (px < b.padL || px > b.padL + b.plotW || py < b.padT || py > b.padT + b.plotH) {
      setProbe(null);
      return;
    }
    const xRatio = (px - b.padL) / (b.plotW || 1);
    const yRatio = 1 - (py - b.padT) / (b.plotH || 1);
    const xv = b.xMin + xRatio * (b.xMax - b.xMin);
    const yv = b.yMin + yRatio * (b.yMax - b.yMin);
    setProbe({
      px,
      py,
      xVal: formatTick(xv),
      yVal: formatTick(yv),
    });
  };

  const legendItems =
    mode === 'line'
      ? series.map((s) => ({
          label: s.label,
          color: normalizeScopeColor(s.color),
          dashed: s.dashed,
        }))
      : mode === 'bar'
        ? bars.map((b) => ({ label: b.label, color: normalizeScopeColor(b.color), dashed: false }))
        : mode === 'phasor'
          ? [
              { label: phasor?.label ?? 'Envelope Locus z(t)', color: '#0284C7', dashed: false },
              { label: 'Rotating Phasor', color: '#D97706', dashed: false },
            ]
          : [];

  return (
    <div ref={containerRef} className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-baseline justify-between gap-2 px-0.5">
        <div className="flex items-baseline gap-2.5 min-w-0">
          <h4
            className={`${
              hero ? 'text-sm' : 'text-xs'
            } font-semibold text-slate-900 tracking-tight truncate`}
          >
            {title}
          </h4>
          {subtitle && (
            <span className="text-[11px] text-slate-500 truncate hidden sm:inline">
              {subtitle}
            </span>
          )}
        </div>
        {showLegend && legendItems.length > 0 && (
          <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-700">
            {legendItems.map((item) => (
              <span key={item.label} className="inline-flex items-center gap-1.5 whitespace-nowrap">
                <span
                  className="inline-block w-3 h-0.5 shrink-0"
                  style={{
                    backgroundColor: item.dashed ? 'transparent' : item.color,
                    borderTop: item.dashed ? `2px dashed ${item.color}` : undefined,
                  }}
                />
                <span>{item.label}</span>
              </span>
            ))}
          </div>
        )}
      </div>

      <div className="relative select-none rounded-md border border-slate-300 bg-white overflow-hidden shadow-xs">
        <canvas
          ref={canvasRef}
          style={{ width: `${width}px`, height: `${resolvedHeight}px` }}
          className="block cursor-crosshair"
          onMouseMove={handleMouseMove}
          onMouseLeave={() => setProbe(null)}
        />
        {probe && (
          <>
            <div
              className="pointer-events-none absolute top-2.5 bottom-8 w-px bg-sky-600/30"
              style={{ left: `${probe.px}px` }}
            />
            <div
              className="pointer-events-none absolute left-14 right-3 h-px bg-sky-600/30"
              style={{ top: `${probe.py}px` }}
            />
            <div className="pointer-events-none absolute top-3 right-4 bg-white/95 border border-slate-300 rounded px-2 py-0.5 text-[10px] font-mono text-sky-700 shadow-xs">
              {probe.xVal} · {probe.yVal}
            </div>
          </>
        )}
      </div>
    </div>
  );
};
