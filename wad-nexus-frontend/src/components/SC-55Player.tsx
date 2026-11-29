/**
 * @file SC-55Player.tsx
 * @brief React UI component for the Roland SC-55 Sound Canvas WebAssembly synthesizer in WadNexus.
 */

import React, { useState, useRef, useEffect, useCallback } from 'react';
import { sc55Synth, type SC55RomSetType } from '../services/SC55Synth';
import { useAudioPlayer } from '../hooks/useAudioPlayer';
import { detectMidiMode, type MidiPlaybackMode } from '../services/midiDetector';
import { SC55FrontPanel } from './SC55FrontPanel';
import { sc55RomStorage, type SC55RomInventoryStatus } from '../services/SC55RomStorage';
import { SC55RomDropzone } from './SC55RomDropzone';
import DosProgressBar from './DosProgressBar';
import DosVolumeBar from './DosVolumeBar';
import { DosPlaybackModes } from './DosPlaybackModes';
import './ChiptunePlayer.css';
import './SC-55Player.css';

interface SC55PlayerProps {
    fileUrl: string;
    fallbackTitle?: string;
    forcedPlay?: boolean;
}

export const SC55Player: React.FC<SC55PlayerProps> = ({
    fileUrl,
    fallbackTitle = 'UNTITLED.MID',
    forcedPlay = false
}) => {
    const {
        stopAllAudio,
        playbackState,
        setPlaybackState,
        updateVolume,
        setForcedPlay,
        engineHandoff,
        setEngineHandoff,
        repeatMode,
        playAllMode,
        notifyTrackEnded
    } = useAudioPlayer();

    const [romSet, setRomSet] = useState<SC55RomSetType>(() => {
        if (sc55Synth.isRomLoaded()) {
            return sc55Synth.getCurrentRomSet();
        }
        const saved = localStorage.getItem('wadnexus_sc55_romset');
        return saved === 'mkII' ? 'mkII' : 'mkI';
    });

    const [isEngineReady, setIsEngineReady] = useState<boolean>(false);
    const [isLoadingRom, setIsLoadingRom] = useState<boolean>(true);
    const [romInventory, setRomInventory] = useState<SC55RomInventoryStatus | null>(null);
    const [romBootError, setRomBootError] = useState<string | null>(null);
    const [midiMode, setMidiMode] = useState<MidiPlaybackMode>('ROLAND GS');
    const [lcdStatus, setLcdStatus] = useState<string>('ROLAND SC-55 READY');

    const uiTimerRef = useRef<number | null>(null);
    const lastDisplayedSecondRef = useRef<number>(-1);
    const isMountedRef = useRef<boolean>(true);

    const isSingleTrackLoop = repeatMode && !playAllMode;

    // Synchronize zero-gap single-track loop mode with SC-55 WASM audio renderer
    useEffect(() => {
        sc55Synth.setLoopSingleTrack(isSingleTrackLoop);
    }, [isSingleTrackLoop]);

    const stopUiTimer = useCallback(() => {
        if (uiTimerRef.current) {
            clearInterval(uiTimerRef.current);
            uiTimerRef.current = null;
        }
    }, []);

    const startUiTimer = useCallback(() => {
        stopUiTimer();
        uiTimerRef.current = window.setInterval(() => {
            const sec = Math.floor(sc55Synth.getCurrentTimeSeconds());
            if (sec !== lastDisplayedSecondRef.current) {
                lastDisplayedSecondRef.current = sec;
                setPlaybackState(prev => ({ ...prev, currentTime: sec }));
            }
        }, 250);
    }, [stopUiTimer, setPlaybackState]);

    const stopPlayback = useCallback(() => {
        stopUiTimer();
        sc55Synth.stopAudio();
        sc55Synth.clearSequence();
        sc55Synth.systemReset(1);
        lastDisplayedSecondRef.current = -1;

        setPlaybackState(prev => ({
            ...prev,
            activeEngine: null,
            isPlaying: false,
            isPaused: false,
            currentTime: 0
        }));
    }, [stopUiTimer, setPlaybackState]);

    const loadRomsForSet = useCallback(async (targetRomSet: SC55RomSetType, forceReload = false) => {
        setIsLoadingRom(true);
        setRomBootError(null);

        try {
            const inventory = await sc55RomStorage.getInventoryStatus();
            if (!isMountedRef.current) return;
            setRomInventory(inventory);

            if (!forceReload && sc55Synth.isReadyForSet(targetRomSet)) {
                const rateKhz = (sc55Synth.getNativeSampleRate(targetRomSet) / 1000).toFixed(
                    targetRomSet === 'mkII' ? 3 : 0
                );
                setIsEngineReady(true);
                setLcdStatus(`SC-55 (${targetRomSet} @ ${rateKhz} kHz) READY`);
                return;
            }

            setIsEngineReady(false);
            const loaded = await sc55Synth.loadRoms(targetRomSet);
            if (!isMountedRef.current) return;

            if (!loaded) {
                setIsEngineReady(false);
                setLcdStatus('ROM REQUIRED — DROP .ZIP OR .BIN FILES');
                return;
            }

            const rateKhz = (sc55Synth.getNativeSampleRate(targetRomSet) / 1000).toFixed(
                targetRomSet === 'mkII' ? 3 : 0
            );
            setIsEngineReady(true);
            setLcdStatus(`SC-55 (${targetRomSet} @ ${rateKhz} kHz) READY`);
        } catch (err) {
            const msg = err instanceof Error ? err.message : 'ROM verification failed.';
            console.error('Failed to load SC-55 ROMs:', err);

            setRomBootError(msg);
            setIsEngineReady(false);
            setLcdStatus('ROM LOAD / HASH ERROR');
        } finally {
            if (isMountedRef.current) {
                setIsLoadingRom(false);
            }
        }
    }, []);

    const handleRomsImported = useCallback(async (updated: SC55RomInventoryStatus) => {
        setRomInventory(updated);

        const isSelectedSetReady =
            romSet === 'mkII' ? updated.mkIIReady : updated.v121Ready;

        if (isSelectedSetReady) {
            await loadRomsForSet(romSet, true);
        }
    }, [romSet, loadRomsForSet]);

    const handleClearRoms = useCallback(async () => {
        if (isLoadingRom) return;

        stopPlayback();
        await sc55RomStorage.clearAllRoms();
        await loadRomsForSet(romSet, true);
    }, [isLoadingRom, romSet, loadRomsForSet, stopPlayback]);

    useEffect(() => {
        isMountedRef.current = true;

        const initEngine = async () => {
            setIsLoadingRom(true);
            try {
                await sc55Synth.initialize();
                if (isMountedRef.current) {
                    await loadRomsForSet(romSet);
                }
            } catch (err) {
                console.error('Failed to initialize SC-55 engine:', err);
                if (isMountedRef.current) {
                    setLcdStatus('INIT ERROR');
                    setIsLoadingRom(false);
                }
            }
        };

        void initEngine();

        return () => {
            isMountedRef.current = false;
            stopUiTimer();
            sc55Synth.setOnEnded(null);
            sc55Synth.stopAudio();
            sc55Synth.clearSequence();
            setPlaybackState(prev =>
                prev.activeEngine === 'sc55'
                    ? { ...prev, activeEngine: null, isPlaying: false, isPaused: false, currentTime: 0 }
                    : prev
            );
        };
    }, []); // eslint-disable-line react-hooks/exhaustive-deps

    const handleRomSetChange = useCallback(async (newRomSet: SC55RomSetType) => {
        if (romSet === newRomSet && isEngineReady) return;
        localStorage.setItem('wadnexus_sc55_romset', newRomSet);
        setRomSet(newRomSet);
        stopPlayback();
        await loadRomsForSet(newRomSet);
    }, [romSet, isEngineReady, stopPlayback, loadRomsForSet]);

    useEffect(() => {
        const handleStopAll = (e: Event) => {
            const customEvent = e as CustomEvent<{ source?: string }>;
            if (customEvent.detail?.source !== 'sc55') {
                stopPlayback();
            }
        };

        window.addEventListener('wadnexus-stop-all-audio', handleStopAll);
        return () => {
            window.removeEventListener('wadnexus-stop-all-audio', handleStopAll);
        };
    }, [stopPlayback]);

    useEffect(() => {
        sc55Synth.setVolume(playbackState.volume);
    }, [playbackState.volume]);

    const handleSeek = useCallback((targetSeconds: number) => {
        if (!isEngineReady) return;

        sc55Synth.seek(targetSeconds);
        const sec = Math.floor(targetSeconds);
        lastDisplayedSecondRef.current = sec;

        setPlaybackState(prev => ({
            ...prev,
            currentTime: sec
        }));
    }, [isEngineReady, setPlaybackState]);

    const handlePause = useCallback(() => {
        stopUiTimer();
        sc55Synth.stopAudio();

        setPlaybackState(prev => ({
            ...prev,
            isPlaying: false,
            isPaused: true
        }));
    }, [stopUiTimer, setPlaybackState]);

    const handleResume = useCallback(() => {
        if (!isEngineReady) return;

        sc55Synth.startAudio();
        startUiTimer();

        setPlaybackState(prev => ({
            ...prev,
            isPlaying: true,
            isPaused: false
        }));
    }, [isEngineReady, startUiTimer, setPlaybackState]);

    const startPlayback = useCallback(async (initialSeekSeconds = 0, startPaused = false) => {
        if (!isEngineReady || isLoadingRom) return;

        stopUiTimer();
        sc55Synth.stopAudio();
        stopAllAudio('sc55');

        try {
            const response = await fetch(fileUrl);
            const arrayBuffer = await response.arrayBuffer();
            if (!isMountedRef.current) return;

            const detectedMode = detectMidiMode(arrayBuffer);
            setMidiMode(detectedMode);

            const { duration, title } = sc55Synth.loadMidiBuffer(arrayBuffer, fallbackTitle);
            sc55Synth.setLoopSingleTrack(isSingleTrackLoop);

            if (initialSeekSeconds > 0) {
                sc55Synth.seek(initialSeekSeconds);
            }

            const startSec = Math.floor(initialSeekSeconds);
            lastDisplayedSecondRef.current = startSec;

            sc55Synth.setOnEnded(() => {
                stopPlayback();
                notifyTrackEnded();
            });

            setPlaybackState(prev => ({
                ...prev,
                activeEngine: 'sc55',
                isPlaying: !startPaused,
                isPaused: startPaused,
                currentTime: startSec,
                duration,
                metaInfo: { title, author: detectedMode }
            }));

            if (!startPaused) {
                sc55Synth.startAudio();
                startUiTimer();
            }
        } catch (err) {
            console.error('Error starting SC-55 MIDI playback:', err);
        }
    }, [
        isEngineReady,
        isLoadingRom,
        fileUrl,
        fallbackTitle,
        isSingleTrackLoop,
        stopUiTimer,
        stopAllAudio,
        setPlaybackState,
        startUiTimer,
        stopPlayback,
        notifyTrackEnded
    ]);

    useEffect(() => {
        if (!engineHandoff || isLoadingRom) return;

        const timer = window.setTimeout(() => {
            const { seekSeconds, autoPlay } = engineHandoff;
            setEngineHandoff(null);

            if (isEngineReady) {
                void startPlayback(seekSeconds, !autoPlay);
            }
        }, 0);

        return () => clearTimeout(timer);
    }, [engineHandoff, isLoadingRom, isEngineReady, setEngineHandoff, startPlayback]);

    useEffect(() => {
        if (forcedPlay && isEngineReady && !isLoadingRom) {
            const timer = setTimeout(() => {
                void startPlayback(0, false);
                setForcedPlay(false);
            }, 80);
            return () => clearTimeout(timer);
        }
    }, [fileUrl, forcedPlay, isEngineReady, isLoadingRom, startPlayback, setForcedPlay]);

    const isThisActive = playbackState.activeEngine === 'sc55';

    return (
        <div className="dos-player-card">
            <div className="dos-border">
                <div className="dos-header-title">Roland SC-55 Sound Canvas (WASM)</div>

                <div className="dos-screen">
                    <div className="dos-row">
                        <span className="dos-label">ROMSET:</span>
                        <span className="dos-value">
                            <button
                                className={`dos-btn ${romSet === 'mkI' ? 'text-green' : ''}`}
                                onClick={() => void handleRomSetChange('mkI')}
                                disabled={isLoadingRom}
                            >
                                [ v1.21 (32 kHz) ]
                            </button>
                            <button
                                className={`dos-btn ${romSet === 'mkII' ? 'text-green' : ''}`}
                                onClick={() => void handleRomSetChange('mkII')}
                                disabled={isLoadingRom}
                                style={{ marginLeft: '8px' }}
                            >
                                [ mkII (33.075 kHz) ]
                            </button>
                            {romInventory && romInventory.storedFiles.size > 0 && (
                                <button
                                    type="button"
                                    className="dos-rom-clear-btn"
                                    onClick={() => void handleClearRoms()}
                                    disabled={isLoadingRom}
                                    title="Remove cached ROM files from browser IndexedDB"
                                >
                                    [ CLEAR ROMS ]
                                </button>
                            )}
                        </span>
                    </div>

                    <div className="dos-row">
                        <span className="dos-label">TITLE:</span>
                        <span className="dos-value text-green">
                            {isThisActive ? playbackState.metaInfo.title : fallbackTitle}
                        </span>
                    </div>

                    <div className="dos-row">
                        <span className="dos-label">MODE:</span>
                        <span className="dos-value text-yellow">{midiMode}</span>
                    </div>

                    <div className="dos-row">
                        <span className="dos-label">STATUS:</span>
                        <span className={`dos-value ${isThisActive && playbackState.isPlaying ? 'text-blink' : ''}`}>
                            {isLoadingRom
                                ? 'LOADING ROMS...'
                                : isThisActive && playbackState.isPlaying
                                    ? `PLAYING ROLAND SC-55 GS (${romSet === 'mkII' ? '33.075 kHz' : '32 kHz'})`
                                    : isThisActive && playbackState.isPaused
                                        ? 'PAUSED'
                                        : lcdStatus}
                        </span>
                    </div>
                </div>

                {!isLoadingRom && !isEngineReady ? (
                    <SC55RomDropzone
                        activeRomSet={romSet}
                        inventory={romInventory}
                        externalError={romBootError}
                        onRomsImported={handleRomsImported}
                    />
                ) : (
                    <SC55FrontPanel
                        isEngineReady={isEngineReady}
                        isLoadingRom={isLoadingRom}
                        romSet={romSet}
                        isPlaying={isThisActive && playbackState.isPlaying}
                        currentTime={isThisActive ? playbackState.currentTime : 0}
                        volume={playbackState.volume}
                        onVolumeChange={updateVolume}
                    />
                )}

                <DosProgressBar
                    currentTime={isThisActive ? playbackState.currentTime : 0}
                    duration={isThisActive ? playbackState.duration : 0}
                    isPlaying={isThisActive && playbackState.isPlaying}
                    onSeek={handleSeek}
                />

                <div className="dos-player-footer">
                    <div className="dos-controls" style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
                        <div>
                            {!isThisActive || (!playbackState.isPlaying && !playbackState.isPaused) ? (
                                <button
                                    className="dos-btn"
                                    onClick={() => void startPlayback(0, false)}
                                    disabled={!isEngineReady || isLoadingRom}
                                >
                                    [ PLAY SC-55 ]
                                </button>
                            ) : null}

                            {isThisActive && playbackState.isPlaying ? (
                                <button className="dos-btn text-yellow" onClick={handlePause}>
                                    [ PAUSE ]
                                </button>
                            ) : null}

                            {isThisActive && playbackState.isPaused ? (
                                <button className="dos-btn text-green" onClick={handleResume}>
                                    [ RESUME ]
                                </button>
                            ) : null}

                            <button className="dos-btn text-red" onClick={stopPlayback}>
                                [ STOP ]
                            </button>
                        </div>

                        <DosPlaybackModes />
                    </div>

                    <DosVolumeBar volume={playbackState.volume} onVolumeChange={updateVolume} />
                </div>
            </div>
        </div>
    );
};