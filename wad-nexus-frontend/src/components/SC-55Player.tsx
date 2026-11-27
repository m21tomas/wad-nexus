/**
 * @file SC-55Player.tsx
 * @brief React UI component for the Roland SC-55 Sound Canvas WebAssembly synthesizer in WadNexus.
 * @note All comments and JSDoc descriptions are written in English per project conventions.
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
import './ChiptunePlayer.css';
import './SC-55Player.css';

/**
 * Props accepted by the SC55Player component.
 */
interface SC55PlayerProps {
    /** URL or relative public path to the Standard MIDI File (.mid) to play. */
    fileUrl: string;
    /** Fallback track title displayed if the MIDI file lacks an embedded sequence name. */
    fallbackTitle?: string;
    /** When true, automatically starts playback once the WASM core and ROMs finish loading. */
    forcedPlay?: boolean;
}

/**
 * Renders a DOS-styled Roland SC-55 hardware synthesizer control panel.
 * Delegates sample-accurate MIDI scheduling, seeking, and clock tracking to `sc55Synth`,
 * while polling playback progress at a lightweight 250 ms UI interval.
 */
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
        setForcedPlay
    } = useAudioPlayer();

    // Active ROM revision ('sc55_v1.21' @ 32 kHz or 'mkII' @ 33.075 kHz)
    const [romSet, setRomSet] = useState<SC55RomSetType>('mkI');
    const [isEngineReady, setIsEngineReady] = useState<boolean>(false);
    const [isLoadingRom, setIsLoadingRom] = useState<boolean>(false);
    const [romInventory, setRomInventory] = useState<SC55RomInventoryStatus | null>(null);
    const [romBootError, setRomBootError] = useState<string | null>(null);
    const [midiMode, setMidiMode] = useState<MidiPlaybackMode>('ROLAND GS');
    const [lcdStatus, setLcdStatus] = useState<string>('ROLAND SC-55 READY');

    // UI progress polling timer and deduplication ref to avoid redundant React re-renders
    const uiTimerRef = useRef<number | null>(null);
    const lastDisplayedSecondRef = useRef<number>(-1);

    /**
     * Clears the active UI progress polling interval if one is running.
     */
    const stopUiTimer = useCallback(() => {
        if (uiTimerRef.current) {
            clearInterval(uiTimerRef.current);
            uiTimerRef.current = null;
        }
    }, []);

    /**
     * Starts a 250 ms UI timer that reads elapsed time from the hardware sample clock
     * and triggers a React state update only when the displayed whole second changes.
     */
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

    /**
     * Halts Web Audio streaming, clears the scheduled MIDI timeline in `sc55Synth`,
     * and resets global player UI state back to idle.
     */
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

    /**
     * Loads the selected Roland SC-55 ROM set from browser IndexedDB or local `/sc55/` assets,
     * updates the inventory checklist, and sets the hardware DAC status display.
     *
     * @param targetRomSet - Identifier of the ROM set to load (`sc55_v1.21` or `mkII`).
     */
    const loadRomsForSet = useCallback(async (targetRomSet: SC55RomSetType) => {
        setIsLoadingRom(true);
        setIsEngineReady(false);
        setRomBootError(null);

        try {
            const inventory = await sc55RomStorage.getInventoryStatus();
            setRomInventory(inventory);

            const loaded = await sc55Synth.loadRoms(targetRomSet);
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

            // Clear corrupted/mismatched ROM files from IndexedDB so user can re-upload clean ones
            await sc55RomStorage.clearAllRoms();
            const clearedInventory = await sc55RomStorage.getInventoryStatus();
            setRomInventory(clearedInventory);

            setRomBootError(msg);
            setIsEngineReady(false);
            setLcdStatus('ROM LOAD / HASH ERROR');
        } finally {
            setIsLoadingRom(false);
        }
    }, []);

    const handleRomsImported = useCallback(async (updated: SC55RomInventoryStatus) => {
        setRomInventory(updated);

        const isSelectedSetReady =
            romSet === 'mkII' ? updated.mkIIReady : updated.v121Ready;

        if (isSelectedSetReady) {
            await loadRomsForSet(romSet);
        }
    }, [romSet, loadRomsForSet]);

    const handleClearRoms = useCallback(async () => {
        if (isLoadingRom) return;

        stopPlayback();
        await sc55RomStorage.clearAllRoms();
        await loadRomsForSet(romSet);
    }, [isLoadingRom, romSet, loadRomsForSet, stopPlayback]);

    // Initialize the WebAssembly module once on mount and tear down resources on unmount
    useEffect(() => {
        let isMounted = true;

        const initEngine = async () => {
            setIsLoadingRom(true);
            try {
                await sc55Synth.initialize();
                if (isMounted) {
                    await loadRomsForSet(romSet);
                }
            } catch (err) {
                console.error('Failed to initialize SC-55 engine:', err);
                if (isMounted) {
                    setLcdStatus('INIT ERROR');
                    setIsLoadingRom(false);
                }
            }
        };

        void initEngine();

        return () => {
            isMounted = false;
            stopUiTimer();
            sc55Synth.setOnEnded(null);
            sc55Synth.destroy();
        };
    }, []); // eslint-disable-line react-hooks/exhaustive-deps

    /**
     * Switches between original SC-55 v1.21 (32 kHz) and SC-55mkII (33.075 kHz) ROM sets,
     * stopping any active playback and re-initializing the emulator firmware.
     *
     * @param newRomSet - The target ROM set selected by the user.
     */
    const handleRomSetChange = useCallback(async (newRomSet: SC55RomSetType) => {
        if (romSet === newRomSet && isEngineReady) return;
        setRomSet(newRomSet);
        stopPlayback();
        await loadRomsForSet(newRomSet);
    }, [romSet, isEngineReady, stopPlayback, loadRomsForSet]);

    // Stop SC-55 playback whenever another audio engine (e.g. OPL3/AdPlug) takes over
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

    // Keep Web Audio GainNode synchronized with the global volume slider
    useEffect(() => {
        sc55Synth.setVolume(playbackState.volume);
    }, [playbackState.volume]);

    /**
     * Seeks playback to a given timestamp in seconds, replaying prior SysEx,
     * Program Change, CC, and Pitch Bend state so instruments sound accurate immediately.
     *
     * @param targetSeconds - Desired timeline position in seconds.
     */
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

    /**
     * Pauses audio output while preserving the current MIDI sequencer position.
     */
    const handlePause = useCallback(() => {
        stopUiTimer();
        sc55Synth.stopAudio();

        setPlaybackState(prev => ({
            ...prev,
            isPlaying: false,
            isPaused: true
        }));
    }, [stopUiTimer, setPlaybackState]);

    /**
     * Resumes Web Audio rendering and UI clock polling from the paused sample position.
     */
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

    /**
     * Fetches the MIDI binary from `fileUrl`, detects its playback standard (GM/GS/XG),
     * loads the timeline with a clean GS Reset into `sc55Synth`, and starts audio streaming.
     */
    const startPlayback = useCallback(async () => {
        if (!isEngineReady || isLoadingRom) return;

        stopUiTimer();
        sc55Synth.stopAudio();
        stopAllAudio('sc55');

        try {
            const response = await fetch(fileUrl);
            const arrayBuffer = await response.arrayBuffer();

            // Inspect SMF SysEx headers to display accurate GM/GS mode badge
            const detectedMode = detectMidiMode(arrayBuffer);
            setMidiMode(detectedMode);

            // Parse MIDI timeline & run GS Reset BEFORE opening the Web Audio stream
            const { duration, title } = sc55Synth.loadMidiBuffer(arrayBuffer, fallbackTitle);
            lastDisplayedSecondRef.current = 0;

            // Automatically reset UI when the sequence + 1.5s reverb tail finishes
            sc55Synth.setOnEnded(() => {
                stopPlayback();
            });

            setPlaybackState(prev => ({
                ...prev,
                activeEngine: 'sc55',
                isPlaying: true,
                isPaused: false,
                currentTime: 0,
                duration,
                metaInfo: { title, author: detectedMode }
            }));

            sc55Synth.startAudio();
            startUiTimer();
        } catch (err) {
            console.error('Error starting SC-55 MIDI playback:', err);
        }
    }, [
        isEngineReady,
        isLoadingRom,
        fileUrl,
        fallbackTitle,
        stopUiTimer,
        stopAllAudio,
        setPlaybackState,
        startUiTimer,
        stopPlayback
    ]);

    // Trigger automatic playback when a track is launched externally via `forcedPlay`
    useEffect(() => {
        if (forcedPlay && isEngineReady && !isLoadingRom) {
            const timer = setTimeout(() => {
                void startPlayback();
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

                {/* Emulated hardware status display & ROM revision switcher */}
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

                {/* Authentic Roland SC-55 front panel with live LCD and recessed tactile controls */}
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

                {/* Interactive seekable progress bar (duration in ms, currentTime in seconds) */}
                <DosProgressBar
                    currentTime={isThisActive ? playbackState.currentTime : 0}
                    duration={isThisActive ? playbackState.duration : 0}
                    isPlaying={isThisActive && playbackState.isPlaying}
                    onSeek={handleSeek}
                />

                {/* Transport controls and master volume bar */}
                <div className="dos-player-footer">
                    <div className="dos-controls">
                        {!isThisActive || (!playbackState.isPlaying && !playbackState.isPaused) ? (
                            <button
                                className="dos-btn"
                                onClick={() => void startPlayback()}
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

                    <DosVolumeBar volume={playbackState.volume} onVolumeChange={updateVolume} />
                </div>
            </div>
        </div>
    );
};