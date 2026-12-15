import React, { useState, useRef, useEffect, useCallback } from 'react';
import { Midi } from '@tonejs/midi';
import DosProgressBar from '../player/DosProgressBar';
import DosVolumeBar from '../player/DosVolumeBar';
import { DosPlaybackModes } from '../player/DosPlaybackModes';
import { WinampTransportControls } from '../player/WinampTransportControls';
import { extractAudioMetadata, type ExtractedTrackMetadata } from '../../services/metadataParser';
import { useAudioPlayer } from '../../hooks/useAudioPlayer';
import { usePersistentSynthMixer } from '../../hooks/usePersistentSynthMixer';
import { useGlobalXmiSettings, getGlobalMuteXmiTriggers } from '../../hooks/useGlobalXmiSettings';
import type { ProfileType } from '../../context/AudioPlayerContext';
import type { AdlMidi } from '../../types/adlmidi';
import { StereoMonoIndicator } from '../player/StereoMonoIndicator';
import { RiffMetadataRows } from '../player/RiffMetadataRows';
import { MidiChannelMixer } from '../player/MidiChannelMixer';
import type { CatalogTrack } from '../../data/musicCatalog';
import { convertContainerToSmf } from '../../services/midiContainerConverter';
import './ChiptunePlayer.css';
import './MidiPlayer.css';

interface MidiPlayerProps {
    fileUrl: string;
    fallbackTitle?: string;
    forcedPlay?: boolean;
}

interface OplShadowEvent {
    time: number;
    type: 'noteOn' | 'cc7' | 'cc10' | 'program';
    channel: number;
    value: number;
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

    const {
        mixerState,
        setMutes,
        setSolos,
        setUserVolumes,
        setUserPanOffsets,
        toggleExpanded
    } = usePersistentSynthMixer('opl3');

    const [availableBanks, setAvailableBanks] = useState<{ id: number; name: string }[]>([]);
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

    // 16-Channel Mixer UI state
    const { mutes, solos, userVolumes: channelVolumes, isExpanded } = mixerState;
    const [channelPans, setChannelPans] = useState<number[]>(() =>
        Array.from({ length: 16 }, (_, ch) => Math.max(0, Math.min(127, 64 + mixerState.userPanOffsets[ch])))
    );
    const [channelPeaks, setChannelPeaks] = useState<number[]>(() => Array(16).fill(0));
    const [channelPrograms, setChannelPrograms] = useState<number[]>(() => Array(16).fill(0));
    const [activeChannels, setActiveChannels] = useState<boolean[]>(() => Array(16).fill(false));

    // Real-time mixer refs for shadow timeline sync
    const mutesRef = useRef<boolean[]>(mixerState.mutes);
    const solosRef = useRef<boolean[]>(mixerState.solos);
    const userVolRef = useRef<number[]>(mixerState.userVolumes);
    const trackVolRef = useRef<number[]>(Array(16).fill(100));
    const userPanOffsetRef = useRef<number[]>(mixerState.userPanOffsets);
    const trackPanRef = useRef<number[]>(Array(16).fill(64));
    const programsRef = useRef<number[]>(Array(16).fill(0));
    const peaksRef = useRef<number[]>(Array(16).fill(0));

    const shadowEventsRef = useRef<OplShadowEvent[]>([]);
    const shadowIndexRef = useRef<number>(0);
    const lastPosRef = useRef<number>(0);

    const isSingleTrackLoop = repeatMode && !playAllMode;

    const applyAllChannelStatesToAdl = useCallback((synth: AdlMidi | null) => {
        if (!synth) return;
        const anySolo = solosRef.current.some(Boolean);
        for (let ch = 0; ch < 16; ch++) {
            const audible = anySolo
                ? solosRef.current[ch] && !mutesRef.current[ch]
                : !mutesRef.current[ch];
            void synth.setChannelEnabled(ch, audible);

            if (userVolRef.current[ch] !== 100) {
                const effVol = Math.max(
                    0,
                    Math.min(127, Math.round((trackVolRef.current[ch] * userVolRef.current[ch]) / 100))
                );
                synth.controlChange(ch, 7, effVol);
            }

            if (userPanOffsetRef.current[ch] !== 0) {
                const effPan = Math.max(
                    0,
                    Math.min(127, trackPanRef.current[ch] + userPanOffsetRef.current[ch])
                );
                synth.controlChange(ch, 10, effPan);
            }
        }
    }, []);

    const buildShadowTimeline = useCallback((smfBuffer: ArrayBuffer) => {
        const midi = new Midi(smfBuffer);
        const events: OplShadowEvent[] = [];
        const usedChannels = Array(16).fill(false);

        midi.tracks.forEach(track => {
            const ch = track.channel & 0x0f;

            track.notes.forEach(note => {
                usedChannels[ch] = true;
                events.push({
                    time: note.time,
                    type: 'noteOn',
                    channel: ch,
                    value: Math.round(note.velocity * 127)
                });
            });

            if (track.instrument && track.instrument.number !== undefined) {
                events.push({
                    time: 0,
                    type: 'program',
                    channel: ch,
                    value: track.instrument.number & 0x7f
                });
            }

            if (track.controlChanges) {
                Object.entries(track.controlChanges).forEach(([ccKey, ccList]) => {
                    const ccNum = Number(ccKey);
                    if (ccNum === 7 || ccNum === 10) {
                        ccList.forEach(c => {
                            events.push({
                                time: c.time,
                                type: ccNum === 7 ? 'cc7' : 'cc10',
                                channel: ch,
                                value: Math.round(c.value * 127)
                            });
                        });
                    }
                });
            }
        });

        events.sort((a, b) => a.time - b.time);

        shadowEventsRef.current = events;
        shadowIndexRef.current = 0;
        lastPosRef.current = 0;
        trackVolRef.current = Array(16).fill(100);
        trackPanRef.current = Array(16).fill(64);
        programsRef.current = Array(16).fill(0);
        peaksRef.current = Array(16).fill(0);

        setActiveChannels(usedChannels);
        setChannelPrograms(Array(16).fill(0));
        setChannelPeaks(Array(16).fill(0));
        setChannelPans(
            Array.from({ length: 16 }, (_, ch) =>
                Math.max(0, Math.min(127, 64 + userPanOffsetRef.current[ch]))
            )
        );
    }, []);

    const syncShadowToPosition = useCallback((targetSeconds: number, resetFirst: boolean) => {
        if (resetFirst) {
            shadowIndexRef.current = 0;
            trackVolRef.current.fill(100);
            trackPanRef.current.fill(64);
            programsRef.current.fill(0);
        }

        const events = shadowEventsRef.current;
        while (
            shadowIndexRef.current < events.length &&
            events[shadowIndexRef.current].time <= targetSeconds
        ) {
            const ev = events[shadowIndexRef.current];
            const ch = ev.channel;

            if (ev.type === 'noteOn') {
                if (!resetFirst) {
                    const normVel = Math.max(0.15, Math.min(1, ev.value / 127));
                    if (normVel > peaksRef.current[ch]) {
                        peaksRef.current[ch] = normVel;
                    }
                }
            } else if (ev.type === 'program') {
                programsRef.current[ch] = ev.value;
            } else if (ev.type === 'cc7') {
                trackVolRef.current[ch] = ev.value;
                if (!resetFirst && adlMidiInstance && userVolRef.current[ch] !== 100) {
                    const effVol = Math.max(
                        0,
                        Math.min(127, Math.round((ev.value * userVolRef.current[ch]) / 100))
                    );
                    adlMidiInstance.controlChange(ch, 7, effVol);
                }
            } else if (ev.type === 'cc10') {
                trackPanRef.current[ch] = ev.value;
                if (!resetFirst && adlMidiInstance && userPanOffsetRef.current[ch] !== 0) {
                    const effPan = Math.max(
                        0,
                        Math.min(127, ev.value + userPanOffsetRef.current[ch])
                    );
                    adlMidiInstance.controlChange(ch, 10, effPan);
                }
            }

            shadowIndexRef.current++;
        }
    }, [adlMidiInstance]);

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
        peaksRef.current.fill(0);
        setChannelPeaks(Array(16).fill(0));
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

    // Live VU meter, program badge, and CC automation sync during OPL3 playback
    useEffect(() => {
        const isOplActive = playbackState.activeEngine === 'midi' && playbackState.isPlaying && !playbackState.isPaused;
        if (!isOplActive || !adlMidiInstance) return;

        let cancelled = false;
        const interval = window.setInterval(() => {
            void adlMidiInstance.getPlaybackState().then(state => {
                if (cancelled) return;

                const pos = state.position;
                const wrappedLoop = pos + 0.25 < lastPosRef.current;
                lastPosRef.current = pos;

                syncShadowToPosition(pos, wrappedLoop);
                if (wrappedLoop) {
                    applyAllChannelStatesToAdl(adlMidiInstance);
                }

                const effectivePans = Array.from({ length: 16 }, (_, ch) =>
                    Math.max(0, Math.min(127, trackPanRef.current[ch] + userPanOffsetRef.current[ch]))
                );

                setChannelPeaks([...peaksRef.current]);
                setChannelPrograms([...programsRef.current]);
                setChannelPans(effectivePans);

                for (let ch = 0; ch < 16; ch++) {
                    peaksRef.current[ch] *= 0.82;
                    if (peaksRef.current[ch] < 0.01) {
                        peaksRef.current[ch] = 0;
                    }
                }
            }).catch(() => {
                // Ignore transient state query errors
            });
        }, 45);

        return () => {
            cancelled = true;
            clearInterval(interval);
        };
    }, [
        playbackState.activeEngine,
        playbackState.isPlaying,
        playbackState.isPaused,
        adlMidiInstance,
        syncShadowToPosition,
        applyAllChannelStatesToAdl
    ]);

    const handleBankChange = async (bankId: number) => {
        setSelectedBankId(bankId);
        if (adlMidiInstance) {
            try {
                await adlMidiInstance.setBank(bankId);
                applyAllChannelStatesToAdl(adlMidiInstance);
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
            const targetMuteTriggers = overrideXmi?.muteXmiTriggers ?? getGlobalMuteXmiTriggers();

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
                    hasXmiTriggers: converted.hasXmiTriggers
                });
            } else {
                setXmiState(null);
            }

            buildShadowTimeline(converted.smfBuffer);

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
                syncShadowToPosition(initialSeekSeconds, true);
                lastPosRef.current = initialSeekSeconds;
                setChannelPrograms([...programsRef.current]);
            }

            window.setTimeout(() => {
                applyAllChannelStatesToAdl(adlMidiInstance);
            }, 25);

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
        xmiState,
        buildShadowTimeline,
        syncShadowToPosition,
        applyAllChannelStatesToAdl
    ]);

    const togglePause = useCallback(async () => {
        if (!adlMidiInstance || (!playbackState.isPlaying && !playbackState.isPaused)) return;

        if (playbackState.isPaused) {
            await adlMidiInstance.resume();
            adlMidiInstance.play();
            setPlaybackState(prev => ({ ...prev, isPlaying: true, isPaused: false }));
        } else {
            await adlMidiInstance.suspend();
            peaksRef.current.fill(0);
            setChannelPeaks(Array(16).fill(0));
            setPlaybackState(prev => ({ ...prev, isPlaying: false, isPaused: true }));
        }
    }, [adlMidiInstance, playbackState.isPlaying, playbackState.isPaused, setPlaybackState]);

    const handleSeek = useCallback((targetSeconds: number) => {
        if (!adlMidiInstance) return;
        adlMidiInstance.seek(targetSeconds);
        syncShadowToPosition(targetSeconds, true);
        lastPosRef.current = targetSeconds;
        setChannelPrograms([...programsRef.current]);
        setChannelPans(
            Array.from({ length: 16 }, (_, ch) =>
                Math.max(0, Math.min(127, trackPanRef.current[ch] + userPanOffsetRef.current[ch]))
            )
        );
        window.setTimeout(() => {
            applyAllChannelStatesToAdl(adlMidiInstance);
        }, 25);
        setPlaybackState(prev => ({ ...prev, currentTime: targetSeconds }));
    }, [adlMidiInstance, syncShadowToPosition, applyAllChannelStatesToAdl, setPlaybackState]);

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

    const handleToggleXmiTriggers = useCallback(async () => {
        const nextMute = !muteXmiTriggers;
        setMuteXmiTriggers(nextMute);

        if (playbackState.activeEngine === 'midi' && (playbackState.isPlaying || playbackState.isPaused)) {
            let currentPos = lastPosRef.current || playbackState.currentTime;
            if (adlMidiInstance) {
                try {
                    const state = await adlMidiInstance.getPlaybackState();
                    if (Number.isFinite(state.position) && state.position >= 0) {
                        currentPos = state.position;
                    }
                } catch {
                    // Fallback to lastPosRef
                }
            }
            void startPlayback(currentPos, playbackState.isPaused, { muteXmiTriggers: nextMute });
        }
    }, [
        muteXmiTriggers,
        setMuteXmiTriggers,
        playbackState.activeEngine,
        playbackState.isPlaying,
        playbackState.isPaused,
        playbackState.currentTime,
        adlMidiInstance,
        startPlayback
    ]);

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
                                        className={`winamp-toggle-btn ${!muteXmiTriggers ? 'is-checked' : ''}`}
                                        style={{ padding: '1px 8px', cursor: 'pointer' }}
                                        onClick={handleToggleXmiTriggers}
                                        title="Toggle Miles XMIDI CC 119 dynamic layer triggers"
                                    >
                                        <span className="winamp-toggle-led" aria-hidden="true" />
                                        <span className="winamp-toggle-text">
                                            CC 119: {muteXmiTriggers ? 'MUTED' : 'ON'}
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

                {isEngineReady && (
                    <MidiChannelMixer
                        engineTitle="OPL3 FM 16-CH MIXER"
                        disabled={!isEngineReady}
                        mutes={mutes}
                        solos={solos}
                        volumes={channelVolumes}
                        pans={channelPans}
                        peaks={channelPeaks}
                        programs={channelPrograms}
                        activeChannels={activeChannels}
                        onToggleMute={ch => {
                            const nextMutes = mutesRef.current.map((v, i) => (i === ch ? !v : v));
                            mutesRef.current = nextMutes;
                            setMutes(nextMutes);
                            applyAllChannelStatesToAdl(adlMidiInstance);
                            if (nextMutes[ch]) {
                                peaksRef.current[ch] = 0;
                            }
                        }}
                        onToggleSolo={ch => {
                            const nextSolos = solosRef.current.map((v, i) => (i === ch ? !v : v));
                            solosRef.current = nextSolos;
                            setSolos(nextSolos);
                            applyAllChannelStatesToAdl(adlMidiInstance);
                        }}
                        onVolumeChange={(ch, vol) => {
                            userVolRef.current[ch] = vol;
                            setUserVolumes(prev => prev.map((v, i) => (i === ch ? vol : v)));
                            if (adlMidiInstance) {
                                const effVol = Math.max(
                                    0,
                                    Math.min(127, Math.round((trackVolRef.current[ch] * vol) / 100))
                                );
                                adlMidiInstance.controlChange(ch, 7, effVol);
                            }
                        }}
                        onPanChange={(ch, pan) => {
                            const offset = pan - trackPanRef.current[ch];
                            userPanOffsetRef.current[ch] = offset;
                            setChannelPans(prev => prev.map((v, i) => (i === ch ? pan : v)));
                            setUserPanOffsets(prev => prev.map((v, i) => (i === ch ? offset : v)));
                            adlMidiInstance?.controlChange(ch, 10, pan);
                        }}
                        onResetChannelPan={ch => {
                            userPanOffsetRef.current[ch] = 0;
                            const defaultPan = trackPanRef.current[ch];
                            setChannelPans(prev => prev.map((v, i) => (i === ch ? defaultPan : v)));
                            setUserPanOffsets(prev => prev.map((v, i) => (i === ch ? 0 : v)));
                            adlMidiInstance?.controlChange(ch, 10, defaultPan);
                        }}
                        onAllOn={() => {
                            const cleared = Array(16).fill(false);
                            mutesRef.current = cleared;
                            solosRef.current = [...cleared];
                            setMutes(cleared);
                            setSolos([...cleared]);
                            applyAllChannelStatesToAdl(adlMidiInstance);
                        }}
                        onResetVolumes={() => {
                            userVolRef.current = Array(16).fill(100);
                            setUserVolumes(Array(16).fill(100));
                            if (adlMidiInstance) {
                                for (let ch = 0; ch < 16; ch++) {
                                    adlMidiInstance.controlChange(ch, 7, trackVolRef.current[ch]);
                                }
                            }
                        }}
                        onResetPans={() => {
                            userPanOffsetRef.current = Array(16).fill(0);
                            setUserPanOffsets(Array(16).fill(0));
                            setChannelPans([...trackPanRef.current]);
                            if (adlMidiInstance) {
                                for (let ch = 0; ch < 16; ch++) {
                                    adlMidiInstance.controlChange(ch, 10, trackPanRef.current[ch]);
                                }
                            }
                        }}
                        onToggleDrums={() => {
                            const nextMutes = mutesRef.current.map((v, i) => (i === 9 ? !v : v));
                            mutesRef.current = nextMutes;
                            setMutes(nextMutes);
                            applyAllChannelStatesToAdl(adlMidiInstance);
                            if (nextMutes[9]) {
                                peaksRef.current[9] = 0;
                            }
                        }}
                        isExpanded={isExpanded}
                        onToggleExpand={toggleExpanded}
                    />
                )}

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