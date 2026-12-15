import React, { useState, useRef, useEffect, useCallback } from 'react';
import { Midi } from '@tonejs/midi';
import { mt32Synth } from '../../services/synths/MT32Synth';
import { useAudioPlayer } from '../../hooks/useAudioPlayer';
import { usePersistentSynthMixer } from '../../hooks/usePersistentSynthMixer';
import { useGlobalXmiSettings, getGlobalMuteXmiTriggers } from '../../hooks/useGlobalXmiSettings';
import { detectMidiMode, type MidiPlaybackMode } from '../../services/midiDetector';
import {
    mt32RomStorage,
    type MT32RomInventoryStatus,
    type MT32RomSetType
} from '../../services/storage/MT32RomStorage';
import { MT32RomDropzone } from './MT32RomDropzone';
import DosProgressBar from '../player/DosProgressBar';
import DosVolumeBar from '../player/DosVolumeBar';
import { DosPlaybackModes } from '../player/DosPlaybackModes';
import { WinampTransportControls } from '../player/WinampTransportControls';
import { extractAudioMetadata, type ExtractedTrackMetadata } from '../../services/metadataParser';
import { StereoMonoIndicator } from '../player/StereoMonoIndicator';
import { RiffMetadataRows } from '../player/RiffMetadataRows';
import type { CatalogTrack } from '../../data/musicCatalog';
import { convertContainerToSmf } from '../../services/midiContainerConverter';
import { MidiChannelMixer } from '../player/MidiChannelMixer';
import '../opl3/ChiptunePlayer.css';

interface Mt32PlayerProps {
    fileUrl: string;
    fallbackTitle?: string;
    forcedPlay?: boolean;
}

interface MidiEvent {
    time: number;
    type: 'noteOn' | 'noteOff' | 'cc' | 'programChange' | 'sysEx';
    raw: number[];
    bytes?: Uint8Array;
}

export const Mt32Player: React.FC<Mt32PlayerProps> = ({
    fileUrl,
    fallbackTitle = 'UNTITLED.MID',
    forcedPlay = false
}) => {
    const {
        audioContext,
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

    const {
        mixerState,
        setMutes,
        setSolos,
        setUserVolumes,
        setUserPanOffsets,
        toggleExpanded
    } = usePersistentSynthMixer('mt32');

    const [romSet, setRomSet] = useState<MT32RomSetType>(() => {
        if (mt32Synth.isReadyForSet('cm32l')) return 'cm32l';
        if (mt32Synth.isReadyForSet('mt32')) return 'mt32';
        const saved = localStorage.getItem('wadnexus_mt32_romset');
        return saved === 'cm32l' ? 'cm32l' : 'mt32';
    });

    const [isEngineReady, setIsEngineReady] = useState<boolean>(false);
    const [isLoadingRom, setIsLoadingRom] = useState<boolean>(true);
    const [romInventory, setRomInventory] = useState<MT32RomInventoryStatus | null>(null);
    const [romBootError, setRomBootError] = useState<string | null>(null);

    const timerRef = useRef<number | null>(null);
    const gainNodeRef = useRef<GainNode | null>(null);
    const isMountedRef = useRef<boolean>(true);

    const parsedEventsRef = useRef<MidiEvent[]>([]);
    const eventIndexRef = useRef<number>(0);
    const startTimeRef = useRef<number>(0);
    const pausedTimeRef = useRef<number>(0);
    const durationSecondsRef = useRef<number>(0);

    const repeatModeRef = useRef<boolean>(repeatMode);
    const playAllModeRef = useRef<boolean>(playAllMode);

    useEffect(() => {
        repeatModeRef.current = repeatMode;
        playAllModeRef.current = playAllMode;
    }, [repeatMode, playAllMode]);

    const [lcdDisplay, setLcdDisplay] = useState<string>('ROLAND MT-32 READY');
    const [lcdStatus, setLcdStatus] = useState<string>('READY');
    const [midiMode, setMidiMode] = useState<MidiPlaybackMode>('GENERAL MIDI (MAPPED)');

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

    const { mutes, solos, userVolumes: channelVolumes, isExpanded } = mixerState;
    const [channelPans, setChannelPans] = useState<number[]>(() =>
        Array.from({ length: 16 }, (_, ch) => Math.max(0, Math.min(127, 64 + mixerState.userPanOffsets[ch])))
    );
    const [channelPeaks, setChannelPeaks] = useState<number[]>(() => Array(16).fill(0));
    const [channelPrograms, setChannelPrograms] = useState<number[]>(() => Array(16).fill(0));
    const [activeChannels, setActiveChannels] = useState<boolean[]>(() => Array(16).fill(false));

    const mutesRef = useRef<boolean[]>(mixerState.mutes);
    const solosRef = useRef<boolean[]>(mixerState.solos);
    const userVolRef = useRef<number[]>(mixerState.userVolumes);
    const trackVolRef = useRef<number[]>(Array(16).fill(100));
    const userPanOffsetRef = useRef<number[]>(mixerState.userPanOffsets);
    const trackPanRef = useRef<number[]>(Array(16).fill(64));
    const programsRef = useRef<number[]>(Array(16).fill(0));
    const peaksRef = useRef<number[]>(Array(16).fill(0));
    const activeChannelsRef = useRef<boolean[]>(Array(16).fill(false));
    const meterTickCounterRef = useRef<number>(0);

    const dispatchMt32Short = useCallback((status: number, d1: number, d2: number) => {
        const type = status & 0xf0;
        const ch = status & 0x0f;

        if (type === 0x90) {
            if (d2 === 0) {
                mt32Synth.sendMidiShort(0x80 | ch, d1, 0);
            } else {
                activeChannelsRef.current[ch] = true;
                const normVel = Math.max(0.15, Math.min(1, d2 / 127));
                if (normVel > peaksRef.current[ch]) {
                    peaksRef.current[ch] = normVel;
                }
                const anySolo = solosRef.current.some(Boolean);
                const isAudible = anySolo
                    ? solosRef.current[ch] && !mutesRef.current[ch]
                    : !mutesRef.current[ch];
                if (isAudible) {
                    mt32Synth.sendMidiShort(0x90 | ch, d1, d2);
                }
            }
        } else if (type === 0x80) {
            mt32Synth.sendMidiShort(0x80 | ch, d1, d2);
        } else if (type === 0xb0) {
            if (d1 === 7) {
                trackVolRef.current[ch] = d2;
                const effectiveVol = Math.max(
                    0,
                    Math.min(127, Math.round((d2 * userVolRef.current[ch]) / 100))
                );
                mt32Synth.sendMidiShort(0xb0 | ch, 7, effectiveVol);
            } else if (d1 === 10) {
                trackPanRef.current[ch] = d2;
                const effectivePan = Math.max(
                    0,
                    Math.min(127, d2 + userPanOffsetRef.current[ch])
                );
                mt32Synth.sendMidiShort(0xb0 | ch, 10, effectivePan);
            } else {
                mt32Synth.sendMidiShort(status, d1, d2);
            }
        } else if (type === 0xc0) {
            programsRef.current[ch] = d1 & 0x7f;
            mt32Synth.sendMidiShort(0xc0 | ch, d1, 0);
        } else {
            mt32Synth.sendMidiShort(status, d1, d2);
        }
    }, []);

    const parseMt32LcdText = (bytes: Uint8Array): string | null => {
        for (let i = 0; i < bytes.length - 8; i++) {
            if (
                bytes[i] === 0x41 &&
                bytes[i + 2] === 0x16 &&
                bytes[i + 3] === 0x12
            ) {
                const addr1 = bytes[i + 4];
                const addr2 = bytes[i + 5];
                const addr3 = bytes[i + 6];

                if (addr1 === 0x20 && addr2 === 0x00 && addr3 === 0x00) {
                    const startIdx = i + 7;

                    let f7Idx = startIdx;
                    while (f7Idx < bytes.length && bytes[f7Idx] !== 0xf7) {
                        f7Idx++;
                    }

                    const endIdx = f7Idx > startIdx ? f7Idx - 1 : bytes.length;
                    const textBytes = bytes.slice(startIdx, endIdx);

                    let text = '';
                    for (let j = 0; j < textBytes.length; j++) {
                        if (textBytes[j] >= 32 && textBytes[j] <= 126) {
                            text += String.fromCharCode(textBytes[j]);
                        }
                    }

                    return text.substring(0, 20);
                }
            }
        }
        return null;
    };

    const handleSysEx = useCallback((bytes: Uint8Array) => {
        mt32Synth.sendSysEx(bytes);
        const lcdText = parseMt32LcdText(bytes);
        if (lcdText) {
            setLcdDisplay(lcdText);
        }
    }, []);

    const createMt32ResetSysEx = useCallback((): Uint8Array => {
        return new Uint8Array([
            0xf0, 0x41, 0x10, 0x16, 0x12,
            0x7f, 0x00, 0x00, 0x01, 0x00,
            0xf7
        ]);
    }, []);

    const silenceAllNotes = useCallback(() => {
        for (let ch = 0; ch < 16; ch++) {
            mt32Synth.sendMidiShort(0xB0 | ch, 64, 0);
            mt32Synth.sendMidiShort(0xB0 | ch, 120, 0);
            mt32Synth.sendMidiShort(0xB0 | ch, 121, 0);
            mt32Synth.sendMidiShort(0xB0 | ch, 123, 0);
        }
    }, []);

    const resetMt32State = useCallback((targetSet: MT32RomSetType) => {
        silenceAllNotes();
        handleSysEx(createMt32ResetSysEx());
        setLcdDisplay(targetSet === 'cm32l' ? 'ROLAND CM-32L READY' : 'ROLAND MT-32 READY');

        trackVolRef.current.fill(100);
        trackPanRef.current.fill(64);
        programsRef.current.fill(0);
        peaksRef.current.fill(0);
        activeChannelsRef.current.fill(false);
        meterTickCounterRef.current = 0;

        setChannelPeaks(Array(16).fill(0));
        setChannelPrograms(Array(16).fill(0));
        setActiveChannels(Array(16).fill(false));
        setChannelPans(
            Array.from({ length: 16 }, (_, ch) =>
                Math.max(0, Math.min(127, 64 + userPanOffsetRef.current[ch]))
            )
        );
    }, [silenceAllNotes, createMt32ResetSysEx, handleSysEx]);

    const parseMidiEvents = useCallback((buffer: ArrayBuffer): { events: MidiEvent[]; duration: number } => {
        const midi = new Midi(buffer);
        const events: MidiEvent[] = [];

        midi.tracks.forEach(track => {
            const channel = track.channel & 0x0f;

            track.notes.forEach(note => {
                events.push({
                    time: note.time,
                    type: 'noteOn',
                    raw: [0x90 | channel, note.midi, Math.floor(note.velocity * 127)]
                });
                events.push({
                    time: note.time + note.duration,
                    type: 'noteOff',
                    raw: [0x80 | channel, note.midi, 0]
                });
            });

            if (track.controlChanges) {
                Object.values(track.controlChanges).forEach(ccList => {
                    ccList.forEach(c => {
                        events.push({
                            time: c.time,
                            type: 'cc',
                            raw: [0xB0 | channel, c.number, Math.floor(c.value * 127)]
                        });
                    });
                });
            }

            if (track.instrument && track.instrument.number !== undefined) {
                events.push({
                    time: 0,
                    type: 'programChange',
                    raw: [0xC0 | channel, track.instrument.number, 0]
                });
            }
        });

        const rawBytes = new Uint8Array(buffer);
        let pos = 0;
        while (pos < rawBytes.length - 1) {
            if (rawBytes[pos] === 0xf0) {
                let endPos = pos + 1;
                while (endPos < rawBytes.length && rawBytes[endPos] !== 0xf7) {
                    endPos++;
                }
                if (endPos < rawBytes.length) {
                    const sysExBytes = rawBytes.slice(pos, endPos + 1);
                    events.push({
                        time: 0,
                        type: 'sysEx',
                        raw: [],
                        bytes: sysExBytes
                    });
                }
                pos = endPos;
            }
            pos++;
        }

        events.sort((a, b) => a.time - b.time);
        return { events, duration: midi.duration * 1000 };
    }, []);

    const stopPlayback = useCallback(() => {
        if (timerRef.current) {
            clearInterval(timerRef.current);
            timerRef.current = null;
        }

        silenceAllNotes();
        mt32Synth.disconnect();

        if (gainNodeRef.current) {
            try {
                gainNodeRef.current.disconnect();
            } catch {
                // Ignore disconnect errors
            }
        }

        peaksRef.current.fill(0);
        setChannelPeaks(Array(16).fill(0));

        parsedEventsRef.current = [];
        eventIndexRef.current = 0;
        pausedTimeRef.current = 0;
        durationSecondsRef.current = 0;
        mt32Synth.setCurrentTimeSeconds(0);

        setPlaybackState(prev => ({
            ...prev,
            activeEngine: null,
            isPlaying: false,
            isPaused: false,
            currentTime: 0
        }));
    }, [setPlaybackState, silenceAllNotes]);

    const loadRomsForSet = useCallback(async (targetRomSet: MT32RomSetType, forceReload = false) => {
        setIsLoadingRom(true);
        setRomBootError(null);

        try {
            const inventory = await mt32RomStorage.getInventoryStatus();
            if (!isMountedRef.current) return;
            setRomInventory(inventory);

            await mt32Synth.initialize(audioContext?.sampleRate ?? 44100);

            if (!forceReload && mt32Synth.isReadyForSet(targetRomSet)) {
                setIsEngineReady(true);
                setLcdDisplay(targetRomSet === 'cm32l' ? 'ROLAND CM-32L READY' : 'ROLAND MT-32 READY');
                setLcdStatus(`${targetRomSet === 'cm32l' ? 'CM-32L' : 'MT-32'} READY`);
                return;
            }

            setIsEngineReady(false);
            const loaded = await mt32Synth.loadRoms(targetRomSet);
            if (!isMountedRef.current) return;

            if (!loaded) {
                setIsEngineReady(false);
                setLcdStatus('ROM REQUIRED — DROP .ZIP OR .ROM FILES');
                return;
            }

            setIsEngineReady(true);
            setLcdDisplay(targetRomSet === 'cm32l' ? 'ROLAND CM-32L READY' : 'ROLAND MT-32 READY');
            setLcdStatus(`${targetRomSet === 'cm32l' ? 'CM-32L' : 'MT-32'} READY`);
        } catch (err) {
            const msg = err instanceof Error ? err.message : 'MT-32 ROM verification failed.';
            console.error('Failed to load MT-32 ROMs:', err);

            await mt32RomStorage.clearAllRoms();
            const clearedInventory = await mt32RomStorage.getInventoryStatus();
            if (!isMountedRef.current) return;
            setRomInventory(clearedInventory);

            setRomBootError(msg);
            setIsEngineReady(false);
            setLcdStatus('ROM LOAD / CHECKSUM ERROR');
        } finally {
            if (isMountedRef.current) {
                setIsLoadingRom(false);
            }
        }
    }, [audioContext]);

    const handleRomsImported = useCallback(async (updated: MT32RomInventoryStatus) => {
        setRomInventory(updated);

        const isSelectedSetReady =
            romSet === 'cm32l' ? updated.cm32lReady : updated.mt32Ready;

        if (isSelectedSetReady) {
            await loadRomsForSet(romSet, true);
        }
    }, [romSet, loadRomsForSet]);

    const handleClearRoms = useCallback(async () => {
        if (isLoadingRom) return;

        stopPlayback();
        await mt32RomStorage.clearAllRoms();
        mt32Synth.resetLoadedState();
        await loadRomsForSet(romSet, true);
    }, [isLoadingRom, romSet, loadRomsForSet, stopPlayback]);

    useEffect(() => {
        isMountedRef.current = true;
        const initTimer = window.setTimeout(() => {
            void loadRomsForSet(romSet);
        }, 0);

        return () => {
            window.clearTimeout(initTimer);
            isMountedRef.current = false;
            if (timerRef.current) {
                clearInterval(timerRef.current);
                timerRef.current = null;
            }
            silenceAllNotes();
            mt32Synth.disconnect();
            mt32Synth.setCurrentTimeSeconds(0);
            if (gainNodeRef.current) {
                try {
                    gainNodeRef.current.disconnect();
                } catch {
                    // Ignore disconnect errors
                }
            }
            setPlaybackState(prev =>
                prev.activeEngine === 'mt32'
                    ? { ...prev, activeEngine: null, isPlaying: false, isPaused: false, currentTime: 0 }
                    : prev
            );
        };
    }, []); // eslint-disable-line react-hooks/exhaustive-deps

    const handleRomSetChange = useCallback(async (newRomSet: MT32RomSetType) => {
        if (romSet === newRomSet && isEngineReady) return;
        localStorage.setItem('wadnexus_mt32_romset', newRomSet);
        setRomSet(newRomSet);
        stopPlayback();
        await loadRomsForSet(newRomSet);
    }, [romSet, isEngineReady, stopPlayback, loadRomsForSet]);

    useEffect(() => {
        if (gainNodeRef.current) {
            gainNodeRef.current.gain.value = playbackState.volume;
        }
    }, [playbackState.volume]);

    useEffect(() => {
        const handleStopAll = (e: Event) => {
            const customEvent = e as CustomEvent<{ source?: string }>;
            if (customEvent.detail?.source !== 'mt32') {
                stopPlayback();
            }
        };

        window.addEventListener('wadnexus-stop-all-audio', handleStopAll);
        return () => {
            window.removeEventListener('wadnexus-stop-all-audio', handleStopAll);
        };
    }, [stopPlayback]);

    const applySeekPosition = useCallback((targetSeconds: number) => {
        const events = parsedEventsRef.current;
        if (events.length === 0) return;

        silenceAllNotes();

        let newIdx = 0;
        const lastProgramChanges = new Map<number, number>();
        const lastCC = new Map<string, number[]>();

        while (newIdx < events.length && events[newIdx].time <= targetSeconds) {
            const ev = events[newIdx];
            const channel = ev.raw[0] & 0x0f;

            if (ev.type === 'sysEx' && ev.bytes && ev.time === 0) {
                handleSysEx(ev.bytes);
            } else if (ev.type === 'programChange') {
                lastProgramChanges.set(channel, ev.raw[1]);
            } else if (ev.type === 'cc') {
                const ccNum = ev.raw[1];
                lastCC.set(`${channel}_${ccNum}`, ev.raw);
            }
            newIdx++;
        }

        lastProgramChanges.forEach((prog, channel) => {
            // mt32Synth.sendMidiShort(0xC0 | channel, prog, 0);
            dispatchMt32Short(0xC0 | channel, prog, 0);
        });

        lastCC.forEach((raw) => {
            // mt32Synth.sendMidiShort(raw[0], raw[1], raw[2] || 0);
            dispatchMt32Short(raw[0], raw[1], raw[2] || 0);
        });

        eventIndexRef.current = newIdx;
        pausedTimeRef.current = targetSeconds;
        startTimeRef.current = Date.now() - (targetSeconds * 1000);
        mt32Synth.setCurrentTimeSeconds(targetSeconds);

        setChannelPrograms([...programsRef.current]);
        setChannelPans(
            Array.from({ length: 16 }, (_, ch) =>
                Math.max(0, Math.min(127, trackPanRef.current[ch] + userPanOffsetRef.current[ch]))
            )
        );
    }, [silenceAllNotes, handleSysEx, dispatchMt32Short]);

    const handleSeek = useCallback((targetSeconds: number) => {
        if (parsedEventsRef.current.length === 0) return;
        applySeekPosition(targetSeconds);

        setPlaybackState(prev => ({
            ...prev,
            currentTime: Math.floor(targetSeconds)
        }));
    }, [applySeekPosition, setPlaybackState]);

    const startSchedulerTimer = useCallback(() => {
        if (timerRef.current) {
            clearInterval(timerRef.current);
        }

        timerRef.current = window.setInterval(() => {
            const elapsed = (Date.now() - startTimeRef.current) / 1000;
            mt32Synth.setCurrentTimeSeconds(elapsed);

            while (
                eventIndexRef.current < parsedEventsRef.current.length &&
                parsedEventsRef.current[eventIndexRef.current].time <= elapsed
            ) {
                const ev = parsedEventsRef.current[eventIndexRef.current];
                if (ev.type === 'sysEx' && ev.bytes) {
                    handleSysEx(ev.bytes);
                } else {
                    // mt32Synth.sendMidiShort(ev.raw[0], ev.raw[1], ev.raw[2] || 0);
                    dispatchMt32Short(ev.raw[0], ev.raw[1], ev.raw[2] || 0);
                }
                eventIndexRef.current++;
            }

            const totalSec = durationSecondsRef.current;
            const isSingleTrackLoop = repeatModeRef.current && !playAllModeRef.current;

            meterTickCounterRef.current = (meterTickCounterRef.current + 1) % 3;
            if (meterTickCounterRef.current === 0) {
                const effectivePans = Array.from({ length: 16 }, (_, ch) =>
                    Math.max(0, Math.min(127, trackPanRef.current[ch] + userPanOffsetRef.current[ch]))
                );
                setChannelPeaks([...peaksRef.current]);
                setChannelPrograms([...programsRef.current]);
                setChannelPans(effectivePans);
                setActiveChannels([...activeChannelsRef.current]);

                for (let ch = 0; ch < 16; ch++) {
                    peaksRef.current[ch] *= 0.82;
                    if (peaksRef.current[ch] < 0.01) {
                        peaksRef.current[ch] = 0;
                    }
                }
            }

            if (
                isSingleTrackLoop &&
                parsedEventsRef.current.length > 0 &&
                eventIndexRef.current >= parsedEventsRef.current.length &&
                totalSec > 0 &&
                elapsed >= totalSec
            ) {
                const overflow = elapsed - totalSec;
                for (let ch = 0; ch < 16; ch++) {
                    // mt32Synth.sendMidiShort(0xB0 | ch, 123, 0);
                    dispatchMt32Short(0xB0 | ch, 123, 0);
                }
                eventIndexRef.current = 0;
                startTimeRef.current = Date.now() - overflow * 1000;
                mt32Synth.setCurrentTimeSeconds(overflow);

                while (
                    eventIndexRef.current < parsedEventsRef.current.length &&
                    parsedEventsRef.current[eventIndexRef.current].time <= overflow
                ) {
                    const ev = parsedEventsRef.current[eventIndexRef.current];
                    if (ev.type === 'sysEx' && ev.bytes) {
                        handleSysEx(ev.bytes);
                    } else {
                        // mt32Synth.sendMidiShort(ev.raw[0], ev.raw[1], ev.raw[2] || 0);
                        dispatchMt32Short(ev.raw[0], ev.raw[1], ev.raw[2] || 0);
                    }
                    eventIndexRef.current++;
                }

                setPlaybackState(prev => ({ ...prev, currentTime: Math.floor(overflow) }));
                return;
            }

            setPlaybackState(prev => ({ ...prev, currentTime: Math.floor(elapsed) }));

            if (eventIndexRef.current >= parsedEventsRef.current.length && elapsed >= totalSec) {
                stopPlayback();
                notifyTrackEnded();
            }
        }, 15);
    }, [handleSysEx, setPlaybackState, stopPlayback, notifyTrackEnded, dispatchMt32Short]);

    const handlePause = useCallback(() => {
        if (timerRef.current) {
            clearInterval(timerRef.current);
            timerRef.current = null;
        }

        silenceAllNotes();
        peaksRef.current.fill(0);
        setChannelPeaks(Array(16).fill(0));

        const elapsed = (Date.now() - startTimeRef.current) / 1000;
        pausedTimeRef.current = elapsed;
        mt32Synth.setCurrentTimeSeconds(elapsed);

        setPlaybackState(prev => ({
            ...prev,
            isPlaying: false,
            isPaused: true
        }));
    }, [setPlaybackState, silenceAllNotes]);

    const handleResume = useCallback(() => {
        if (parsedEventsRef.current.length === 0) return;

        startTimeRef.current = Date.now() - (pausedTimeRef.current * 1000);

        setPlaybackState(prev => ({
            ...prev,
            isPlaying: true,
            isPaused: false
        }));

        startSchedulerTimer();
    }, [setPlaybackState, startSchedulerTimer]);

    const startPlayback = useCallback(async (
        initialSeekSeconds = 0,
        startPaused = false,
        overrideXmi?: { sequenceIndex?: number; muteXmiTriggers?: boolean }
    ) => {
        if (!isEngineReady || isLoadingRom) return;

        if (timerRef.current) {
            clearInterval(timerRef.current);
            timerRef.current = null;
        }

        stopAllAudio('mt32');

        const windowAudioContext =
            window.AudioContext ||
            (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        const ctx = audioContext || new windowAudioContext({ sampleRate: 44100 });

        if (ctx.state === 'suspended') {
            await ctx.resume();
        }

        if (!gainNodeRef.current) {
            const newGain = ctx.createGain();
            newGain.gain.value = playbackState.volume;
            gainNodeRef.current = newGain;
        } else {
            gainNodeRef.current.gain.value = playbackState.volume;
        }

        mt32Synth.connectAudio(ctx, gainNodeRef.current);
        gainNodeRef.current.connect(ctx.destination);
        registerStereoTap(gainNodeRef.current);

        try {
            let rawBuffer: ArrayBuffer;
            if (rawBufferCacheRef.current?.url === fileUrl) {
                rawBuffer = rawBufferCacheRef.current.buffer;
            } else {
                const response = await fetch(fileUrl);
                rawBuffer = await response.arrayBuffer();
                if (!isMountedRef.current) return;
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

            const detectedMode = detectMidiMode(converted.smfBuffer);
            setMidiMode(detectedMode);

            const { events, duration } = parseMidiEvents(converted.smfBuffer);

            const preferredTitle =
                converted.sourceFormat === 'XMI' && converted.sequenceTitle
                    ? converted.sequenceTitle
                    : fallbackTitle;

            const meta = extractAudioMetadata(rawBuffer, {
                title: preferredTitle,
                author: selectedTrack?.composer
            });

            setLoadedMeta({ url: fileUrl, meta });

            resetMt32State(romSet);
            for (let ch = 0; ch < 16; ch++) {
                if (userVolRef.current[ch] !== 100) {
                    mt32Synth.sendMidiShort(0xb0 | ch, 7, Math.max(0, Math.min(127, userVolRef.current[ch])));
                }
                if (userPanOffsetRef.current[ch] !== 0) {
                    mt32Synth.sendMidiShort(0xb0 | ch, 10, Math.max(0, Math.min(127, 64 + userPanOffsetRef.current[ch])));
                }
            }
            parsedEventsRef.current = events;
            eventIndexRef.current = 0;
            durationSecondsRef.current = duration / 1000;
            pausedTimeRef.current = initialSeekSeconds;
            startTimeRef.current = Date.now() - (initialSeekSeconds * 1000);
            mt32Synth.setCurrentTimeSeconds(initialSeekSeconds);

            if (initialSeekSeconds > 0) {
                applySeekPosition(initialSeekSeconds);
            }

            setPlaybackState(prev => ({
                ...prev,
                activeEngine: 'mt32',
                isPlaying: !startPaused,
                isPaused: startPaused,
                currentTime: Math.floor(initialSeekSeconds),
                duration,
                metaInfo: {
                    title: meta.title,
                    author: meta.author,
                    format: meta.format,
                    bpm: meta.bpm
                }
            }));

            if (!startPaused) {
                startSchedulerTimer();
            }
        } catch (err) {
            console.error('Error starting MT-32 MIDI playback:', err);
        }
    }, [
        isEngineReady,
        isLoadingRom,
        stopAllAudio,
        audioContext,
        playbackState.volume,
        fileUrl,
        fallbackTitle,
        selectedTrack,
        parseMidiEvents,
        resetMt32State,
        romSet,
        applySeekPosition,
        setPlaybackState,
        startSchedulerTimer,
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

    const isThisActive = playbackState.activeEngine === 'mt32';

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
        const keepPaused = playbackState.activeEngine === 'mt32' && playbackState.isPaused;
        void startPlayback(0, keepPaused, { sequenceIndex: nextIdx });
    };

    const handleToggleXmiTriggers = useCallback(() => {
        const nextMute = !muteXmiTriggers;
        setMuteXmiTriggers(nextMute);

        if (playbackState.activeEngine === 'mt32' && (playbackState.isPlaying || playbackState.isPaused)) {
            const currentPos = playbackState.isPaused
                ? pausedTimeRef.current
                : Math.max(0, (Date.now() - startTimeRef.current) / 1000);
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
                <div className="dos-header-title">Roland MT-32 / CM-32L Synthesizer (WASM)</div>

                <div className="dos-screen">
                    <div className="dos-row">
                        <span className="dos-label">ROMSET:</span>
                        <div className="winamp-romset-row">
                            <div className="winamp-radio-group" role="radiogroup" aria-label="MT-32 ROM Set">
                                <label
                                    className={`winamp-toggle-btn winamp-radio-btn ${romSet === 'mt32' ? 'is-checked' : ''} ${isLoadingRom ? 'is-disabled' : ''}`}
                                >
                                    <input
                                        type="radio"
                                        name="mt32-romset"
                                        className="dos-checkbox-input"
                                        checked={romSet === 'mt32'}
                                        disabled={isLoadingRom}
                                        onChange={() => void handleRomSetChange('mt32')}
                                    />
                                    <span className="winamp-toggle-led" aria-hidden="true" />
                                    <span className="winamp-toggle-text">MT-32</span>
                                </label>

                                <label
                                    className={`winamp-toggle-btn winamp-radio-btn ${romSet === 'cm32l' ? 'is-checked' : ''} ${isLoadingRom ? 'is-disabled' : ''}`}
                                >
                                    <input
                                        type="radio"
                                        name="mt32-romset"
                                        className="dos-checkbox-input"
                                        checked={romSet === 'cm32l'}
                                        disabled={isLoadingRom}
                                        onChange={() => void handleRomSetChange('cm32l')}
                                    />
                                    <span className="winamp-toggle-led" aria-hidden="true" />
                                    <span className="winamp-toggle-text">CM-32L</span>
                                </label>
                            </div>

                            <div className="winamp-samplerate-box" title="Native Roland LA32 DAC Sample Rate: 32,000 Hz">
                                <span className="winamp-lcd-digits">32</span>
                                <span className="winamp-lcd-unit">kHz</span>
                            </div>

                            <StereoMonoIndicator />

                            {romInventory && romInventory.storedFiles.size > 0 && (
                                <button
                                    type="button"
                                    className="winamp-clear-roms-btn"
                                    onClick={() => void handleClearRoms()}
                                    disabled={isLoadingRom}
                                    title="Remove cached MT-32 / CM-32L ROM files from browser IndexedDB"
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
                        <span className="dos-label">LCD DISPLAY:</span>
                        <span className="dos-value text-cyan">
                            {lcdDisplay.padEnd(20, ' ')}
                        </span>
                    </div>

                    <div className="dos-row">
                        <span className="dos-label">STATUS:</span>
                        <span className={`dos-value ${isThisActive && playbackState.isPlaying ? 'text-blink' : ''}`}>
                            {isLoadingRom
                                ? 'LOADING ROMS...'
                                : isThisActive && playbackState.isPlaying
                                    ? `PLAYING REAL ROLAND ${romSet === 'cm32l' ? 'CM-32L' : 'MT-32'} PCM/LA`
                                    : isThisActive && playbackState.isPaused
                                        ? 'PAUSED'
                                        : lcdStatus}
                        </span>
                    </div>
                </div>

                {!isLoadingRom && !isEngineReady && (
                    <MT32RomDropzone
                        activeRomSet={romSet}
                        inventory={romInventory}
                        externalError={romBootError}
                        onRomsImported={handleRomsImported}
                    />
                )}

                {isEngineReady && (
                    <MidiChannelMixer
                        engineTitle={romSet === 'cm32l' ? 'ROLAND CM-32L 16-CH MIXER' : 'ROLAND MT-32 16-CH MIXER'}
                        disabled={!isEngineReady || isLoadingRom}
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
                            if (nextMutes[ch]) {
                                mt32Synth.sendMidiShort(0xb0 | ch, 123, 0);
                                peaksRef.current[ch] = 0;
                            }
                        }}
                        onToggleSolo={ch => {
                            const nextSolos = solosRef.current.map((v, i) => (i === ch ? !v : v));
                            solosRef.current = nextSolos;
                            setSolos(nextSolos);
                            const anySolo = nextSolos.some(Boolean);
                            for (let c = 0; c < 16; c++) {
                                const audible = anySolo
                                    ? nextSolos[c] && !mutesRef.current[c]
                                    : !mutesRef.current[c];
                                if (!audible) {
                                    mt32Synth.sendMidiShort(0xb0 | c, 123, 0);
                                    peaksRef.current[c] = 0;
                                }
                            }
                        }}
                        onVolumeChange={(ch, vol) => {
                            userVolRef.current[ch] = vol;
                            setUserVolumes(prev => prev.map((v, i) => (i === ch ? vol : v)));
                            const effectiveVol = Math.max(
                                0,
                                Math.min(127, Math.round((trackVolRef.current[ch] * vol) / 100))
                            );
                            mt32Synth.sendMidiShort(0xb0 | ch, 7, effectiveVol);
                        }}
                        onPanChange={(ch, pan) => {
                            const offset = pan - trackPanRef.current[ch];
                            userPanOffsetRef.current[ch] = offset;
                            setChannelPans(prev => prev.map((v, i) => (i === ch ? pan : v)));
                            setUserPanOffsets(prev => prev.map((v, i) => (i === ch ? offset : v)));
                            mt32Synth.sendMidiShort(0xb0 | ch, 10, pan);
                        }}
                        onResetChannelPan={ch => {
                            userPanOffsetRef.current[ch] = 0;
                            const defaultPan = trackPanRef.current[ch];
                            setChannelPans(prev => prev.map((v, i) => (i === ch ? defaultPan : v)));
                            setUserPanOffsets(prev => prev.map((v, i) => (i === ch ? 0 : v)));
                            mt32Synth.sendMidiShort(0xb0 | ch, 10, defaultPan);
                        }}
                        onAllOn={() => {
                            const cleared = Array(16).fill(false);
                            mutesRef.current = cleared;
                            solosRef.current = [...cleared];
                            setMutes(cleared);
                            setSolos([...cleared]);
                        }}
                        onResetVolumes={() => {
                            userVolRef.current = Array(16).fill(100);
                            setUserVolumes(Array(16).fill(100));
                            for (let ch = 0; ch < 16; ch++) {
                                mt32Synth.sendMidiShort(0xb0 | ch, 7, trackVolRef.current[ch]);
                            }
                        }}
                        onResetPans={() => {
                            userPanOffsetRef.current = Array(16).fill(0);
                            setChannelPans([...trackPanRef.current]);
                            setUserPanOffsets(Array(16).fill(0));
                            for (let ch = 0; ch < 16; ch++) {
                                mt32Synth.sendMidiShort(0xb0 | ch, 10, trackPanRef.current[ch]);
                            }
                        }}
                        onToggleDrums={() => {
                            const nextMutes = mutesRef.current.map((v, i) => (i === 9 ? !v : v));
                            mutesRef.current = nextMutes;
                            setMutes(nextMutes);
                            if (nextMutes[9]) {
                                mt32Synth.sendMidiShort(0xb0 | 9, 123, 0);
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