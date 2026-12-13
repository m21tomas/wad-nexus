import React, { useState, useEffect, useCallback } from 'react';
import DosProgressBar from '../player/DosProgressBar';
import DosVolumeBar from '../player/DosVolumeBar';
import { DosPlaybackModes } from '../player/DosPlaybackModes';
import { WinampTransportControls } from '../player/WinampTransportControls';
import { extractAudioMetadata, type ExtractedTrackMetadata } from '../../services/metadataParser';
import { useAudioPlayer } from '../../hooks/useAudioPlayer';
import type { ProfileType } from '../../context/AudioPlayerContext';
import { StereoMonoIndicator } from '../player/StereoMonoIndicator';
import { RiffMetadataRows } from '../player/RiffMetadataRows';
import type { CatalogTrack } from '../../data/musicCatalog';
import { convertContainerToSmf } from '../../services/midiContainerConverter';
import './ChiptunePlayer.css';
import './MidiPlayer.css';

interface MidiPlayerProps {
    fileUrl: string;
    fallbackTitle?: string;
    forcedPlay?: boolean;
}

export const MidiPlayer: React.FC<MidiPlayerProps> = ({
    fileUrl,
    fallbackTitle = 'UNTITLED.MID',
    forcedPlay = false
}) => {
    const {
        adlMidiInstance,
        isReady: isEngineReady,
        activeProfile,
        selectedBankId,
        setSelectedBankId,
        initAdlMidiEngine,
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
        notifyPreviousTrack,
        notifyNextTrack,
        registerStereoTap
    } = useAudioPlayer();

    const [availableBanks, setAvailableBanks] = React.useState<{ id: number; name: string }[]>([]);

    const [loadedMeta, setLoadedMeta] = useState<{ url: string; meta: ExtractedTrackMetadata } | null>(null);

    const rawBufferCacheRef = React.useRef<{ url: string; buffer: ArrayBuffer } | null>(null);
    const [xmiState, setXmiState] = useState<{
        url: string;
        sequenceCount: number;
        sequenceIndex: number;
        sequenceTitle: string;
        hasXmiTriggers: boolean;
        muteXmiTriggers: boolean;
    } | null>(null);

    const isSingleTrackLoop = repeatMode && !playAllMode;

    // Keep libADLMIDI native loop flag synchronized with Repeat / All checkboxes
    useEffect(() => {
        if (adlMidiInstance && isEngineReady) {
            try {
                adlMidiInstance.setLoopEnabled(isSingleTrackLoop);
            } catch (e) {
                console.warn('Error updating ADLMIDI loop mode:', e);
            }
        }
    }, [adlMidiInstance, isEngineReady, isSingleTrackLoop]);

    const stopPlayback = useCallback(() => {
        if (adlMidiInstance) {
            try {
                adlMidiInstance.stop();
            } catch (e) {
                console.warn('Error stopping ADLMIDI playback:', e);
            }
        }
        setPlaybackState(prev => ({
            ...prev,
            activeEngine: null,
            isPlaying: false,
            isPaused: false,
            currentTime: 0
        }));
    }, [adlMidiInstance, setPlaybackState]);

    // Ensure OPL3 playback stops cleanly when unmounting this player
    useEffect(() => {
        return () => {
            if (adlMidiInstance) {
                try {
                    adlMidiInstance.stop();
                } catch {
                    // Ignore teardown errors
                }
            }
            setPlaybackState(prev =>
                prev.activeEngine === 'midi'
                    ? { ...prev, activeEngine: null, isPlaying: false, isPaused: false, currentTime: 0 }
                    : prev
            );
        };
    }, [adlMidiInstance, setPlaybackState]);

    // Load embedded instrument banks for the dropdown menu
    useEffect(() => {
        let isMounted = true;

        const setupPlayer = async () => {
            let currentSynth = adlMidiInstance;
            if (!currentSynth) {
                currentSynth = await initAdlMidiEngine(activeProfile);
            }
            if (!currentSynth || !isMounted) return;

            try {
                const banks = await currentSynth.getEmbeddedBanks();
                if (isMounted) {
                    setAvailableBanks(banks);
                }
            } catch (err) {
                console.error('Error loading MIDI banks:', err);
            }
        };

        void setupPlayer();
        return () => { isMounted = false; };
    }, [adlMidiInstance, activeProfile, initAdlMidiEngine]);

    const handleBankChange = async (bankId: number) => {
        setSelectedBankId(bankId);
        if (adlMidiInstance) {
            try {
                await adlMidiInstance.setBank(bankId);
            } catch (e) {
                console.error('Error changing MIDI bank:', e);
            }
        }
    };

    const handleProfileChange = async (newProfile: ProfileType) => {
        stopPlayback();
        await initAdlMidiEngine(newProfile);
    };

    // Start playback with optional initial seek offset (used during seamless engine handoff)
    const startPlayback = useCallback(async (
        initialSeekSeconds = 0,
        startPaused = false,
        overrideXmi?: { sequenceIndex?: number; muteXmiTriggers?: boolean }
    ) => {
        if (!adlMidiInstance || !isEngineReady || !fileUrl) return;

        stopAllAudio('midi');

        try {
            await adlMidiInstance.resume();

            if (adlMidiInstance.node) {
                const nativeCtx = adlMidiInstance.node.context as AudioContext;
                if (nativeCtx.state === 'suspended') {
                    await nativeCtx.resume();
                }
            }

            let rawBuffer: ArrayBuffer;
            if (rawBufferCacheRef.current?.url === fileUrl) {
                rawBuffer = rawBufferCacheRef.current.buffer;
            } else {
                const response = await fetch(fileUrl);
                rawBuffer = await response.arrayBuffer();
                rawBufferCacheRef.current = { url: fileUrl, buffer: rawBuffer };
            }

            const currentXmi = xmiState?.url === fileUrl ? xmiState : null;
            const targetSeqIndex = overrideXmi?.sequenceIndex ?? currentXmi?.sequenceIndex ?? 0;
            const targetMuteTriggers = overrideXmi?.muteXmiTriggers ?? currentXmi?.muteXmiTriggers ?? true;

            const converted = convertContainerToSmf(rawBuffer, {
                xmiSequenceIndex: targetSeqIndex,
                muteXmiTriggers: targetMuteTriggers
            });

            if (converted.sourceFormat === 'XMI') {
                setXmiState({
                    url: fileUrl,
                    sequenceCount: converted.sequenceCount,
                    sequenceIndex: converted.sequenceIndex,
                    sequenceTitle: converted.sequenceTitle,
                    hasXmiTriggers: converted.hasXmiTriggers,
                    muteXmiTriggers: targetMuteTriggers
                });
            } else {
                setXmiState(null);
            }

            const info = await adlMidiInstance.loadMidi(converted.smfBuffer);

            const preferredTitle =
                converted.sourceFormat === 'XMI' && converted.sequenceTitle
                    ? converted.sequenceTitle
                    : fallbackTitle;

            const meta = extractAudioMetadata(rawBuffer, {
                title: preferredTitle,
                author: selectedTrack?.composer
            });

            setLoadedMeta({ url: fileUrl, meta });

            await adlMidiInstance.setBank(selectedBankId);
            adlMidiInstance.setLoopEnabled(isSingleTrackLoop);
            adlMidiInstance.play();
            registerStereoTap(adlMidiInstance.node ?? null);

            if (initialSeekSeconds > 0) {
                adlMidiInstance.seek(initialSeekSeconds);
            }

            if (startPaused) {
                await adlMidiInstance.suspend();
            }

            setPlaybackState(prev => ({
                ...prev,
                activeEngine: 'midi',
                isPlaying: !startPaused,
                isPaused: startPaused,
                currentTime: Math.floor(initialSeekSeconds),
                duration: info.duration * 1000,
                metaInfo: {
                    title: meta.title,
                    author: meta.author,
                    format: meta.format,
                    bpm: meta.bpm
                }
            }));
        } catch (error: unknown) {
            console.error('Error playing MIDI file:', error);
        }
    }, [
        adlMidiInstance,
        isEngineReady,
        fileUrl,
        stopAllAudio,
        selectedBankId,
        isSingleTrackLoop,
        setPlaybackState,
        fallbackTitle,
        selectedTrack,
        registerStereoTap,
        xmiState
    ]);

    const togglePause = useCallback(async () => {
        if (!adlMidiInstance || (!playbackState.isPlaying && !playbackState.isPaused)) return;

        if (playbackState.isPaused) {
            await adlMidiInstance.resume();
            adlMidiInstance.play();
            setPlaybackState(prev => ({ ...prev, isPlaying: true, isPaused: false }));
        } else {
            await adlMidiInstance.suspend();
            setPlaybackState(prev => ({ ...prev, isPlaying: false, isPaused: true }));
        }
    }, [adlMidiInstance, playbackState.isPlaying, playbackState.isPaused, setPlaybackState]);

    const handleSeek = useCallback((targetSeconds: number) => {
        if (!adlMidiInstance) return;
        adlMidiInstance.seek(targetSeconds);
        setPlaybackState(prev => ({ ...prev, currentTime: targetSeconds }));
    }, [adlMidiInstance, setPlaybackState]);

    // Handle seamless engine handoff from another MIDI synthesizer
    useEffect(() => {
        if (!engineHandoff || !isEngineReady) return;

        const timer = window.setTimeout(() => {
            const { seekSeconds, autoPlay } = engineHandoff;
            setEngineHandoff(null);
            void startPlayback(seekSeconds, !autoPlay);
        }, 0);

        return () => clearTimeout(timer);
    }, [engineHandoff, isEngineReady, setEngineHandoff, startPlayback]);

    // Handle double-click track launch
    useEffect(() => {
        if (forcedPlay && isEngineReady) {
            const timer = setTimeout(() => {
                void startPlayback(0, false);
                setForcedPlay(false);
            }, 80);
            return () => clearTimeout(timer);
        }
    }, [fileUrl, forcedPlay, isEngineReady, startPlayback, setForcedPlay]);

    const formatTime = (secs: number) => {
        const minutes = Math.floor(secs / 60);
        const remainingSeconds = Math.floor(secs % 60);
        return `${minutes.toString().padStart(2, '0')}:${remainingSeconds.toString().padStart(2, '0')}`;
    };

    const isThisActive = playbackState.activeEngine === 'midi';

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

    const handleXmiSequenceStep = (delta: number) => {
        if (!activeXmi || activeXmi.sequenceCount <= 1) return;
        const nextIdx = (activeXmi.sequenceIndex + delta + activeXmi.sequenceCount) % activeXmi.sequenceCount;
        const keepPaused = playbackState.activeEngine === 'midi' && playbackState.isPaused;
        void startPlayback(0, keepPaused, { sequenceIndex: nextIdx });
    };

    const handleToggleXmiTriggers = () => {
        if (!activeXmi) return;
        const keepPaused = playbackState.activeEngine === 'midi' && playbackState.isPaused;
        void startPlayback(0, keepPaused, { muteXmiTriggers: !activeXmi.muteXmiTriggers });
    };

    return (
        <div className="dos-player-card">
            <div className="dos-border">
                <div className="dos-header-title">libADLMIDI Native Player</div>

                <div className="dos-screen midi-screen">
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
                        <span className="dos-label">PROFILE:</span>
                        <select
                            aria-label="OPL3 Emulation Profile"
                            className="midi-dos-select midi-select-profile"
                            value={activeProfile}
                            onChange={(e) => void handleProfileChange(e.target.value as ProfileType)}
                        >
                            <option value="nuked">Nuked OPL3</option>
                            <option value="dosbox">DosBox OPL3</option>
                            <option value="light">Light Engine</option>
                            <option value="full">Full Engine</option>
                        </select>
                    </div>

                    <div className="dos-row">
                        <span className="dos-label">BANK:</span>
                        <select
                            aria-label="OPL3 Instrument Bank"
                            className="midi-dos-select midi-select-bank"
                            value={selectedBankId}
                            onChange={(e) => void handleBankChange(Number(e.target.value))}
                        >
                            {availableBanks.length > 0 ? (
                                availableBanks.map((b) => (
                                    <option key={b.id} value={b.id}>
                                        {b.name} (ID: {b.id})
                                    </option>
                                ))
                            ) : (
                                <option value={0}>Standard Bank (ID: 0)</option>
                            )}
                        </select>
                    </div>

                    <div className="dos-row">
                        <span className="dos-label">TIME:</span>
                        <span className="dos-value text-yellow">
                            {formatTime(isThisActive ? playbackState.currentTime : 0)} / {formatTime((isThisActive ? playbackState.duration : 0) / 1000)}
                            {displayInfo ? ` (${displayInfo})` : ''}
                        </span>
                    </div>

                    {activeXmi && (activeXmi.sequenceCount > 1 || activeXmi.hasXmiTriggers) && (
                        <div className="dos-row">
                            <span className="dos-label">SEQUENCE:</span>
                            <div className="dos-value" style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                                {activeXmi.sequenceCount > 1 && (
                                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                        <button
                                            type="button"
                                            className="winamp-toggle-btn"
                                            style={{ padding: '1px 6px', minWidth: 'unset', cursor: 'pointer' }}
                                            onClick={() => handleXmiSequenceStep(-1)}
                                            title="Previous XMI Sequence"
                                        >
                                            ◀
                                        </button>
                                        <span className="text-yellow" style={{ fontWeight: 'bold' }}>
                                            {activeXmi.sequenceIndex + 1} / {activeXmi.sequenceCount}
                                        </span>
                                        <button
                                            type="button"
                                            className="winamp-toggle-btn"
                                            style={{ padding: '1px 6px', minWidth: 'unset', cursor: 'pointer' }}
                                            onClick={() => handleXmiSequenceStep(1)}
                                            title="Next XMI Sequence"
                                        >
                                            ▶
                                        </button>
                                    </span>
                                )}
                                {activeXmi.hasXmiTriggers && (
                                    <button
                                        type="button"
                                        className={`winamp-toggle-btn ${!activeXmi.muteXmiTriggers ? 'is-checked' : ''}`}
                                        style={{ padding: '1px 8px', cursor: 'pointer' }}
                                        onClick={handleToggleXmiTriggers}
                                        title="Toggle Miles XMIDI CC 119 dynamic layer triggers"
                                    >
                                        <span className="winamp-toggle-led" aria-hidden="true" />
                                        <span className="winamp-toggle-text">
                                            CC 119: {activeXmi.muteXmiTriggers ? 'MUTED' : 'ON'}
                                        </span>
                                    </button>
                                )}
                            </div>
                        </div>
                    )}

                    <div className="dos-row">
                        <span className="dos-label">STATUS:</span>
                        <span className={`dos-value ${isThisActive && playbackState.isPlaying && !playbackState.isPaused ? 'text-blink' : ''}`}>
                            {!isEngineReady
                                ? 'LOADING WASM CORE...'
                                : isThisActive && playbackState.isPlaying
                                    ? playbackState.isPaused ? 'PAUSED' : 'PLAYING MIDI (NATIVE SEQUENCER)'
                                    : isThisActive && playbackState.isPaused
                                        ? 'PAUSED'
                                        : 'STOPPED'}
                        </span>
                    </div>
                </div>

                <DosProgressBar
                    currentTime={isThisActive ? playbackState.currentTime : 0}
                    duration={isThisActive ? playbackState.duration : 0}
                    isPlaying={isThisActive && playbackState.isPlaying}
                    onSeek={(sec) => handleSeek(sec)}
                />

                <div className="dos-player-footer">
                    <div className="dos-controls midi-controls-row">
                        <WinampTransportControls
                            isPlaying={isThisActive && playbackState.isPlaying}
                            isPaused={isThisActive && playbackState.isPaused}
                            disabled={!isEngineReady}
                            onPrevious={notifyPreviousTrack}
                            onPlay={() => {
                                if (isThisActive && playbackState.isPaused) {
                                    void togglePause();
                                } else {
                                    void startPlayback(0, false);
                                }
                            }}
                            onPause={() => void togglePause()}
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
};