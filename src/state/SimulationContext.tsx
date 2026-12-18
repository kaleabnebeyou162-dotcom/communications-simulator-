import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  AudioClipData,
  DEFAULT_SIM_PARAMS,
  FS,
  ModulationScheme,
  N_SAMPLES,
  SimParams,
  SimResult,
  TabId,
  generateSyntheticVoiceClip,
  prepareAudioForSimulation,
  resampleSignal,
  runSimulationFrame,
} from '../dsp';

export const DEFAULT_AUDIO_URL = '/assets/media/default_audio.mp3';
export const DEFAULT_VIDEO_URL = '/assets/media/default_video.mp4';

interface SimulationContextValue {
  activeTab: TabId;
  setActiveTab: (tab: TabId) => void;
  params: SimParams;
  updateParams: (patch: Partial<SimParams>) => void;
  setModulationScheme: (mod: ModulationScheme) => void;
  resetAll: () => void;
  resetCounter: number;

  simResult: SimResult;
  audioClip: AudioClipData | null;
  setAudioClip: (clip: AudioClipData | null) => void;
  audioOffsetSamples: number;
  setAudioOffsetSamples: (offset: number) => void;
  loadSyntheticTestClip: () => void;

  // Web Audio playback
  playingTrack: string | null;
  playSamples: (trackId: string, samples: Float32Array | Float64Array, sampleRate: number) => void;
  stopPlayback: () => void;
}

const SimulationContext = createContext<SimulationContextValue | null>(null);

export const SimulationProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [activeTab, setActiveTab] = useState<TabId>('simulator');
  const [params, setParams] = useState<SimParams>(DEFAULT_SIM_PARAMS);
  const [audioClip, setAudioClip] = useState<AudioClipData | null>(null);
  const [audioOffsetSamples, setAudioOffsetSamples] = useState<number>(0);
  const [resetCounter, setResetCounter] = useState<number>(0);

  // Compute initial frame synchronously so UI never renders empty
  const [simResult, setSimResult] = useState<SimResult>(() =>
    runSimulationFrame(DEFAULT_SIM_PARAMS, null, 0, 2026)
  );

  // Throttled (~20 fps = 50 ms) recomputation on parameter changes
  const lastComputeMsRef = useRef<number>(0);
  const timerRef = useRef<number | null>(null);
  const latestArgsRef = useRef({
    params,
    audio200k: audioClip?.resampled200k ?? null,
    audioOffsetSamples,
  });

  latestArgsRef.current = {
    params,
    audio200k: audioClip?.resampled200k ?? null,
    audioOffsetSamples,
  };

  useEffect(() => {
    const now = performance.now();
    const elapsed = now - lastComputeMsRef.current;

    const execute = () => {
      lastComputeMsRef.current = performance.now();
      const { params: p, audio200k, audioOffsetSamples: offset } = latestArgsRef.current;
      setSimResult(runSimulationFrame(p, audio200k, offset, 2026));
    };

    if (elapsed >= 50) {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      execute();
    } else {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        execute();
      }, 50 - elapsed);
    }

    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [params, audioClip, audioOffsetSamples]);

  // Web Audio API playback management
  const audioCtxRef = useRef<AudioContext | null>(null);
  const sourceNodeRef = useRef<AudioBufferSourceNode | null>(null);
  const [playingTrack, setPlayingTrack] = useState<string | null>(null);

  const stopPlayback = useCallback(() => {
    if (sourceNodeRef.current) {
      try {
        sourceNodeRef.current.stop();
        sourceNodeRef.current.disconnect();
      } catch {
        // Already stopped
      }
      sourceNodeRef.current = null;
    }
    setPlayingTrack(null);
  }, []);

  const playSamples = useCallback(
    (trackId: string, samples: Float32Array | Float64Array, sampleRate: number) => {
      if (playingTrack === trackId) {
        stopPlayback();
        return;
      }
      stopPlayback();

      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!audioCtxRef.current) {
        audioCtxRef.current = new AudioCtx();
      }
      const ctx = audioCtxRef.current;
      if (ctx.state === 'suspended') {
        void ctx.resume();
      }

      const targetRate = ctx.sampleRate;
      const resampled =
        Math.abs(sampleRate - targetRate) > 1
          ? resampleSignal(samples, sampleRate, targetRate)
          : samples;

      const buffer = ctx.createBuffer(1, resampled.length, targetRate);
      const channelData = buffer.getChannelData(0);
      for (let i = 0; i < resampled.length; i++) {
        channelData[i] = Math.max(-0.98, Math.min(0.98, resampled[i]));
      }

      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.connect(ctx.destination);
      src.onended = () => {
        if (sourceNodeRef.current === src) {
          sourceNodeRef.current = null;
          setPlayingTrack(null);
        }
      };
      sourceNodeRef.current = src;
      setPlayingTrack(trackId);
      src.start(0);
    },
    [playingTrack, stopPlayback]
  );

  useEffect(() => {
    return () => {
      stopPlayback();
      if (audioCtxRef.current) {
        void audioCtxRef.current.close();
      }
    };
  }, [stopPlayback]);

  const updateParams = useCallback((patch: Partial<SimParams>) => {
    setParams((prev) => ({ ...prev, ...patch }));
  }, []);

  const setModulationScheme = useCallback((mod: ModulationScheme) => {
    setParams((prev) => {
      let nextRx = prev.receiverType;
      if (mod === 'fm') {
        nextRx = 'fm_discriminator';
      } else if (mod === 'dsb_sc' || mod === 'ssb_usb' || mod === 'ssb_lsb') {
        if (prev.receiverType === 'fm_discriminator' || prev.receiverType === 'envelope') {
          nextRx = 'coherent';
        }
      } else if (mod === 'am') {
        if (prev.receiverType === 'fm_discriminator') {
          nextRx = 'envelope';
        }
      }
      return { ...prev, modulation: mod, receiverType: nextRx };
    });
  }, []);

  const loadSyntheticTestClip = useCallback(() => {
    const clip200k = generateSyntheticVoiceClip(FS, 3.0);
    const clip48k = resampleSignal(clip200k, FS, 48000);
    const float32 = new Float32Array(clip48k.length);
    for (let i = 0; i < clip48k.length; i++) float32[i] = clip48k[i];

    setAudioClip({
      name: 'Synthesized Harmonic Test Tone (3.0 s)',
      sourceType: 'audio',
      durationSec: 3.0,
      originalSampleRate: 48000,
      originalSamples: float32,
      resampled200k: prepareAudioForSimulation(float32, 48000),
    });
    setAudioOffsetSamples(0);
  }, []);

  const resetAll = useCallback(() => {
    stopPlayback();
    setParams(DEFAULT_SIM_PARAMS);
    setAudioOffsetSamples(0);
    setResetCounter((c) => c + 1);
  }, [stopPlayback]);

  const value = useMemo(
    () => ({
      activeTab,
      setActiveTab,
      params,
      updateParams,
      setModulationScheme,
      resetAll,
      resetCounter,
      simResult,
      audioClip,
      setAudioClip,
      audioOffsetSamples,
      setAudioOffsetSamples,
      loadSyntheticTestClip,
      playingTrack,
      playSamples,
      stopPlayback,
    }),
    [
      activeTab,
      params,
      updateParams,
      setModulationScheme,
      resetAll,
      resetCounter,
      simResult,
      audioClip,
      audioOffsetSamples,
      loadSyntheticTestClip,
      playingTrack,
      playSamples,
      stopPlayback,
    ]
  );

  // Ensure N_SAMPLES reference stays consistent
  void N_SAMPLES;

  return <SimulationContext.Provider value={value}>{children}</SimulationContext.Provider>;
};

export function useSimulation(): SimulationContextValue {
  const ctx = useContext(SimulationContext);
  if (!ctx) throw new Error('useSimulation must be used inside SimulationProvider');
  return ctx;
}
