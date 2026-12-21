/**
 * @file SC-55Player.tsx
 * @brief React UI component for the Roland SC-55 Sound Canvas WebAssembly synthesizer in WadNexus.
 */

import React, { useState, useRef, useEffect, useCallback } from 'react';
import { sc55Synth, type SC55RomSetType } from '../../services/synths/SC55Synth';
import { useAudioPlayer } from '../../hooks/useAudioPlayer';
import { useGlobalXmiSettings, getGlobalMuteXmiTriggers } from '../../hooks/useGlobalXmiSettings';
import { detectMidiMode, type MidiPlaybackMode } from '../../services/midiDetector';
import { SC55FrontPanel } from './SC55FrontPanel';
import { sc55RomStorage, type SC55RomInventoryStatus } from '../../services/storage/SC55RomStorage';
import { SC55RomDropzone } from './SC55RomDropzone';
import DosProgressBar from '../player/DosProgressBar';
import DosVolumeBar from '../player/DosVolumeBar';
import { DosPlaybackModes } from '../player/DosPlaybackModes';
import { extractAudioMetadata, type ExtractedTrackMetadata } from '../../services/metadataParser';
import { WinampTransportControls } from '../player/WinampTransportControls';
import { StereoMonoIndicator } from '../player/StereoMonoIndicator';
import { RiffMetadataRows } from '../player/RiffMetadataRows';
import type { CatalogTrack } from '../../data/musicCatalog';
import '../opl3/ChiptunePlayer.css';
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
        selectedTrack,
        setForcedPlay,
        engineHandoff,
        setEngineHandoff,
        repeatMode,
        playAllMode,
        notifyTrackEnded,
        notifyPreviousTrack,
        notifyNextTrack,
        registerStereoTap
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

    const [loadedMeta, setLoadedMeta] = useState<{ url: string; meta: ExtractedTrackMetadata } | null>(null);
    const rawBufferCacheRef = useRef<{ url: string; buffer: ArrayBuffer } | null>(null);
    const { muteXmiTriggers, setMuteXmiTriggers } = useGlobalXmiSettings();
    const [xmiState, setXmiState] = useState<{
        url: string;
        sequenceCount: number;
        sequenceIndex: number;
        sequenceTitle: string;
        hasXmiTriggers: boolean;
    } | null>(null);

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

    const handleSeek = useCallback((targetSeconds: number, forceReset = false) => {
        if (!isEngineReady) return;

        sc55Synth.seek(targetSeconds, forceReset);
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

    const startPlayback = useCallback(async (
        initialSeekSeconds = 0,
        startPaused = false,
        overrideXmi?: { sequenceIndex?: number; muteXmiTriggers?: boolean }
    ) => {
        if (!isEngineReady || isLoadingRom) return;

        stopUiTimer();
        sc55Synth.stopAudio();
        stopAllAudio('sc55');

        try {
            let arrayBuffer: ArrayBuffer;
            if (rawBufferCacheRef.current?.url === fileUrl) {
                arrayBuffer = rawBufferCacheRef.current.buffer;
            } else {
                const response = await fetch(fileUrl);
                arrayBuffer = await response.arrayBuffer();
                if (!isMountedRef.current) return;
                rawBufferCacheRef.current = { url: fileUrl, buffer: arrayBuffer };
            }

            const currentXmi = xmiState?.url === fileUrl ? xmiState : null;
            const targetSeqIndex = overrideXmi?.sequenceIndex ?? currentXmi?.sequenceIndex ?? 0;
            const targetMuteTriggers = overrideXmi?.muteXmiTriggers ?? getGlobalMuteXmiTriggers();

            const detectedMode = detectMidiMode(arrayBuffer);
            setMidiMode(detectedMode);

            const { duration, containerInfo } = sc55Synth.loadMidiBuffer(arrayBuffer, fallbackTitle, {
                xmiSequenceIndex: targetSeqIndex,
                muteXmiTriggers: targetMuteTriggers
            });
            sc55Synth.setLoopSingleTrack(isSingleTrackLoop);

            if (containerInfo.sourceFormat === 'XMI') {
                setXmiState({
                    url: fileUrl,
                    sequenceCount: containerInfo.sequenceCount,
                    sequenceIndex: containerInfo.sequenceIndex,
                    sequenceTitle: containerInfo.sequenceTitle,
                    hasXmiTriggers: containerInfo.hasXmiTriggers
                });
            } else {
                setXmiState(null);
            }

            const preferredTitle =
                containerInfo.sourceFormat === 'XMI' && containerInfo.sequenceTitle
                    ? containerInfo.sequenceTitle
                    : fallbackTitle;

            const meta = extractAudioMetadata(arrayBuffer, {
                title: preferredTitle,
                author: selectedTrack?.composer
            });

            setLoadedMeta({ url: fileUrl, meta });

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
                metaInfo: {
                    title: meta.title,
                    author: meta.author,
                    format: meta.format,
                    bpm: meta.bpm
                }
            }));

            registerStereoTap(sc55Synth.getOutputNode());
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
        selectedTrack,
        isSingleTrackLoop,
        stopUiTimer,
        stopAllAudio,
        setPlaybackState,
        startUiTimer,
        stopPlayback,
        notifyTrackEnded,
        registerStereoTap,
        xmiState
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

    const handleResetPanel = useCallback(() => {
        sc55Synth.resetSavedPanelState();
        if (isThisActive && (playbackState.isPlaying || playbackState.isPaused)) {
            handleSeek(sc55Synth.getCurrentTimeSeconds(), true);
        } else {
            sc55Synth.systemReset(1);
        }
    }, [isThisActive, playbackState.isPlaying, playbackState.isPaused, handleSeek]);

    const displayTitle = isThisActive
        ? playbackState.metaInfo.title
        : fallbackTitle;

    const displayAuthor = isThisActive
        ? playbackState.metaInfo.author
        : (selectedTrack?.composer || '');

    const techParts: string[] = [];
    if (isThisActive && playbackState.metaInfo.format) {
        techParts.push(playbackState.metaInfo.format);
    }
    if (isThisActive && playbackState.metaInfo.bpm) {
        techParts.push(`${playbackState.metaInfo.bpm} BPM`);
    }
    const displayInfo = techParts.join(' | ');

    const trackMeta = loadedMeta?.url === fileUrl ? loadedMeta.meta : null;
    const catalogTrack = selectedTrack as CatalogTrack | undefined;
    const activeCopyrights =
        isThisActive && trackMeta?.copyrights?.length
            ? trackMeta.copyrights
            : catalogTrack?.copyrights;
    const activeComments =
        isThisActive && trackMeta?.comments?.length
            ? trackMeta.comments
            : catalogTrack?.comments;

    const activeXmi = xmiState?.url === fileUrl ? xmiState : null;

    const handleXmiSequenceChange = useCallback((newIndex: number) => {
        const keepPaused = playbackState.activeEngine === 'sc55' && playbackState.isPaused;
        void startPlayback(0, keepPaused, { sequenceIndex: newIndex });
    }, [playbackState.activeEngine, playbackState.isPaused, startPlayback]);

    const handleToggleXmiTriggers = useCallback(() => {
        const nextMute = !muteXmiTriggers;
        setMuteXmiTriggers(nextMute);

        if (playbackState.activeEngine === 'sc55' && (playbackState.isPlaying || playbackState.isPaused)) {
            const currentPos = sc55Synth.getCurrentTimeSeconds();
            void startPlayback(currentPos, playbackState.isPaused, { muteXmiTriggers: nextMute });
        }
    }, [
        muteXmiTriggers,
        setMuteXmiTriggers,
        playbackState.activeEngine,
        playbackState.isPlaying,
        playbackState.isPaused,
        startPlayback
    ]);

    return (
        <div className="dos-player-card">
            <div className="dos-border">
                <div className="dos-header-title">Roland SC-55 Sound Canvas (WASM)</div>

                <div className="dos-screen">
                    <div className="dos-row">
                        <span className="dos-label">ROMSET:</span>
                        <div className="winamp-romset-row">
                            <div className="winamp-radio-group" role="radiogroup" aria-label="SC-55 ROM Set">
                                <label
                                    className={`winamp-toggle-btn winamp-radio-btn ${romSet === 'mkI' ? 'is-checked' : ''} ${isLoadingRom ? 'is-disabled' : ''}`}
                                >
                                    <input
                                        type="radio"
                                        name="sc55-romset"
                                        className="dos-checkbox-input"
                                        checked={romSet === 'mkI'}
                                        disabled={isLoadingRom}
                                        onChange={() => void handleRomSetChange('mkI')}
                                    />
                                    <span className="winamp-toggle-led" aria-hidden="true" />
                                    <span className="winamp-toggle-text">MK I</span>
                                </label>

                                <label
                                    className={`winamp-toggle-btn winamp-radio-btn ${romSet === 'mkII' ? 'is-checked' : ''} ${isLoadingRom ? 'is-disabled' : ''}`}
                                >
                                    <input
                                        type="radio"
                                        name="sc55-romset"
                                        className="dos-checkbox-input"
                                        checked={romSet === 'mkII'}
                                        disabled={isLoadingRom}
                                        onChange={() => void handleRomSetChange('mkII')}
                                    />
                                    <span className="winamp-toggle-led" aria-hidden="true" />
                                    <span className="winamp-toggle-text">MK II</span>
                                </label>
                            </div>

                            <div
                                className="winamp-samplerate-box"
                                title={`Native DAC Sample Rate: ${romSet === 'mkII' ? '33,075 Hz' : '32,000 Hz'}`}
                            >
                                <span className="winamp-lcd-digits">
                                    {romSet === 'mkII' ? '33' : '32'}
                                </span>
                                <span className="winamp-lcd-unit">kHz</span>
                            </div>

                            <StereoMonoIndicator />

                            {romInventory && romInventory.storedFiles.size > 0 && (
                                <button
                                    type="button"
                                    className="winamp-clear-roms-btn"
                                    onClick={() => void handleClearRoms()}
                                    disabled={isLoadingRom}
                                    title="Remove cached ROM files from browser IndexedDB"
                                >
                                    <span className="winamp-clear-roms-dot" aria-hidden="true" />
                                    <span>CLEAR ROMS</span>
                                </button>
                            )}
                        </div>
                    </div>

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

                    <RiffMetadataRows
                        riffInfo={catalogTrack?.riffInfo}
                        copyrights={activeCopyrights}
                        comments={activeComments}
                        displayTitle={displayTitle}
                        displayAuthor={displayAuthor}
                    />

                    <div className="dos-row">
                        <span className="dos-label">MODE:</span>
                        <span className="dos-value text-yellow">
                            {midiMode}{displayInfo ? ` (${displayInfo})` : ''}
                        </span>
                    </div>

                    <div className="dos-row">
                        <span className="dos-label">STATUS:</span>
                        <span className={`dos-value ${isThisActive && playbackState.isPlaying ? 'text-blink' : ''}`}>
                            {isLoadingRom
                                ? 'LOADING ROMS...'
                                : isThisActive && playbackState.isPlaying
                                    ? `PLAYING ROLAND SC-55 GS ${romSet === 'mkII' ? '33075 Hz' : '32 kHz'}`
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
                        onResetPanel={handleResetPanel}
                        xmiSequenceCount={activeXmi?.sequenceCount ?? 1}
                        xmiSequenceIndex={activeXmi?.sequenceIndex ?? 0}
                        xmiSequenceTitle={activeXmi?.sequenceTitle ?? ''}
                        hasXmiTriggers={activeXmi?.hasXmiTriggers ?? false}
                        muteXmiTriggers={muteXmiTriggers}
                        onXmiSequenceChange={handleXmiSequenceChange}
                        onToggleXmiTriggers={handleToggleXmiTriggers}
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
                        <WinampTransportControls
                            isPlaying={isThisActive && playbackState.isPlaying}
                            isPaused={isThisActive && playbackState.isPaused}
                            disabled={!isEngineReady || isLoadingRom}
                            onPrevious={notifyPreviousTrack}
                            onPlay={() => {
                                if (isThisActive && playbackState.isPaused) {
                                    handleResume();
                                } else {
                                    void startPlayback(0, false);
                                }
                            }}
                            onPause={() => {
                                if (isThisActive && playbackState.isPaused) {
                                    handleResume();
                                } else {
                                    handlePause();
                                }
                            }}
                            onStop={stopPlayback}
                            onNext={notifyNextTrack}
                        />

                        <DosPlaybackModes />
                    </div>

                    <DosVolumeBar volume={playbackState.volume} onVolumeChange={updateVolume} />
                </div>
            </div>
        </div>
    );
};