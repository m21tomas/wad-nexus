/**
 * @file Awe32Player.tsx
 * @brief React UI component for the Sound Blaster AWE32 (EMU8000) WebAssembly synthesizer in WadNexus.
 */

import React, { useState, useRef, useEffect, useCallback } from 'react';
import { awe32Synth } from '../services/Awe32Synth';
import { awe32Storage, type Awe32InventoryStatus } from '../services/Awe32Storage';
import { useAudioPlayer } from '../hooks/useAudioPlayer';
import { detectMidiMode, type MidiPlaybackMode } from '../services/midiDetector';
import { Awe32RomDropzone } from './Awe32RomDropzone';
import { Awe32ControlPanel } from './Awe32ControlPanel';
import DosProgressBar from './DosProgressBar';
import DosVolumeBar from './DosVolumeBar';
import { DosPlaybackModes } from './DosPlaybackModes';
import { extractAudioMetadata, type ExtractedTrackMetadata } from '../services/metadataParser';
import { WinampTransportControls } from './WinampTransportControls';
import { StereoMonoIndicator } from './StereoMonoIndicator';
import { RiffMetadataRows } from './RiffMetadataRows';
import type { CatalogTrack } from '../data/musicCatalog';
import './ChiptunePlayer.css';
import './SC-55Player.css';

interface Awe32PlayerProps {
    fileUrl: string;
    fallbackTitle?: string;
    forcedPlay?: boolean;
}

const STORAGE_REVERB_KEY = 'wadnexus_awe32_reverb';
const STORAGE_CHORUS_KEY = 'wadnexus_awe32_chorus';
const STORAGE_EQ_KEY = 'wadnexus_awe32_eq';

export const Awe32Player: React.FC<Awe32PlayerProps> = ({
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

    const [isEngineReady, setIsEngineReady] = useState<boolean>(false);
    const [isLoadingFiles, setIsLoadingFiles] = useState<boolean>(true);
    const [inventory, setInventory] = useState<Awe32InventoryStatus | null>(null);
    const [bootError, setBootError] = useState<string | null>(null);
    const [midiMode, setMidiMode] = useState<MidiPlaybackMode>('GENERAL MIDI (GM)');
    const [statusText, setStatusText] = useState<string>('SOUND BLASTER AWE32 READY');

    const [reverbPreset, setReverbPreset] = useState<number>(() => {
        const saved = localStorage.getItem(STORAGE_REVERB_KEY);
        const parsed = saved !== null ? Number(saved) : 4;
        return Number.isFinite(parsed) && parsed >= 0 && parsed <= 7 ? parsed : 4;
    });

    const [chorusPreset, setChorusPreset] = useState<number>(() => {
        const saved = localStorage.getItem(STORAGE_CHORUS_KEY);
        const parsed = saved !== null ? Number(saved) : 2;
        return Number.isFinite(parsed) && parsed >= 0 && parsed <= 7 ? parsed : 2;
    });

    const [equalizerEnabled, setEqualizerEnabled] = useState<boolean>(() => {
        const saved = localStorage.getItem(STORAGE_EQ_KEY);
        return saved === null ? true : saved === '1';
    });

    const uiTimerRef = useRef<number | null>(null);
    const lastDisplayedSecondRef = useRef<number>(-1);
    const isMountedRef = useRef<boolean>(true);

    const [loadedMeta, setLoadedMeta] = useState<{ url: string; meta: ExtractedTrackMetadata } | null>(null);

    const isSingleTrackLoop = repeatMode && !playAllMode;
    const trackComposer = selectedTrack?.composer;

    useEffect(() => {
        awe32Synth.setLoopSingleTrack(isSingleTrackLoop);
    }, [isSingleTrackLoop]);

    // Sync persisted DSP settings into synth core
    useEffect(() => {
        awe32Synth.setEffects({
            reverbPreset,
            chorusPreset,
            equalizer: equalizerEnabled
        });
    }, [reverbPreset, chorusPreset, equalizerEnabled]);

    const stopUiTimer = useCallback(() => {
        if (uiTimerRef.current) {
            clearInterval(uiTimerRef.current);
            uiTimerRef.current = null;
        }
    }, []);

    const startUiTimer = useCallback(() => {
        stopUiTimer();
        uiTimerRef.current = window.setInterval(() => {
            const sec = Math.floor(awe32Synth.getCurrentTimeSeconds());
            if (sec !== lastDisplayedSecondRef.current) {
                lastDisplayedSecondRef.current = sec;
                setPlaybackState(prev => ({ ...prev, currentTime: sec }));
            }
        }, 250);
    }, [stopUiTimer, setPlaybackState]);

    const stopPlayback = useCallback(() => {
        stopUiTimer();
        awe32Synth.stopAudio();
        awe32Synth.clearSequence();
        lastDisplayedSecondRef.current = -1;

        setPlaybackState(prev => ({
            ...prev,
            activeEngine: null,
            isPlaying: false,
            isPaused: false,
            currentTime: 0
        }));
    }, [stopUiTimer, setPlaybackState]);

    const loadAwe32Resources = useCallback(async (forceReload = false) => {
        setIsLoadingFiles(true);
        setBootError(null);

        try {
            const currentInventory = await awe32Storage.getInventoryStatus();
            if (!isMountedRef.current) return;
            setInventory(currentInventory);

            if (!currentInventory.isReady) {
                setIsEngineReady(false);
                setStatusText('ROM & SOUNDFONT REQUIRED — DROP FILES BELOW');
                return;
            }

            const loaded = await awe32Synth.loadRomsAndBank(forceReload);
            if (!isMountedRef.current) return;

            if (!loaded) {
                setIsEngineReady(false);
                setStatusText('ROM & SOUNDFONT REQUIRED — DROP FILES BELOW');
                return;
            }

            awe32Synth.setEffects({
                reverbPreset,
                chorusPreset,
                equalizer: equalizerEnabled
            });

            const activeBank = awe32Synth.getActiveBankMeta();
            setIsEngineReady(true);
            setStatusText(
                activeBank
                    ? `AWE32 READY [${activeBank.name} @ 44.1 kHz]`
                    : 'SOUND BLASTER AWE32 (44.1 kHz) READY'
            );
        } catch (err) {
            const msg = err instanceof Error ? err.message : 'AWE32 initialization failed.';
            console.error('Failed to load AWE32 ROM/Bank:', err);
            setBootError(msg);
            setIsEngineReady(false);
            setStatusText('AWE32 LOAD ERROR');
        } finally {
            if (isMountedRef.current) {
                setIsLoadingFiles(false);
            }
        }
    }, [reverbPreset, chorusPreset, equalizerEnabled]);

    const startPlayback = useCallback(async (initialSeekSeconds = 0, startPaused = false) => {
        if (!isEngineReady || isLoadingFiles) return;

        stopUiTimer();
        awe32Synth.stopAudio();
        stopAllAudio('awe32');

        try {
            const response = await fetch(fileUrl);
            const arrayBuffer = await response.arrayBuffer();
            if (!isMountedRef.current) return;

            const detectedMode = detectMidiMode(arrayBuffer);
            setMidiMode(detectedMode);

            const { duration } = awe32Synth.loadMidiBuffer(arrayBuffer, fallbackTitle);
            awe32Synth.setLoopSingleTrack(isSingleTrackLoop);

            const meta = extractAudioMetadata(arrayBuffer, {
                title: fallbackTitle,
                author: trackComposer
            });

            setLoadedMeta({ url: fileUrl, meta });

            if (initialSeekSeconds > 0) {
                awe32Synth.seek(initialSeekSeconds);
            }

            const startSec = Math.floor(initialSeekSeconds);
            lastDisplayedSecondRef.current = startSec;

            awe32Synth.setOnEnded(() => {
                stopPlayback();
                notifyTrackEnded();
            });

            setPlaybackState(prev => ({
                ...prev,
                activeEngine: 'awe32',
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

            registerStereoTap(awe32Synth.getOutputNode());
            if (!startPaused) {
                awe32Synth.startAudio();
                startUiTimer();
            }
        } catch (err) {
            console.error('Error starting AWE32 MIDI playback:', err);
        }
    }, [
        isEngineReady,
        isLoadingFiles,
        fileUrl,
        fallbackTitle,
        trackComposer,
        isSingleTrackLoop,
        stopUiTimer,
        stopAllAudio,
        setPlaybackState,
        startUiTimer,
        stopPlayback,
        notifyTrackEnded,
        registerStereoTap
    ]);

    useEffect(() => {
        isMountedRef.current = true;

        const initEngine = async () => {
            setIsLoadingFiles(true);
            try {
                await awe32Synth.initialize();
                if (isMountedRef.current) {
                    await loadAwe32Resources(false);
                }
            } catch (err) {
                console.error('Failed to initialize AWE32 engine:', err);
                if (isMountedRef.current) {
                    setStatusText('INIT ERROR');
                    setIsLoadingFiles(false);
                }
            }
        };

        void initEngine();

        return () => {
            isMountedRef.current = false;
            stopUiTimer();
            awe32Synth.setOnEnded(null);
            awe32Synth.stopAudio();
            awe32Synth.clearSequence();
            setPlaybackState(prev =>
                prev.activeEngine === 'awe32'
                    ? { ...prev, activeEngine: null, isPlaying: false, isPaused: false, currentTime: 0 }
                    : prev
            );
        };
    }, []); // eslint-disable-line react-hooks/exhaustive-deps

    useEffect(() => {
        const handleStopAll = (e: Event) => {
            const customEvent = e as CustomEvent<{ source?: string }>;
            if (customEvent.detail?.source !== 'awe32') {
                stopPlayback();
            }
        };

        window.addEventListener('wadnexus-stop-all-audio', handleStopAll);
        return () => {
            window.removeEventListener('wadnexus-stop-all-audio', handleStopAll);
        };
    }, [stopPlayback]);

    useEffect(() => {
        awe32Synth.setVolume(playbackState.volume);
    }, [playbackState.volume]);

    const handleFilesImported = useCallback(async (updatedInventory: Awe32InventoryStatus) => {
        setInventory(updatedInventory);
        if (updatedInventory.isReady) {
            await loadAwe32Resources(true);
        }
    }, [loadAwe32Resources]);

    const handleAddMoreFiles = useCallback(async (files: FileList) => {
        const wasPlaying = playbackState.activeEngine === 'awe32' && playbackState.isPlaying;
        const wasPaused = playbackState.activeEngine === 'awe32' && playbackState.isPaused;
        const resumePos = playbackState.activeEngine === 'awe32' ? awe32Synth.getCurrentTimeSeconds() : 0;

        setBootError(null);

        try {
            const { importedCount, inventory: updated } = await awe32Storage.importFiles(files);
            if (importedCount === 0) {
                setBootError('NO VALID AWE32 SOUNDFONT (.SBK / .SF2 / .MDI) FOUND.');
                return;
            }

            await handleFilesImported(updated);

            if (wasPlaying) {
                void startPlayback(resumePos, false);
            } else if (wasPaused) {
                awe32Synth.seek(resumePos);
            }
        } catch (err) {
            const msg = err instanceof Error ? err.message : 'Failed to import SoundFont bank.';
            setBootError(msg);
        }
    }, [playbackState.activeEngine, playbackState.isPlaying, playbackState.isPaused, handleFilesImported, startPlayback]);

    const handleClearFiles = useCallback(async () => {
        if (isLoadingFiles) return;
        stopPlayback();
        await awe32Storage.clearAll();
        await loadAwe32Resources(true);
    }, [isLoadingFiles, stopPlayback, loadAwe32Resources]);

    const handleBankSelect = useCallback(async (bankId: string) => {
        if (isLoadingFiles) return;
        const wasPlaying = playbackState.activeEngine === 'awe32' && playbackState.isPlaying;
        const wasPaused = playbackState.activeEngine === 'awe32' && playbackState.isPaused;
        const resumePos = playbackState.activeEngine === 'awe32' ? awe32Synth.getCurrentTimeSeconds() : 0;

        setBootError(null);

        awe32Storage.setActiveBank(bankId);
        await loadAwe32Resources(true);

        if (wasPlaying) {
            // Re-load current MIDI into the newly switched bank at the exact same timestamp
            void startPlayback(resumePos, false);
        } else if (wasPaused) {
            awe32Synth.seek(resumePos);
        }
    }, [isLoadingFiles, playbackState.activeEngine, playbackState.isPlaying, playbackState.isPaused, loadAwe32Resources, startPlayback]);

    const handleReverbChange = useCallback((presetId: number) => {
        setReverbPreset(presetId);
        localStorage.setItem(STORAGE_REVERB_KEY, String(presetId));
        awe32Synth.setEffects({ reverbPreset: presetId });
    }, []);

    const handleChorusChange = useCallback((presetId: number) => {
        setChorusPreset(presetId);
        localStorage.setItem(STORAGE_CHORUS_KEY, String(presetId));
        awe32Synth.setEffects({ chorusPreset: presetId });
    }, []);

    const handleEqualizerToggle = useCallback(() => {
        setEqualizerEnabled(prev => {
            const next = !prev;
            localStorage.setItem(STORAGE_EQ_KEY, next ? '1' : '0');
            awe32Synth.setEffects({ equalizer: next });
            return next;
        });
    }, []);

    const handleSeek = useCallback((targetSeconds: number) => {
        if (!isEngineReady) return;

        awe32Synth.seek(targetSeconds);
        const sec = Math.floor(targetSeconds);
        lastDisplayedSecondRef.current = sec;

        setPlaybackState(prev => ({
            ...prev,
            currentTime: sec
        }));
    }, [isEngineReady, setPlaybackState]);

    const handlePause = useCallback(() => {
        stopUiTimer();
        awe32Synth.stopAudio();

        setPlaybackState(prev => ({
            ...prev,
            isPlaying: false,
            isPaused: true
        }));
    }, [stopUiTimer, setPlaybackState]);

    const handleResume = useCallback(() => {
        if (!isEngineReady) return;

        awe32Synth.startAudio();
        startUiTimer();

        setPlaybackState(prev => ({
            ...prev,
            isPlaying: true,
            isPaused: false
        }));
    }, [isEngineReady, startUiTimer, setPlaybackState]);

    useEffect(() => {
        if (!engineHandoff || isLoadingFiles) return;

        const timer = window.setTimeout(() => {
            const { seekSeconds, autoPlay } = engineHandoff;
            setEngineHandoff(null);

            if (isEngineReady) {
                void startPlayback(seekSeconds, !autoPlay);
            }
        }, 0);

        return () => clearTimeout(timer);
    }, [engineHandoff, isLoadingFiles, isEngineReady, setEngineHandoff, startPlayback]);

    useEffect(() => {
        if (forcedPlay && isEngineReady && !isLoadingFiles) {
            const timer = setTimeout(() => {
                void startPlayback(0, false);
                setForcedPlay(false);
            }, 80);
            return () => clearTimeout(timer);
        }
    }, [fileUrl, forcedPlay, isEngineReady, isLoadingFiles, startPlayback, setForcedPlay]);

    const isThisActive = playbackState.activeEngine === 'awe32';

    const displayTitle = isThisActive
        ? playbackState.metaInfo.title
        : fallbackTitle;

    const displayAuthor = isThisActive
        ? playbackState.metaInfo.author
        : (trackComposer || '');

    const techParts: string[] = [];
    if (isThisActive && playbackState.metaInfo.format) {
        techParts.push(playbackState.metaInfo.format);
    }
    if (isThisActive && playbackState.metaInfo.bpm) {
        techParts.push(`${playbackState.metaInfo.bpm} BPM`);
    }
    const displayInfo = techParts.join(' | ');

    const hasStoredFiles = Boolean(inventory && (inventory.hasRom || inventory.banks.length > 0));
    const activeBank = inventory?.banks.find(b => b.id === inventory.activeBankId) ?? inventory?.banks[0];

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

    return (
        <div className="dos-player-card">
            <div className="dos-border">
                <div className="dos-header-title">Creative Sound Blaster AWE32 (EMU8000 WASM)</div>

                <div className="dos-screen">
                    <div className="dos-row">
                        <span className="dos-label">HARDWARE:</span>
                        <div className="winamp-romset-row">
                            <div
                                className="winamp-samplerate-box"
                                title="Native EMU8000 Hardware DAC Sample Rate: 44,100 Hz"
                            >
                                <span className="winamp-lcd-digits">44.1</span>
                                <span className="winamp-lcd-unit">kHz</span>
                            </div>

                            <StereoMonoIndicator />

                            {hasStoredFiles && (
                                <button
                                    type="button"
                                    className="winamp-clear-roms-btn"
                                    onClick={() => void handleClearFiles()}
                                    disabled={isLoadingFiles}
                                    title="Remove cached AWE32 ROM and SoundFont files from browser IndexedDB"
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
                            {isLoadingFiles
                                ? 'LOADING EMU8000 ROM & BANK...'
                                : isThisActive && playbackState.isPlaying
                                    ? `PLAYING AWE32 EMU8000 [${activeBank?.name ?? 'ROM'}]`
                                    : isThisActive && playbackState.isPaused
                                        ? 'PAUSED'
                                        : statusText}
                        </span>
                    </div>
                </div>

                {!isLoadingFiles && !isEngineReady ? (
                    <Awe32RomDropzone
                        inventory={inventory}
                        externalError={bootError}
                        onFilesImported={handleFilesImported}
                    />
                ) : (
                    <Awe32ControlPanel
                        isEngineReady={isEngineReady}
                        isLoading={isLoadingFiles}
                        romName={inventory?.romName ?? null}
                        banks={inventory?.banks ?? []}
                        activeBankId={inventory?.activeBankId ?? null}
                        errorMessage={bootError}
                        reverbPreset={reverbPreset}
                        chorusPreset={chorusPreset}
                        equalizerEnabled={equalizerEnabled}
                        onReverbChange={handleReverbChange}
                        onChorusChange={handleChorusChange}
                        onEqualizerToggle={handleEqualizerToggle}
                        onBankSelect={bankId => void handleBankSelect(bankId)}
                        onAddMoreFiles={files => void handleAddMoreFiles(files)}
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
                            disabled={!isEngineReady || isLoadingFiles}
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