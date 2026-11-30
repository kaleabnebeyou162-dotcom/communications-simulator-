import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Film, Music, Pause, Play, Sparkles } from 'lucide-react';
import {
  FS,
  computeSpectrum,
  prepareAudioForSimulation,
  processAudioThroughSystem,
} from '../dsp';
import { useSimulation } from '../state/SimulationContext';
import { Plot } from '../components/Plot';
import { ReadoutCard } from '../components/Controls';

export const MediaTab: React.FC = () => {
  const {
    params,
    updateParams,
    audioClip,
    setAudioClip,
    loadSyntheticTestClip,
    playingTrack,
    playSamples,
    stopPlayback,
    resetCounter,
  } = useSimulation();

  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [processingPct, setProcessingPct] = useState<number>(0);
  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const [processed, setProcessed] = useState<{
    originalPlayback: Float32Array;
    recoveredPlayback: Float32Array;
    sampleRate: number;
    measuredOutputSnrDb: number;
  } | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    setErrorMsg(null);
    setStatusMsg(null);
    setProcessed(null);
  }, [resetCounter]);

  useEffect(() => {
    if (!audioClip) {
      setProcessed(null);
      return;
    }

    let cancelled = false;
    const run = async () => {
      setIsProcessing(true);
      setProcessingPct(0);
      const playbackRate = 48000;
      const res = await processAudioThroughSystem(
        audioClip.resampled200k,
        params,
        playbackRate,
        (pct) => {
          if (!cancelled) setProcessingPct(pct);
        }
      );
      if (!cancelled) {
        setProcessed({
          originalPlayback: res.originalPlayback,
          recoveredPlayback: res.recoveredPlayback,
          sampleRate: playbackRate,
          measuredOutputSnrDb: res.measuredOutputSnrDb,
        });
        setIsProcessing(false);
      }
    };

    const handle = window.setTimeout(() => {
      void run();
    }, 80);

    return () => {
      cancelled = true;
      window.clearTimeout(handle);
    };
  }, [audioClip, params]);

  const handleFileUpload = async (file: File, kind: 'audio' | 'video') => {
    setErrorMsg(null);
    setStatusMsg(`Decoding ${file.name}...`);
    stopPlayback();

    let objectUrl: string | undefined;
    try {
      if (kind === 'video') {
        objectUrl = URL.createObjectURL(file);
        const durationSec = await new Promise<number>((resolve, reject) => {
          const vid = document.createElement('video');
          vid.preload = 'metadata';
          vid.onloadedmetadata = () => resolve(vid.duration);
          vid.onerror = () => reject(new Error('Could not read video metadata.'));
          vid.src = objectUrl!;
        });

        if (!Number.isFinite(durationSec) || durationSec > 30.0) {
          URL.revokeObjectURL(objectUrl);
          setErrorMsg(
            `Video is ${durationSec.toFixed(1)} s — maximum allowed length is 30.0 s.`
          );
          setStatusMsg(null);
          return;
        }
      }

      const arrayBuf = await file.arrayBuffer();
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      let decoded: AudioBuffer;
      try {
        decoded = await ctx.decodeAudioData(arrayBuf);
      } finally {
        await ctx.close();
      }

      if (decoded.duration > 30.5) {
        if (objectUrl) URL.revokeObjectURL(objectUrl);
        setErrorMsg(
          `Clip audio is ${decoded.duration.toFixed(1)} s — please keep uploads to 30 s or less.`
        );
        setStatusMsg(null);
        return;
      }

      const len = decoded.length;
      const mono = new Float32Array(len);
      const numCh = decoded.numberOfChannels;
      for (let ch = 0; ch < numCh; ch++) {
        const data = decoded.getChannelData(ch);
        for (let i = 0; i < len; i++) mono[i] += data[i] / numCh;
      }

      setStatusMsg('Resampling to 200 kHz and band-limiting to 5 kHz...');
      const resampled200k = prepareAudioForSimulation(mono, decoded.sampleRate);

      setAudioClip({
        name: file.name,
        sourceType: kind,
        durationSec: decoded.duration,
        originalSampleRate: decoded.sampleRate,
        originalSamples: mono,
        resampled200k,
        videoUrl: objectUrl,
      });

      updateParams({ inputType: 'audio' });
      setStatusMsg(null);
    } catch (err) {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      setErrorMsg(
        err instanceof Error
          ? `Could not decode audio stream: ${err.message}`
          : 'Failed to decode media file.'
      );
      setStatusMsg(null);
    }
  };

  const previewPlots = useMemo(() => {
    if (!processed) return null;
    const len = Math.min(4096, processed.originalPlayback.length);
    const pow2 = Math.pow(2, Math.floor(Math.log2(Math.max(512, len))));
    const origSlice = new Float64Array(pow2);
    const recSlice = new Float64Array(pow2);
    const timeMs = new Float64Array(pow2);
    for (let i = 0; i < pow2; i++) {
      origSlice[i] = processed.originalPlayback[i] ?? 0;
      recSlice[i] = processed.recoveredPlayback[i] ?? 0;
      timeMs[i] = (i / processed.sampleRate) * 1000;
    }
    const origSpec = computeSpectrum(origSlice, processed.sampleRate, 'hann');
    const recSpec = computeSpectrum(recSlice, processed.sampleRate, 'hann');
    const freqsKhz = origSpec.freqsHz.map((f) => f / 1000);
    return { timeMs, origSlice, recSlice, freqsKhz, origSpec, recSpec };
  }, [processed]);

  const togglePlay = (track: 'orig' | 'rec') => {
    if (!processed) return;
    const trackId = `media-${track}`;
    if (playingTrack === trackId) {
      stopPlayback();
      if (videoRef.current) videoRef.current.pause();
      return;
    }
    const samples = track === 'orig' ? processed.originalPlayback : processed.recoveredPlayback;
    playSamples(trackId, samples, processed.sampleRate);
    if (videoRef.current && audioClip?.sourceType === 'video') {
      videoRef.current.muted = true;
      videoRef.current.currentTime = 0;
      void videoRef.current.play();
    }
  };

  const emptyTime = useMemo(() => new Float64Array([0, 85]), []);
  const emptyWave = useMemo(() => new Float64Array([0, 0]), []);

  return (
    <div className="flex flex-col gap-5">
      {/* 1. HERO SCOPE (Always first!) */}
      <Plot
        hero
        title="Primary Scope: 5 kHz Band-Limited Media Waveform (Original vs. Recovered)"
        subtitle={
          audioClip
            ? `${audioClip.name} · Processed through ${params.modulation.toUpperCase()} + AWGN`
            : 'Upload an audio/video clip or load the 3 s harmonic test clip below'
        }
        xLabel="Time (ms)"
        yLabel="Normalized Amplitude"
        series={
          previewPlots
            ? [
                {
                  label: 'Original (5 kHz LPF)',
                  x: previewPlots.timeMs,
                  y: previewPlots.origSlice,
                  color: '#0284C7',
                  lineWidth: 1.6,
                },
                {
                  label: 'Recovered Output',
                  x: previewPlots.timeMs,
                  y: previewPlots.recSlice,
                  color: '#D97706',
                  lineWidth: 1.4,
                },
              ]
            : [{ label: 'Idle Scope (0 V)', x: emptyTime, y: emptyWave, color: '#0284C7', lineWidth: 1.2 }]
        }
      />

      {/* 2. DIGITAL READOUT STRIP */}
      <section className="border border-slate-200 rounded-md overflow-hidden bg-white grid grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 shadow-2xs">
        <ReadoutCard
          label="Clip Duration"
          measured={audioClip ? audioClip.durationSec.toFixed(2) : '0.00'}
          unit="s"
          note={audioClip ? audioClip.name : 'No media loaded'}
        />
        <ReadoutCard
          label="Active DSP Chain"
          measured={params.modulation.toUpperCase()}
          note={`${params.receiverType} · ${params.awgnEnabled ? `${params.snrDb} dB SNR` : 'Noiseless'}`}
        />
        <ReadoutCard
          label="Measured Clip Output SNR"
          measured={
            isProcessing
              ? `${processingPct}%`
              : processed
                ? Number.isFinite(processed.measuredOutputSnrDb)
                  ? processed.measuredOutputSnrDb.toFixed(2)
                  : '∞'
                : '—'
          }
          unit={
            !isProcessing && processed && Number.isFinite(processed.measuredOutputSnrDb)
              ? 'dB'
              : ''
          }
          note={`fs = ${FS / 1000} kHz · BW = 5 kHz`}
        />
        <div className="bg-white px-3.5 py-2.5 flex flex-col justify-center gap-1.5">
          <span className="text-[11px] font-medium text-slate-600">Playback Controls</span>
          <div className="flex items-center gap-3">
            <button
              type="button"
              disabled={!processed || isProcessing}
              onClick={() => togglePlay('orig')}
              className="inline-flex items-center gap-1 text-xs font-mono text-sky-700 hover:underline disabled:opacity-35 cursor-pointer whitespace-nowrap"
            >
              {playingTrack === 'media-orig' ? (
                <Pause className="w-3.5 h-3.5" />
              ) : (
                <Play className="w-3.5 h-3.5" />
              )}
              <span>Original</span>
            </button>
            <button
              type="button"
              disabled={!processed || isProcessing}
              onClick={() => togglePlay('rec')}
              className="inline-flex items-center gap-1 text-xs font-mono text-amber-700 hover:underline disabled:opacity-35 cursor-pointer whitespace-nowrap"
            >
              {playingTrack === 'media-rec' ? (
                <Pause className="w-3.5 h-3.5" />
              ) : (
                <Play className="w-3.5 h-3.5" />
              )}
              <span>Recovered</span>
            </button>
          </div>
        </div>
      </section>

      {/* 3. SLIM HORIZONTAL UPLOAD / SOURCE DECK */}
      <section className="grid grid-cols-1 md:grid-cols-3 gap-5 border-b border-slate-200 pb-4 items-center">
        <label className="flex items-center gap-3 py-2 border-b border-dashed border-slate-300 hover:border-sky-600 transition-colors cursor-pointer">
          <Music className="w-4 h-4 text-sky-700 shrink-0" />
          <div className="min-w-0">
            <div className="text-xs font-medium text-slate-900 truncate">Upload Audio File</div>
            <div className="text-[11px] text-slate-500 truncate">.wav, .mp3, .ogg (5 kHz LPF)</div>
          </div>
          <input
            type="file"
            accept="audio/*"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleFileUpload(f, 'audio');
            }}
          />
        </label>

        <label className="flex items-center gap-3 py-2 border-b border-dashed border-slate-300 hover:border-amber-600 transition-colors cursor-pointer">
          <Film className="w-4 h-4 text-amber-600 shrink-0" />
          <div className="min-w-0">
            <div className="text-xs font-medium text-slate-900 truncate">Upload Video (max 30 s)</div>
            <div className="text-[11px] text-slate-500 truncate">Extracts &amp; processes audio</div>
          </div>
          <input
            type="file"
            accept="video/*"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleFileUpload(f, 'video');
            }}
          />
        </label>

        <div className="flex items-center justify-between gap-3 py-2 border-b border-slate-200">
          <div className="min-w-0">
            <div className="text-xs font-medium text-slate-900 truncate">Synthetic Test Clip</div>
            <div className="text-[11px] text-slate-500 truncate">3.0 s harmonic tone @ 200 kHz</div>
          </div>
          <button
            type="button"
            onClick={() => {
              loadSyntheticTestClip();
              updateParams({ inputType: 'audio' });
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-mono text-sky-700 border border-sky-600/40 bg-sky-50 rounded hover:bg-sky-100 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>Load 3s Clip</span>
          </button>
        </div>
      </section>

      {statusMsg && <div className="text-xs font-mono text-sky-700">{statusMsg}</div>}
      {errorMsg && <div className="text-xs font-mono text-amber-700">{errorMsg}</div>}

      {/* 4. SECONDARY SCOPE + VIDEO PREVIEW */}
      {previewPlots && (
        <section className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <Plot
            title="Media Audio Spectrum: Original vs. Recovered"
            subtitle="0–10 kHz baseband spectrum"
            xLabel="Frequency (kHz)"
            yLabel="Magnitude (dBV)"
            xRange={[0, 10]}
            yRange={[-95, 5]}
            series={[
              {
                label: 'Original Spectrum',
                x: previewPlots.freqsKhz,
                y: previewPlots.origSpec.magDb,
                color: '#0284C7',
                lineWidth: 1.5,
              },
              {
                label: 'Recovered Spectrum',
                x: previewPlots.freqsKhz,
                y: previewPlots.recSpec.magDb,
                color: '#D97706',
                lineWidth: 1.4,
              },
            ]}
          />

          {audioClip?.sourceType === 'video' && audioClip.videoUrl && (
            <div className="flex flex-col gap-1.5">
              <div className="flex items-baseline justify-between">
                <h4 className="text-xs font-semibold text-slate-900">Uploaded Video Monitor</h4>
                <span className="text-[11px] text-slate-500">
                  Muted when auditioning recovered DSP audio
                </span>
              </div>
              <video
                ref={videoRef}
                src={audioClip.videoUrl}
                controls
                className="w-full h-[215px] rounded border border-slate-300 bg-slate-950 object-contain"
              />
            </div>
          )}
        </section>
      )}
    </div>
  );
};
