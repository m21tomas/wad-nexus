import { useEffect, useRef, useCallback } from 'react';
import './ChiptunePlayer.css';
import DosProgressBar from '../player/DosProgressBar';
import DosVolumeBar from '../player/DosVolumeBar';
import { DosPlaybackModes } from '../player/DosPlaybackModes';
import { WinampTransportControls } from '../player/WinampTransportControls';
import { extractAudioMetadata } from '../../services/metadataParser';
import { useAudioPlayer } from '../../hooks/useAudioPlayer';
import { StereoMonoIndicator } from '../player/StereoMonoIndicator';

interface ChiptunePlayerProps {
    fileUrl: string;
    fallbackTitle: string;
    forcedPlay?: boolean;
}

interface AdPlugModuleWithOptions {
    Module?: {
        notReady?: boolean;
        ccall?: (
            ident: string,
            returnType: string,
            argTypes: string[],
            args: unknown[]
        ) => number;
    };
    _assertSyncNodeReadiness?: () => void;
}

interface RawScriptNodePlayer {
    setVolume?: (vol: number) => void;
    _gainNode?: GainNode;
    _node?: AudioNode;
}

function isNativeLoopChiptune(url: string): boolean {
    const cleanPath = url.split('?')[0].split('#')[0].toLowerCase();
    return cleanPath.endsWith('.vgm') || cleanPath.endsWith('.vgz');
}

function applyAdPlugVolume(instance: unknown, volume: number): void {
    if (!instance) return;
    const clamped = Math.max(0, Math.min(1, volume));
    const player = instance as RawScriptNodePlayer;

    if (typeof player.setVolume === 'function') {
        player.setVolume(clamped);
    }
    if (player._gainNode?.gain) {
        player._gainNode.gain.value = clamped;
    }
}

export default function ChiptunePlayer({ fileUrl, fallbackTitle, forcedPlay = false }: ChiptunePlayerProps) {
    const {
        registerJuergenPlayer,
        stopAllAudio,
        playbackState,
        setPlaybackState,
        updateVolume,
        selectedTrack,
        setForcedPlay,
        repeatMode,
        playAllMode,
        notifyTrackEnded,
        notifyPreviousTrack,
        notifyNextTrack,
        registerStereoTap
    } = useAudioPlayer();

    const isEngineReady = Boolean(window.ScriptNodePlayer && window.backend_AdPlug);
    const isSingleTrackLoop = repeatMode && !playAllMode;
    const useEndlessCxx = isSingleTrackLoop && isNativeLoopChiptune(fileUrl);
    const isThisActive = playbackState.activeEngine === 'juergen' || playbackState.activeEngine === 'vgm';

    const fileUrlRef = useRef(fileUrl);
    useEffect(() => {
        fileUrlRef.current = fileUrl;
    }, [fileUrl]);

    const selectedTrackRef = useRef(selectedTrack);
    useEffect(() => {
        selectedTrackRef.current = selectedTrack;
    }, [selectedTrack]);

    const volumeRef = useRef(playbackState.volume);
    useEffect(() => {
        volumeRef.current = playbackState.volume;
    }, [playbackState.volume]);

    const isSingleTrackLoopRef = useRef(isSingleTrackLoop);
    useEffect(() => {
        isSingleTrackLoopRef.current = isSingleTrackLoop;
    }, [isSingleTrackLoop]);

    const useEndlessCxxRef = useRef(useEndlessCxx);
    useEffect(() => {
        useEndlessCxxRef.current = useEndlessCxx;
    }, [useEndlessCxx]);

    const startPlaybackRef = useRef<(forcePlay?: boolean) => void>(() => { });
    const moduleWaitTimerRef = useRef<number | null>(null);

    const clearModuleWaitTimer = useCallback(() => {
        if (moduleWaitTimerRef.current !== null) {
            window.clearInterval(moduleWaitTimerRef.current);
            moduleWaitTimerRef.current = null;
        }
    }, []);

    // Keep ScriptNodePlayer GainNode synchronized whenever volume or active playback state changes
    useEffect(() => {
        if (!isThisActive) return;
        const playerInstance = window.ScriptNodePlayer?.getInstance();
        applyAdPlugVolume(playerInstance, playbackState.volume);
    }, [isThisActive, playbackState.isPlaying, playbackState.volume]);

    // Update C++ AdPlug endless loop flag live if checkboxes change mid-playback
    useEffect(() => {
        if (!isThisActive || !playbackState.isPlaying) return;

        const backend = window.backend_AdPlug as unknown as AdPlugModuleWithOptions;
        try {
            backend?.Module?.ccall?.(
                'emu_set_options',
                'number',
                ['number', 'number'],
                [useEndlessCxx ? 1 : 0, 1]
            );
        } catch (e) {
            console.warn('Error updating AdPlug endless option:', e);
        }
    }, [isThisActive, playbackState.isPlaying, useEndlessCxx]);

    const stopPlayback = useCallback(() => {
        clearModuleWaitTimer();
        const playerInstance = window.ScriptNodePlayer?.getInstance();

        if (playerInstance) {
            try {
                playerInstance.pause();
                const rawInstance = playerInstance as unknown as RawScriptNodePlayer;

                if (rawInstance._gainNode && rawInstance._gainNode.gain) {
                    rawInstance._gainNode.gain.value = 0;
                    rawInstance._gainNode.disconnect();
                }

                if (rawInstance._node) {
                    rawInstance._node.disconnect();
                }
            } catch (e) {
                console.warn('Error disconnecting GainNode:', e);
            }
        }

        setPlaybackState(prev => ({
            ...prev,
            activeEngine: null,
            isPlaying: false,
            isPaused: false,
            currentTime: 0
        }));
    }, [clearModuleWaitTimer, setPlaybackState]);

    // Cleanly stop audio if the user switches to another synth component
    useEffect(() => {
        return () => {
            clearModuleWaitTimer();
            const playerInstance = window.ScriptNodePlayer?.getInstance();
            if (playerInstance) {
                try {
                    playerInstance.pause();
                    const rawInstance = playerInstance as unknown as RawScriptNodePlayer;
                    if (rawInstance._gainNode?.gain) {
                        rawInstance._gainNode.gain.value = 0;
                        rawInstance._gainNode.disconnect();
                    }
                    if (rawInstance._node) {
                        rawInstance._node.disconnect();
                    }
                } catch {
                    // Ignore teardown errors
                }
            }
            setPlaybackState(prev =>
                (prev.activeEngine === 'juergen' || prev.activeEngine === 'vgm')
                    ? { ...prev, activeEngine: null, isPlaying: false, isPaused: false, currentTime: 0 }
                    : prev
            );
        };
    }, [clearModuleWaitTimer, setPlaybackState]);

    const startPlayback = useCallback((forcePlay: boolean = false) => {
        if (!forcePlay && (playbackState.isPlaying || !isEngineReady)) return;

        clearModuleWaitTimer();
        stopAllAudio('juergen');

        const backend = window.backend_AdPlug as unknown as AdPlugModuleWithOptions;
        if (!backend) {
            console.error('backend_AdPlug is not loaded');
            return;
        }

        if (typeof backend._assertSyncNodeReadiness !== 'function') {
            backend._assertSyncNodeReadiness = function () { };
        }

        window.ScriptNodePlayer._setGlobalWebAudioCtx();
        try {
            const audioCtx = typeof window.ScriptNodePlayer?.getWebAudioContext === 'function'
                ? window.ScriptNodePlayer.getWebAudioContext()
                : null;

            if (audioCtx && audioCtx.state === 'suspended') {
                void audioCtx.resume();
            }
        } catch (e) {
            console.warn('Error resuming ScriptNodePlayer AudioContext:', e);
        }

        const bootPlayerInstance = () => {
            const adapter = new AdPlugBackendAdapter();
            const currentUrlToPlay = fileUrlRef.current;
            let loadedOnce = false;

            const triggerLoad = () => {
                if (loadedOnce) return;
                loadedOnce = true;

                window.setTimeout(() => {
                    const activeInstance = window.ScriptNodePlayer.getInstance();
                    if (!activeInstance) {
                        console.error('ScriptNodePlayer.getInstance() is still null after PlayerImpl init');
                        return;
                    }

                    registerJuergenPlayer(activeInstance);

                    activeInstance.loadMusicFromURL(
                        currentUrlToPlay,
                        { track: 0, endless: useEndlessCxxRef.current },
                        undefined,
                        (failFile: string) => {
                            console.error('Failed to load via loadMusicFromURL:', failFile);
                            setPlaybackState(prev => ({ ...prev, isPlaying: false }));
                        },
                        undefined,
                        () => {
                            const maxTime = activeInstance.getMaxPlaybackPosition();

                            try {
                                const ctx = window.ScriptNodePlayer?.getWebAudioContext?.();
                                if (ctx && ctx.state === 'suspended') {
                                    void ctx.resume();
                                }
                            } catch {
                                // Ignore resume errors
                            }

                            activeInstance.play();
                            applyAdPlugVolume(activeInstance, volumeRef.current);
                            const rawInstance = activeInstance as unknown as RawScriptNodePlayer;
                            registerStereoTap(rawInstance._gainNode ?? rawInstance._node ?? null);

                            let wasmTitle = '';
                            let wasmAuthor = '';

                            if (activeInstance._backendAdapter) {
                                const info = activeInstance._backendAdapter.getSongInfoMeta();
                                wasmTitle = typeof info.title === 'string' ? info.title.trim() : '';
                                wasmAuthor = typeof info.author === 'string' ? info.author.trim() : '';
                            }

                            const title = fallbackTitle || wasmTitle;
                            const author = selectedTrackRef.current?.composer || wasmAuthor;

                            const cleanUrl = currentUrlToPlay.split('?')[0].toLowerCase();
                            const detectedFormat = cleanUrl.endsWith('.vgm') || cleanUrl.endsWith('.vgz')
                                ? 'VGM (OPL3)'
                                : cleanUrl.endsWith('.dro')
                                    ? 'DOSBox DRO'
                                    : 'AdLib / OPL';

                            setPlaybackState(prev => ({
                                ...prev,
                                activeEngine: 'juergen',
                                isPlaying: true,
                                isPaused: false,
                                duration: maxTime,
                                metaInfo: { title, author, format: detectedFormat }
                            }));

                            // Also inspect binary header (e.g., uncompressed VGM GD3 tags) if author is still empty
                            if (!author) {
                                void fetch(currentUrlToPlay)
                                    .then(res => res.arrayBuffer())
                                    .then(buf => {
                                        const parsed = extractAudioMetadata(buf, { title, author });
                                        if (parsed.author) {
                                            setPlaybackState(prev =>
                                                prev.activeEngine === 'juergen'
                                                    ? {
                                                        ...prev,
                                                        metaInfo: {
                                                            ...prev.metaInfo,
                                                            author: parsed.author,
                                                            format: parsed.format || prev.metaInfo.format
                                                        }
                                                    }
                                                    : prev
                                            );
                                        }
                                    })
                                    .catch(() => {
                                        // Ignore optional header inspection errors
                                    });
                            }
                        }
                    );
                }, 0);
            };

            window.ScriptNodePlayer.createInstance(
                adapter,
                '',
                [],
                false,
                triggerLoad,
                () => { },
                () => {
                    if (isSingleTrackLoopRef.current) {
                        startPlaybackRef.current(true);
                        return;
                    }

                    setPlaybackState(prev => ({
                        ...prev,
                        activeEngine: null,
                        isPlaying: false,
                        isPaused: false,
                        currentTime: 0
                    }));
                    notifyTrackEnded();
                },
                undefined,
                undefined,
                undefined as unknown as number
            );
        };

        if (backend.Module?.notReady) {
            let attempts = 0;
            moduleWaitTimerRef.current = window.setInterval(() => {
                attempts += 1;
                if (!backend.Module?.notReady) {
                    clearModuleWaitTimer();
                    bootPlayerInstance();
                } else if (attempts > 150) {
                    clearModuleWaitTimer();
                    console.error('Timed out waiting for backend_AdPlug.Module WASM runtime');
                }
            }, 30);
        } else {
            bootPlayerInstance();
        }
    }, [
        playbackState.isPlaying,
        isEngineReady,
        clearModuleWaitTimer,
        stopAllAudio,
        registerJuergenPlayer,
        setPlaybackState,
        fallbackTitle,
        notifyTrackEnded,
        registerStereoTap
    ]);

    useEffect(() => {
        startPlaybackRef.current = startPlayback;
    }, [startPlayback]);

    useEffect(() => {
        if (forcedPlay && isEngineReady) {
            const timer = setTimeout(() => {
                stopPlayback();
                startPlayback(true);
                setForcedPlay(false);
            }, 80);

            return () => clearTimeout(timer);
        }
    }, [fileUrl, forcedPlay, isEngineReady, startPlayback, stopPlayback, setForcedPlay]);

    function togglePause() {
        const playerInstance = window.ScriptNodePlayer.getInstance();
        if (!playerInstance || !playbackState.isPlaying) return;

        if (!playbackState.isPaused) {
            playerInstance.pause();
            setPlaybackState(prev => ({ ...prev, isPaused: true }));
        } else {
            try {
                const ctx = window.ScriptNodePlayer?.getWebAudioContext?.();
                if (ctx && ctx.state === 'suspended') {
                    void ctx.resume();
                }
            } catch {
                // Ignore resume errors
            }
            playerInstance.resume();
            applyAdPlugVolume(playerInstance, volumeRef.current);
            setPlaybackState(prev => ({ ...prev, isPaused: false }));
        }
    }

    const formatTime = (secs: number) => {
        const minutes = Math.floor(secs / 60);
        const remainingSeconds = secs % 60;
        return `${minutes}:${remainingSeconds < 10 ? '0' : ''}${remainingSeconds}`;
    };

    const displayTitle = isThisActive
        ? playbackState.metaInfo.title
        : fallbackTitle;

    const displayAuthor = isThisActive
        ? playbackState.metaInfo.author
        : (selectedTrack?.composer || '');

    return (
        <div className="dos-player-card">
            <div className="dos-border">
                <div className="dos-header-title">webAdPlug OPL3 Engine v2.0</div>

                <div className="dos-screen">
                    {displayTitle && (
                        <div className="dos-row">
                            <span className="dos-label">TITLE:</span>
                            <span className="dos-value text-green">{displayTitle}</span>
                        </div>
                    )}

                    {displayAuthor && (
                        <div className="dos-row">
                            <span className="dos-label">AUTHOR:</span>
                            <span className="dos-value text-cyan">{displayAuthor}</span>
                        </div>
                    )}

                    <div className="dos-row">
                        <span className="dos-label">TIME:</span>
                        <span className="dos-value text-yellow">
                            {formatTime(isThisActive ? playbackState.currentTime : 0)}
                            {isThisActive && playbackState.metaInfo.format ? ` (${playbackState.metaInfo.format})` : ''}
                        </span>
                    </div>

                    <div className="dos-row">
                        <span className="dos-label">STATUS:</span>
                        <span className={`dos-value ${isThisActive && playbackState.isPlaying && !playbackState.isPaused ? 'text-blink' : ''}`}>
                            {!isEngineReady
                                ? 'LOADING OPL3 CORE...'
                                : isThisActive && playbackState.isPlaying
                                    ? playbackState.isPaused ? 'PAUSED' : 'REALTIME FM SYNTHESIS (WOODYOPL)'
                                    : 'STOPPED'}
                        </span>
                    </div>
                </div>

                <DosProgressBar
                    currentTime={isThisActive ? playbackState.currentTime : 0}
                    duration={isThisActive ? playbackState.duration : 0}
                    isPlaying={isThisActive && playbackState.isPlaying}
                    onSeek={(targetSeconds) => {
                        const playerInstance = window.ScriptNodePlayer.getInstance();
                        if (playerInstance) {
                            playerInstance.seekPlaybackPosition(targetSeconds * 1000);
                            setPlaybackState(prev => ({ ...prev, currentTime: targetSeconds }));
                        }
                    }}
                />

                <div className="dos-player-footer">
                    <div className="dos-controls" style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
                        <WinampTransportControls
                            isPlaying={isThisActive && playbackState.isPlaying && !playbackState.isPaused}
                            isPaused={isThisActive && playbackState.isPaused}
                            disabled={!isEngineReady}
                            onPrevious={notifyPreviousTrack}
                            onPlay={() => {
                                if (isThisActive && playbackState.isPaused) {
                                    togglePause();
                                } else {
                                    startPlayback(false);
                                }
                            }}
                            onPause={togglePause}
                            onStop={stopPlayback}
                            onNext={notifyNextTrack}
                        />
                        <div className="winamp-modes-column">
                            <StereoMonoIndicator variant="plain" />
                            <DosPlaybackModes />
                        </div>
                    </div>

                    <DosVolumeBar
                        volume={playbackState.volume}
                        onVolumeChange={updateVolume}
                    />
                </div>
            </div>
        </div>
    );
}