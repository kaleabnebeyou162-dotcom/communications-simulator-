import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Film, Music, Pause, Play } from 'lucide-react';
import {
  AUDIO_BW,
  FS,
  ModulationScheme,
  computeSpectrum,
  prepareAudioForSimulation,
  processAudioThroughSystem,
} from '../dsp';
import {
  DEFAULT_AUDIO_URL,
  DEFAULT_VIDEO_URL,
  useSimulation,
} from '../state/SimulationContext';
import { Plot } from '../components/Plot';
import { ParameterSlider, ReadoutCard, SegmentedControl } from '../components/Controls';
import type { VideoFrameSimResult, WorkerRequest, WorkerResponse } from '../workers/dspWorker';

const FRAME_W = 64;
const FRAME_H = 64;

function drawGrayscaleToCanvas(canvas: HTMLCanvasElement | null, pixels: Uint8ClampedArray | null) {
  if (!canvas || !pixels) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const imgData = ctx.createImageData(FRAME_W, FRAME_H);
  for (let i = 0; i < FRAME_W * FRAME_H; i++) {
    const v = pixels[i] ?? 0;
    const j = i * 4;
    imgData.data[j] = v;
    imgData.data[j + 1] = v;
    imgData.data[j + 2] = v;
    imgData.data[j + 3] = 255;
  }
  ctx.putImageData(imgData, 0, 0);
}

export const MediaTab: React.FC = () => {
  const {
    params,
    updateParams,
    setModulationScheme,
    audioClip,
    setAudioClip,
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

  // Video frame reconstruction states
  const [videoDurationSec, setVideoDurationSec] = useState<number>(0);
  const [frameTimeSec, setFrameTimeSec] = useState<number>(1.0);
  const [sourcePixels, setSourcePixels] = useState<Uint8ClampedArray | null>(null);
  const [frameSimResult, setFrameSimResult] = useState<VideoFrameSimResult | null>(null);
  const [frameProgress, setFrameProgress] = useState<number>(0);
  const [isFrameProcessing, setIsFrameProcessing] = useState<boolean>(false);
  const [frameSourceLabel, setFrameSourceLabel] = useState<string>('Loading default video...');

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const frameExtractVideoRef = useRef<HTMLVideoElement | null>(null);
  const origCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const recCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const workerRef = useRef<Worker | null>(null);
  const frameReqIdRef = useRef<number>(0);
  const autoLoadedRef = useRef<boolean>(false);
  const lastResetRef = useRef<number>(resetCounter);

  // Setup Web Worker for video frame reconstruction
  useEffect(() => {
    const worker = new Worker(new URL('../workers/dspWorker.ts', import.meta.url), {
      type: 'module',
    });
    workerRef.current = worker;

    worker.onmessage = (e: MessageEvent<WorkerResponse>) => {
      const msg = e.data;
      if (msg.id !== frameReqIdRef.current) return;
      if (msg.type === 'progress') {
        setFrameProgress(msg.pct);
      } else if (msg.type === 'result' && msg.task === 'video_frame_sim') {
        setFrameSimResult(msg.data);
        setIsFrameProcessing(false);
        setFrameProgress(100);
      }
    };

    return () => {
      worker.terminate();
      workerRef.current = null;
    };
  }, []);

  // Extract 64x64 grayscale frame from a video URL at timeSec
  const extractFrameFromVideo = useCallback(async (videoUrl: string, timeSec: number) => {
    const vid = frameExtractVideoRef.current ?? document.createElement('video');
    frameExtractVideoRef.current = vid;
    vid.muted = true;
    vid.playsInline = true;
    vid.crossOrigin = 'anonymous';
    if (vid.src !== new URL(videoUrl, window.location.origin).href) {
      vid.src = videoUrl;
      await new Promise<void>((resolve, reject) => {
        const onLoaded = () => {
          vid.removeEventListener('loadeddata', onLoaded);
          vid.removeEventListener('error', onErr);
          resolve();
        };
        const onErr = () => {
          vid.removeEventListener('loadeddata', onLoaded);
          vid.removeEventListener('error', onErr);
          reject(new Error('Could not decode video frame.'));
        };
        vid.addEventListener('loadeddata', onLoaded);
        vid.addEventListener('error', onErr);
      });
    }
    const dur = Number.isFinite(vid.duration) && vid.duration > 0 ? vid.duration : 4.0;
    const clampedT = Math.max(0, Math.min(Math.max(0, dur - 0.05), timeSec));
    await new Promise<void>((resolve) => {
      const onSeeked = () => {
        vid.removeEventListener('seeked', onSeeked);
        resolve();
      };
      vid.addEventListener('seeked', onSeeked);
      vid.currentTime = clampedT;
    });

    const off = document.createElement('canvas');
    off.width = FRAME_W;
    off.height = FRAME_H;
    const octx = off.getContext('2d');
    if (!octx) return;
    octx.drawImage(vid, 0, 0, FRAME_W, FRAME_H);
    const rgba = octx.getImageData(0, 0, FRAME_W, FRAME_H).data;
    const gray = new Uint8ClampedArray(FRAME_W * FRAME_H);
    for (let i = 0; i < gray.length; i++) {
      const j = i * 4;
      // ITU-R BT.601 luminance
      gray[i] = Math.round(0.299 * rgba[j] + 0.587 * rgba[j + 1] + 0.114 * rgba[j + 2]);
    }
    setSourcePixels(gray);
    setFrameSourceLabel(`Video frame @ ${clampedT.toFixed(2)} s (${FRAME_W}×${FRAME_H})`);
  }, []);

  // Load bundled default audio or default video from /assets/media/
  const loadBundledMedia = useCallback(
    async (kind: 'audio' | 'video') => {
      const url = kind === 'video' ? DEFAULT_VIDEO_URL : DEFAULT_AUDIO_URL;
      const name =
        kind === 'video'
          ? 'Default Demo Video (4.0 s H.264/AAC)'
          : 'Default Harmonic Audio (4.0 s MP3)';
      setErrorMsg(null);
      setStatusMsg(`Loading ${name}...`);
      stopPlayback();

      try {
        const resp = await fetch(url);
        if (!resp.ok) throw new Error(`HTTP ${resp.status} while loading ${url}`);
        const arrayBuf = await resp.arrayBuffer();

        let durSec = 4.0;
        if (kind === 'video') {
          durSec = await new Promise<number>((resolve) => {
            const vid = document.createElement('video');
            vid.preload = 'metadata';
            vid.onloadedmetadata = () =>
              resolve(Number.isFinite(vid.duration) ? vid.duration : 4.0);
            vid.onerror = () => resolve(4.0);
            vid.src = url;
          });
          setVideoDurationSec(durSec);
          setFrameTimeSec(1.2);
        }

        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        const ctx = new AudioCtx();
        let decoded: AudioBuffer | null = null;
        try {
          decoded = await ctx.decodeAudioData(arrayBuf.slice(0));
        } finally {
          await ctx.close();
        }

        if (decoded) {
          const len = decoded.length;
          const mono = new Float32Array(len);
          const numCh = decoded.numberOfChannels;
          for (let ch = 0; ch < numCh; ch++) {
            const data = decoded.getChannelData(ch);
            for (let i = 0; i < len; i++) mono[i] += data[i] / numCh;
          }
          const resampled200k = prepareAudioForSimulation(mono, decoded.sampleRate);

          setAudioClip({
            name,
            sourceType: kind,
            durationSec: decoded.duration,
            originalSampleRate: decoded.sampleRate,
            originalSamples: mono,
            resampled200k,
            videoUrl: kind === 'video' ? url : undefined,
          });
        }

        if (kind === 'video') {
          await extractFrameFromVideo(url, 1.2);
        }
        setStatusMsg(null);
      } catch (err) {
        setErrorMsg(
          err instanceof Error ? `Could not load default ${kind}: ${err.message}` : `Failed to load default ${kind}.`
        );
        setStatusMsg(null);
      }
    },
    [extractFrameFromVideo, setAudioClip, stopPlayback]
  );

  // Auto-load default video once on first entry if user hasn't uploaded anything
  useEffect(() => {
    if (!autoLoadedRef.current) {
      autoLoadedRef.current = true;
      if (!audioClip) {
        void loadBundledMedia('video');
      } else if (audioClip.sourceType === 'video' && audioClip.videoUrl) {
        setVideoDurationSec(audioClip.durationSec);
        void extractFrameFromVideo(audioClip.videoUrl, frameTimeSec);
      }
    }
  }, [audioClip, loadBundledMedia, extractFrameFromVideo, frameTimeSec]);

  // On global Reset, restore default video clip cleanly
  useEffect(() => {
    if (resetCounter !== lastResetRef.current) {
      lastResetRef.current = resetCounter;
      setErrorMsg(null);
      void loadBundledMedia('video');
    }
  }, [resetCounter, loadBundledMedia]);

  // Process audio track whenever audioClip or params change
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

  // Re-extract frame when timestamp slider changes for an active video
  useEffect(() => {
    if (audioClip?.sourceType === 'video' && audioClip.videoUrl) {
      void extractFrameFromVideo(audioClip.videoUrl, frameTimeSec);
    }
  }, [audioClip?.sourceType, audioClip?.videoUrl, frameTimeSec, extractFrameFromVideo]);

  // Run Web Worker video frame simulation whenever sourcePixels or system/channel params change
  useEffect(() => {
    if (!sourcePixels || !workerRef.current) return;
    const handle = window.setTimeout(() => {
      if (!workerRef.current) return;
      const id = ++frameReqIdRef.current;
      setIsFrameProcessing(true);
      setFrameProgress(0);
      const req: WorkerRequest = {
        id,
        task: 'video_frame_sim',
        pixels: sourcePixels,
        width: FRAME_W,
        height: FRAME_H,
        params,
      };
      workerRef.current.postMessage(req);
    }, 60);
    return () => window.clearTimeout(handle);
  }, [sourcePixels, params]);

  // Paint Original & Reconstructed 64x64 canvases
  useEffect(() => {
    drawGrayscaleToCanvas(origCanvasRef.current, sourcePixels);
  }, [sourcePixels]);

  useEffect(() => {
    drawGrayscaleToCanvas(recCanvasRef.current, frameSimResult?.reconstructedPixels ?? null);
  }, [frameSimResult]);

  const handleFileUpload = async (file: File, kind: 'audio' | 'video') => {
    setErrorMsg(null);
    setStatusMsg(`Decoding ${file.name}...`);
    stopPlayback();

    let objectUrl: string | undefined;
    try {
      let durSec = 0;
      if (kind === 'video') {
        objectUrl = URL.createObjectURL(file);
        durSec = await new Promise<number>((resolve, reject) => {
          const vid = document.createElement('video');
          vid.preload = 'metadata';
          vid.onloadedmetadata = () => resolve(vid.duration);
          vid.onerror = () => reject(new Error('Could not read video metadata.'));
          vid.src = objectUrl!;
        });

        if (!Number.isFinite(durSec) || durSec > 30.0) {
          URL.revokeObjectURL(objectUrl);
          setErrorMsg(`Video is ${durSec.toFixed(1)} s — maximum allowed length is 30.0 s.`);
          setStatusMsg(null);
          return;
        }
        setVideoDurationSec(durSec);
        setFrameTimeSec(Math.min(0.5, durSec * 0.25));
      }

      const arrayBuf = await file.arrayBuffer();
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      let decoded: AudioBuffer | null = null;
      try {
        decoded = await ctx.decodeAudioData(arrayBuf);
      } catch (audioErr) {
        if (kind === 'audio') throw audioErr;
        decoded = null;
      } finally {
        await ctx.close();
      }

      if (decoded && decoded.duration > 30.5) {
        if (objectUrl) URL.revokeObjectURL(objectUrl);
        setErrorMsg(
          `Clip audio is ${decoded.duration.toFixed(1)} s — please keep uploads to 30 s or less.`
        );
        setStatusMsg(null);
        return;
      }

      if (decoded) {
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
      } else if (kind === 'video') {
        const dur = Math.max(1.0, durSec || 2.0);
        const silent = new Float32Array(Math.floor(48000 * dur));
        setAudioClip({
          name: file.name,
          sourceType: 'video',
          durationSec: dur,
          originalSampleRate: 48000,
          originalSamples: silent,
          resampled200k: new Float64Array(Math.floor(FS * dur)),
          videoUrl: objectUrl,
        });
      }

      if (kind === 'video' && objectUrl) {
        await extractFrameFromVideo(objectUrl, Math.min(0.5, durSec * 0.25));
      }

      updateParams({ inputType: 'audio' });
      setStatusMsg(null);
    } catch (err) {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      setErrorMsg(
        err instanceof Error
          ? `Could not decode media stream: ${err.message}`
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
      {/* 1. HERO SCOPE */}
      <Plot
        hero
        title="Primary Scope: 5 kHz Band-Limited Media Waveform (Original vs. Recovered)"
        subtitle={
          audioClip
            ? `${audioClip.name} · Processed through ${params.modulation.toUpperCase()} + AWGN`
            : 'Loading built-in default audio & video...'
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
            : [{ label: 'Loading...', x: emptyTime, y: emptyWave, color: '#0284C7', lineWidth: 1.2 }]
        }
      />

      {/* 2. DIGITAL READOUT STRIP */}
      <section className="border border-slate-200 rounded-md overflow-hidden bg-white grid grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 shadow-2xs">
        <ReadoutCard
          label="Clip Duration"
          measured={audioClip ? audioClip.durationSec.toFixed(2) : '0.00'}
          unit="s"
          note={audioClip ? audioClip.name : 'Loading default...'}
        />
        <ReadoutCard
          label="Active DSP Chain"
          measured={params.modulation.toUpperCase()}
          note={`${params.receiverType} · ${params.awgnEnabled ? `${params.snrDb} dB SNR_C` : 'Noiseless'}`}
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
          bandwidth={`W=${AUDIO_BW / 1000}k`}
        />
        <div className="bg-white px-3.5 py-2.5 flex flex-col justify-center gap-1.5">
          <span className="text-[11px] font-medium text-slate-600">Audio Playback Controls</span>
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

      {/* 3. SLIM HORIZONTAL UPLOAD / DEFAULT MEDIA DECK */}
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
            <div className="text-[11px] text-slate-500 truncate">Audio + 64×64 frame Tx/Rx</div>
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
            <div className="text-xs font-medium text-slate-900 truncate">Built-in Samples</div>
            <div className="text-[11px] text-slate-500 truncate">4.0 s Audio &amp; 4.0 s Video</div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void loadBundledMedia('audio')}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-mono text-sky-700 border border-sky-600/40 bg-sky-50 rounded hover:bg-sky-100 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Music className="w-3 h-3" />
              <span>Default Audio</span>
            </button>
            <button
              type="button"
              onClick={() => void loadBundledMedia('video')}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-mono text-amber-700 border border-amber-600/40 bg-amber-50 rounded hover:bg-amber-100 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Film className="w-3 h-3" />
              <span>Default Video</span>
            </button>
          </div>
        </div>
      </section>

      {statusMsg && <div className="text-xs font-mono text-sky-700">{statusMsg}</div>}
      {errorMsg && <div className="text-xs font-mono text-amber-700">{errorMsg}</div>}

      {/* 4. VIDEO FRAME RECONSTRUCTION THROUGH ANALOG CHANNEL (Web Worker) */}
      <section className="border border-slate-200 rounded-md bg-white p-4 flex flex-col gap-4 shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
          <div>
            <h3 className="text-xs font-mono font-bold tracking-wider text-sky-700 uppercase">
              Video Frame Reconstruction (64×64 Grayscale Raster → Analog Channel → Demod)
            </h3>
            <p className="text-[11px] text-slate-500 mt-0.5">
              {frameSourceLabel} · Scrub timestamp or vary Channel SNR_C / Modulation to observe analog snow &amp; PSNR.
            </p>
          </div>
          {isFrameProcessing && (
            <span className="text-xs font-mono text-sky-700">
              Simulating raster ({frameProgress}%)...
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-5 items-end">
          <ParameterSlider
            label="Channel SNR_C (W = 5 kHz)"
            value={params.snrDb}
            min={-5}
            max={50}
            step={0.5}
            unit="dB"
            disabled={!params.awgnEnabled}
            onChange={(v) => updateParams({ snrDb: v })}
          />

          <SegmentedControl<ModulationScheme>
            label="Active Modulation"
            value={params.modulation}
            options={[
              { value: 'am', label: 'AM' },
              { value: 'dsb_sc', label: 'DSB-SC' },
              { value: 'ssb_usb', label: 'SSB-USB' },
              { value: 'fm', label: 'FM' },
            ]}
            onChange={setModulationScheme}
          />

          {audioClip?.sourceType === 'video' && videoDurationSec > 0 ? (
            <ParameterSlider
              label="Video Frame Timestamp"
              value={frameTimeSec}
              min={0}
              max={Math.max(0.1, videoDurationSec - 0.1)}
              step={0.1}
              unit="s"
              onChange={setFrameTimeSec}
            />
          ) : (
            <div className="text-[11px] text-slate-500 font-mono border-b border-slate-200 pb-1.5">
              Click Default Video or upload a video ≤ 30 s to scrub timestamps.
            </div>
          )}
        </div>

        {sourcePixels ? (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 items-center pt-1">
            <div className="flex flex-col items-center gap-1.5">
              <span className="text-xs font-semibold text-slate-800">
                Original Frame (64×64 Grayscale)
              </span>
              <canvas
                ref={origCanvasRef}
                width={FRAME_W}
                height={FRAME_H}
                className="w-48 h-48 border border-slate-300 rounded bg-slate-900"
                style={{ imageRendering: 'pixelated' }}
              />
            </div>

            <div className="flex flex-col items-center gap-1.5">
              <span className="text-xs font-semibold text-slate-800">
                Reconstructed Frame ({params.modulation.toUpperCase()})
              </span>
              <canvas
                ref={recCanvasRef}
                width={FRAME_W}
                height={FRAME_H}
                className="w-48 h-48 border border-sky-600/40 rounded bg-slate-900"
                style={{ imageRendering: 'pixelated' }}
              />
            </div>

            <div className="border border-slate-200 rounded-md overflow-hidden bg-slate-50 divide-y divide-slate-200">
              <ReadoutCard
                label="Reconstructed PSNR"
                measured={frameSimResult ? frameSimResult.psnrDb.toFixed(2) : '—'}
                unit={frameSimResult ? 'dB' : ''}
                note={
                  frameSimResult ? `MSE = ${frameSimResult.mse.toFixed(1)}` : 'Running worker...'
                }
              />
              <ReadoutCard
                label="Raster Channel Output SNR"
                measured={
                  frameSimResult
                    ? Number.isFinite(frameSimResult.measuredOutputSnrDb)
                      ? frameSimResult.measuredOutputSnrDb.toFixed(2)
                      : '∞'
                    : '—'
                }
                unit={
                  frameSimResult && Number.isFinite(frameSimResult.measuredOutputSnrDb) ? 'dB' : ''
                }
                bandwidth={`SNR_C=${params.snrDb}dB`}
              />
            </div>
          </div>
        ) : (
          <div className="py-5 text-center text-xs text-slate-500 font-mono">
            Preparing default video frame...
          </div>
        )}
      </section>

      {/* 5. SECONDARY SCOPE + VIDEO PREVIEW */}
      {(previewPlots || (audioClip?.sourceType === 'video' && audioClip.videoUrl)) && (
        <section className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {previewPlots && (
            <Plot
              title="Media Audio Spectrum: Original vs. Recovered"
              subtitle="0–10 kHz baseband spectrum"
              xLabel="Frequency (kHz)"
              yLabel="Magnitude (dBV)"
              xRange={[0, 10]}
              yRange={[-95, 5]}
              markers={[{ x: AUDIO_BW / 1000, label: 'W=5k', color: '#64748B' }]}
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
          )}

          {audioClip?.sourceType === 'video' && audioClip.videoUrl && (
            <div className="flex flex-col gap-1.5">
              <div className="flex items-baseline justify-between">
                <h4 className="text-xs font-semibold text-slate-900">Video Monitor</h4>
                <span className="text-[11px] text-slate-500">
                  Muted when auditioning recovered DSP audio
                </span>
              </div>
              <video
                ref={videoRef}
                src={audioClip.videoUrl}
                controls
                playsInline
                className="w-full h-[215px] rounded border border-slate-300 bg-slate-950 object-contain"
              />
            </div>
          )}
        </section>
      )}
    </div>
  );
};
