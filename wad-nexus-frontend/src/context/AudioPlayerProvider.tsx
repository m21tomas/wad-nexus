// src/context/AudioPlayerProvider.tsx

import React, { useRef, useState, useCallback, useEffect } from 'react';
import type { AdlMidi } from '../types/adlmidi';
import { AudioPlayerContext } from './AudioPlayerContext';
import type { ProfileType, PlaybackState, Track, EngineSwitchHandoff, EngineType } from './AudioPlayerContext';
import { digitalAudioPlayer } from '../services/digital/DigitalAudioPlayer';
import { mt32Synth } from '../services/synths/MT32Synth';
import { sc55Synth } from '../services/synths/SC55Synth';
import { awe32Synth } from '../services/synths/Awe32Synth';

type JuergenPlayerInstance = {
    getPlaybackPosition?: () => number;
    getMaxPlaybackPosition?: () => number;
    seekPlaybackPosition?: (posMs: number) => void;
    pause?: () => void;
    setVolume?: (vol: number) => void;
    _gainNode?: GainNode;
    _node?: AudioNode;
    _backendAdapter?: { close?: () => void };
};

const MUSIC_BASE_URL = (import.meta.env.VITE_MUSIC_BASE_URL ?? '').replace(/\/$/, '');

const DEFAULT_TRACK: Track = {
    id: 'D_E1M1',
    url: MUSIC_BASE_URL
        ? `${MUSIC_BASE_URL}/midi/Doom/D_E1M1.mid`
        : '/music/midi/Doom/D_E1M1.mid',
    title: "At Doom's Gate",
    composer: 'Robert Prince'
};

const REPEAT_STORAGE_KEY = 'wadnexus_repeat_mode';
const PLAY_ALL_STORAGE_KEY = 'wadnexus_play_all_mode';

function readStoredBoolean(key: string): boolean {
    try {
        return window.localStorage.getItem(key) === 'true';
    } catch {
        return false;
    }
}

function isNativeLoopChiptune(url: string): boolean {
    const cleanPath = url.split('?')[0].split('#')[0].toLowerCase();
    return cleanPath.endsWith('.vgm') || cleanPath.endsWith('.vgz');
}

const WEB_ADPLUG_PREAMP = 1.5;

function applyJuergenGain(player: JuergenPlayerInstance | null, volume: number): void {
    if (!player) return;
    const clamped = Math.max(0, Math.min(1, volume));
    if (typeof player.setVolume === 'function') {
        player.setVolume(clamped);
    }
    if (player._gainNode?.gain) {
        player._gainNode.gain.value = clamped * WEB_ADPLUG_PREAMP;
    }
}

export const AudioPlayerProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
    const [audioContext, setAudioContext] = useState<AudioContext | null>(null);
    const [adlMidiInstance, setAdlMidiInstance] = useState<AdlMidi | null>(null);
    const [juergenInstance, setJuergenInstance] = useState<JuergenPlayerInstance | null>(null);

    const audioCtxRef = useRef<AudioContext | null>(null);
    const adlMidiRef = useRef<AdlMidi | null>(null);
    const juergenRef = useRef<JuergenPlayerInstance | null>(null);
    const masterGainRef = useRef<GainNode | null>(null);
    const [stereoTapNode, setStereoTapNode] = useState<AudioNode | null>(null);
    const onTrackEndedRef = useRef<(() => void) | null>(null);
    const onPreviousTrackRef = useRef<(() => void) | null>(null);
    const onNextTrackRef = useRef<(() => void) | null>(null);

    const [activeProfile, setActiveProfileState] = useState<ProfileType>('nuked');
    const [selectedBankId, setSelectedBankId] = useState<number>(0);
    const [isReady, setIsReady] = useState<boolean>(false);

    const [selectedTrack, setSelectedTrack] = useState<Track>(DEFAULT_TRACK);
    const [forcedPlay, setForcedPlay] = useState<boolean>(false);
    const [engineHandoff, setEngineHandoff] = useState<EngineSwitchHandoff | null>(null);

    const [repeatMode, setRepeatModeState] = useState<boolean>(() => readStoredBoolean(REPEAT_STORAGE_KEY));
    const [playAllMode, setPlayAllModeState] = useState<boolean>(() => readStoredBoolean(PLAY_ALL_STORAGE_KEY));

    const repeatModeRef = useRef<boolean>(repeatMode);
    const playAllModeRef = useRef<boolean>(playAllMode);

    useEffect(() => {
        repeatModeRef.current = repeatMode;
        playAllModeRef.current = playAllMode;
    }, [repeatMode, playAllMode]);

    const setRepeatMode = useCallback((enabled: boolean) => {
        setRepeatModeState(enabled);
        try {
            window.localStorage.setItem(REPEAT_STORAGE_KEY, String(enabled));
        } catch {
            // Ignore storage errors
        }
    }, []);

    const setPlayAllMode = useCallback((enabled: boolean) => {
        setPlayAllModeState(enabled);
        try {
            window.localStorage.setItem(PLAY_ALL_STORAGE_KEY, String(enabled));
        } catch {
            // Ignore storage errors
        }
    }, []);

    const registerOnTrackEnded = useCallback((handler: (() => void) | null) => {
        onTrackEndedRef.current = handler;
    }, []);

    const notifyTrackEnded = useCallback(() => {
        // Ensure AudioContext stays awake during background track transitions
        if (audioCtxRef.current && audioCtxRef.current.state === 'suspended') {
            void audioCtxRef.current.resume();
        }
        if (onTrackEndedRef.current) {
            onTrackEndedRef.current();
        }
    }, []);

    const registerOnPreviousTrack = useCallback((handler: (() => void) | null) => {
        onPreviousTrackRef.current = handler;
    }, []);

    const registerOnNextTrack = useCallback((handler: (() => void) | null) => {
        onNextTrackRef.current = handler;
    }, []);

    const notifyPreviousTrack = useCallback(() => {
        if (audioCtxRef.current && audioCtxRef.current.state === 'suspended') {
            void audioCtxRef.current.resume();
        }
        onPreviousTrackRef.current?.();
    }, []);

    const notifyNextTrack = useCallback(() => {
        if (audioCtxRef.current && audioCtxRef.current.state === 'suspended') {
            void audioCtxRef.current.resume();
        }
        onNextTrackRef.current?.();
    }, []);

    const registerStereoTap = useCallback((node: AudioNode | null) => {
        setStereoTapNode(node);
    }, []);

    const [playbackState, setPlaybackState] = useState<PlaybackState>({
        activeEngine: null,
        isPlaying: false,
        isPaused: false,
        currentTime: 0,
        duration: 0,
        volume: 0.7,
        metaInfo: { title: 'UNTITLED', author: 'Unknown' }
    });

    const volumeRef = useRef<number>(playbackState.volume);
    const durationRef = useRef<number>(playbackState.duration);
    const isPlayingRef = useRef<boolean>(playbackState.isPlaying);

    useEffect(() => {
        volumeRef.current = playbackState.volume;
        durationRef.current = playbackState.duration;
        isPlayingRef.current = playbackState.isPlaying;
    }, [playbackState.volume, playbackState.duration, playbackState.isPlaying]);

    // 1. OS-level Media Session API integration (prevents mobile OS from killing background tab)
    useEffect(() => {
        if (!('mediaSession' in navigator)) return;

        const title = playbackState.metaInfo?.title && playbackState.metaInfo.title !== 'UNTITLED'
            ? playbackState.metaInfo.title
            : selectedTrack.title;

        const artist = playbackState.metaInfo?.author && playbackState.metaInfo.author !== 'Unknown'
            ? playbackState.metaInfo.author
            : (selectedTrack.composer || 'WadNexus Retro Synth');

        const engineLabel = playbackState.activeEngine
            ? `WadNexus (${playbackState.activeEngine.toUpperCase()})`
            : 'WadNexus';

        try {
            navigator.mediaSession.metadata = new MediaMetadata({
                title,
                artist,
                album: engineLabel
            });

            if (playbackState.isPlaying && !playbackState.isPaused) {
                navigator.mediaSession.playbackState = 'playing';
            } else if (playbackState.isPaused) {
                navigator.mediaSession.playbackState = 'paused';
            } else {
                navigator.mediaSession.playbackState = 'none';
            }
        } catch {
            // Ignore unsupported MediaMetadata errors on older browsers
        }
    }, [
        playbackState.metaInfo?.title,
        playbackState.metaInfo?.author,
        playbackState.activeEngine,
        playbackState.isPlaying,
        playbackState.isPaused,
        selectedTrack.title,
        selectedTrack.composer
    ]);

    // Register lock-screen / notification transport controls
    useEffect(() => {
        if (!('mediaSession' in navigator)) return;

        const safeSetHandler = (action: MediaSessionAction, handler: MediaSessionActionHandler | null) => {
            try {
                navigator.mediaSession.setActionHandler(action, handler);
            } catch {
                // Action not supported by this browser
            }
        };

        safeSetHandler('play', () => {
            if (audioCtxRef.current && audioCtxRef.current.state === 'suspended') {
                void audioCtxRef.current.resume();
            }
            setForcedPlay(true);
        });

        safeSetHandler('pause', () => {
            window.dispatchEvent(new CustomEvent('wadnexus-media-pause'));
        });

        safeSetHandler('nexttrack', () => {
            notifyNextTrack();
        });

        safeSetHandler('previoustrack', () => {
            notifyPreviousTrack();
        });

        return () => {
            safeSetHandler('play', null);
            safeSetHandler('pause', null);
            safeSetHandler('previoustrack', null);
            safeSetHandler('nexttrack', null);
        };
    }, [notifyNextTrack, notifyPreviousTrack]);

    // Keep AudioContext alive if OS tries to suspend it on screen lock / tab hide while playing
    useEffect(() => {
        const handleVisibilityChange = () => {
            if (isPlayingRef.current && audioCtxRef.current && audioCtxRef.current.state === 'suspended') {
                void audioCtxRef.current.resume();
            }
        };

        document.addEventListener('visibilitychange', handleVisibilityChange);
        return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
    }, []);

    const getAudioContext = useCallback(() => {
        if (!audioCtxRef.current) {
            const AudioCtxClass = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
            const ctx = new AudioCtxClass({
                sampleRate: 44100,
                latencyHint: 'playback'
            });
            audioCtxRef.current = ctx;
            setAudioContext(ctx);
        }
        if (audioCtxRef.current.state === 'suspended') {
            void audioCtxRef.current.resume();
        }
        return audioCtxRef.current;
    }, []);

    const stopAllAudio = useCallback((source?: Exclude<EngineType, null>) => {
        if (source !== 'midi' && adlMidiRef.current) {
            try {
                adlMidiRef.current.stop();
            } catch (e) {
                console.warn('Error stopping ADLMIDI:', e);
            }
        }

        if (source !== 'mt32') {
            try {
                for (let ch = 0; ch < 16; ch++) {
                    mt32Synth.sendMidiShort(0xB0 | ch, 120, 0);
                    mt32Synth.sendMidiShort(0xB0 | ch, 123, 0);
                }
                mt32Synth.disconnect();
            } catch (e) {
                console.warn('Error stopping MT-32:', e);
            }
        }

        if (source !== 'sc55') {
            try {
                sc55Synth.stopAudio();
                sc55Synth.clearSequence();
            } catch (e) {
                console.warn('Error stopping SC-55:', e);
            }
        }

        if (source !== 'awe32') {
            try {
                awe32Synth.stopAudio();
                awe32Synth.clearSequence();
            } catch (e) {
                console.warn('Error stopping AWE32:', e);
            }
        }

        if (source !== 'juergen' && source !== 'vgm' && juergenRef.current) {
            try {
                juergenRef.current.pause?.();
                if (juergenRef.current._gainNode?.gain) {
                    juergenRef.current._gainNode.gain.value = 0;
                    juergenRef.current._gainNode.disconnect();
                }
                if (juergenRef.current._node) {
                    juergenRef.current._node.disconnect();
                }
            } catch (e) {
                console.warn('Error stopping AdPlug engine:', e);
            }
        }

        if (source !== 'digital') {
            try {
                digitalAudioPlayer.stop();
            } catch (e) {
                console.warn('Error stopping Digital Audio Player:', e);
            }
        }

        window.dispatchEvent(new CustomEvent('wadnexus-stop-all-audio', { detail: { source } }));
    }, []);

    const initAdlMidiEngine = useCallback(async (profile: ProfileType = 'nuked'): Promise<AdlMidi | null> => {
        getAudioContext();
        setIsReady(false);

        if (masterGainRef.current) {
            try {
                masterGainRef.current.disconnect();
            } catch {
                // Ignore
            }
            masterGainRef.current = null;
        }

        if (adlMidiRef.current) {
            try {
                adlMidiRef.current.close();
            } catch (e) {
                console.warn('Error closing previous ADLMIDI instance:', e);
            }
            adlMidiRef.current = null;
        }

        try {
            let synthInstance: AdlMidi;
            if (profile === 'dosbox') {
                const { AdlMidi: DosBoxSynth } = await import('libadlmidi-js/dosbox');
                synthInstance = new DosBoxSynth();
            } else if (profile === 'light') {
                const { AdlMidi: LightSynth } = await import('libadlmidi-js/light');
                synthInstance = new LightSynth();
            } else if (profile === 'full') {
                const { AdlMidi: FullSynth } = await import('libadlmidi-js/full');
                synthInstance = new FullSynth();
            } else {
                const { AdlMidi: NukedSynth } = await import('libadlmidi-js/nuked');
                synthInstance = new NukedSynth();
            }

            await synthInstance.init();

            synthInstance.setVolumeRangeModel(6);
            synthInstance.setNumChips(1);
            synthInstance.setSoftPanEnabled(true);

            (window as unknown as { adlMidi: typeof synthInstance }).adlMidi = synthInstance;

            if (synthInstance.node) {
                const nativeCtx = synthInstance.node.context as AudioContext;

                // Boost quiet OPL3 FM output (~2.2x / +6.8 dB) to match Roland SC-55 and MT-32 levels
                const preampGain = nativeCtx.createGain();
                preampGain.gain.value = 2.2;

                const gainNode = nativeCtx.createGain();
                gainNode.gain.value = volumeRef.current;

                try {
                    synthInstance.node.disconnect();
                } catch {
                    // Ignore disconnect errors if the node was not connected
                }

                synthInstance.node.connect(preampGain);
                preampGain.connect(gainNode);
                gainNode.connect(nativeCtx.destination);
                masterGainRef.current = gainNode;
            }

            try {
                const banks = await synthInstance.getEmbeddedBanks();
                const doomBank = banks.find(b =>
                    b.name.toLowerCase().includes('dmx') ||
                    b.name.toLowerCase().includes('bobby prince') ||
                    b.name.toLowerCase().includes('doom')
                );
                const initialBankId = doomBank ? doomBank.id : (banks[0]?.id ?? 0);

                await synthInstance.setBank(initialBankId);
                setSelectedBankId(initialBankId);
            } catch (e) {
                console.warn('Error setting default bank:', e);
            }

            adlMidiRef.current = synthInstance;
            setAdlMidiInstance(synthInstance);
            setActiveProfileState(profile);
            setIsReady(true);
            return synthInstance;
        } catch (err) {
            console.error('Error initializing ADLMIDI profile:', err);
            setIsReady(false);
            return null;
        }
    }, [getAudioContext]);

    const registerJuergenPlayer = useCallback((instance: unknown) => {
        const typedInstance = instance as JuergenPlayerInstance;
        juergenRef.current = typedInstance;
        setJuergenInstance(typedInstance);
        applyJuergenGain(typedInstance, volumeRef.current);
    }, []);

    const updateVolume = useCallback((newVolume: number) => {
        const clamped = Math.max(0, Math.min(1, newVolume));
        volumeRef.current = clamped;
        setPlaybackState(prev => ({ ...prev, volume: clamped }));

        if (masterGainRef.current) {
            masterGainRef.current.gain.value = clamped;
        }

        sc55Synth.setVolume(clamped);
        awe32Synth.setVolume(clamped);
        digitalAudioPlayer.setVolume(clamped);

        applyJuergenGain(juergenRef.current, clamped);
    }, []);

    useEffect(() => {
        let isPolling = false;

        const timer = setInterval(async () => {
            if (isPolling || !playbackState.isPlaying || playbackState.isPaused) return;
            isPolling = true;

            try {
                if (playbackState.activeEngine === 'midi' && adlMidiRef.current) {
                    const state = await adlMidiRef.current.getPlaybackState();
                    setPlaybackState(prev => ({
                        ...prev,
                        currentTime: Math.floor(state.position),
                        duration: state.duration * 1000
                    }));
                    if (state.atEnd) {
                        adlMidiRef.current.stop();
                        setPlaybackState(prev => ({
                            ...prev,
                            activeEngine: null,
                            isPlaying: false,
                            isPaused: false,
                            currentTime: 0
                        }));
                        notifyTrackEnded();
                    }
                } else if ((playbackState.activeEngine === 'juergen' || playbackState.activeEngine === 'vgm') && juergenRef.current) {
                    const player = juergenRef.current;
                    applyJuergenGain(player, volumeRef.current);

                    const currentMs = player.getPlaybackPosition?.() || 0;
                    const totalMs = player.getMaxPlaybackPosition?.() || durationRef.current;
                    const isSingleTrackLoop = repeatModeRef.current && !playAllModeRef.current;
                    const isNativeLoop = isSingleTrackLoop && isNativeLoopChiptune(selectedTrack.url);

                    const displayMs = isNativeLoop && totalMs > 0
                        ? (currentMs % totalMs)
                        : (totalMs > 0 ? Math.min(currentMs, totalMs) : currentMs);

                    setPlaybackState(prev => ({
                        ...prev,
                        currentTime: Math.floor(displayMs / 1000),
                        duration: totalMs
                    }));
                }
            } catch (e) {
                console.warn(e);
            } finally {
                isPolling = false;
            }
        }, 120);

        return () => clearInterval(timer);
    }, [
        playbackState.isPlaying,
        playbackState.isPaused,
        playbackState.activeEngine,
        selectedTrack.url,
        notifyTrackEnded
    ]);

    return (
        <AudioPlayerContext.Provider
            value={{
                audioContext,
                adlMidiInstance,
                juergenInstance,
                isReady,
                activeProfile,
                selectedBankId,
                setSelectedBankId,
                playbackState,
                initAdlMidiEngine,
                registerJuergenPlayer,
                stopAllAudio,
                setPlaybackState,
                updateVolume,
                selectedTrack,
                setSelectedTrack,
                forcedPlay,
                setForcedPlay,
                engineHandoff,
                setEngineHandoff,
                repeatMode,
                setRepeatMode,
                playAllMode,
                setPlayAllMode,
                registerOnTrackEnded,
                notifyTrackEnded,
                registerOnPreviousTrack,
                notifyPreviousTrack,
                registerOnNextTrack,
                notifyNextTrack,
                stereoTapNode,
                registerStereoTap
            }}
        >
            {children}
        </AudioPlayerContext.Provider>
    );
};