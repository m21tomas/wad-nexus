import React, { useState, useRef, useEffect, useCallback } from 'react';
import { Midi } from '@tonejs/midi';
import { MT32Synth } from '../services/MT32Synth';
import { useAudioPlayer } from '../hooks/useAudioPlayer';
import { detectMidiMode, type MidiPlaybackMode } from '../services/midiDetector';
import {
    mt32RomStorage,
    type MT32RomInventoryStatus,
    type MT32RomSetType
} from '../services/MT32RomStorage';
import { MT32RomDropzone } from './MT32RomDropzone';
import DosProgressBar from './DosProgressBar';
import DosVolumeBar from './DosVolumeBar';
import './ChiptunePlayer.css';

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
        setForcedPlay
    } = useAudioPlayer();

    const [romSet, setRomSet] = useState<MT32RomSetType>('mt32');
    const [isEngineReady, setIsEngineReady] = useState<boolean>(false);
    const [isLoadingRom, setIsLoadingRom] = useState<boolean>(false);
    const [romInventory, setRomInventory] = useState<MT32RomInventoryStatus | null>(null);
    const [romBootError, setRomBootError] = useState<string | null>(null);

    const mt32SynthRef = useRef<MT32Synth | null>(null);
    const timerRef = useRef<number | null>(null);
    const gainNodeRef = useRef<GainNode | null>(null);

    const parsedEventsRef = useRef<MidiEvent[]>([]);
    const eventIndexRef = useRef<number>(0);
    const startTimeRef = useRef<number>(0);
    const pausedTimeRef = useRef<number>(0);

    const [lcdDisplay, setLcdDisplay] = useState<string>('ROLAND MT-32 READY');
    const [lcdStatus, setLcdStatus] = useState<string>('READY');
    const [midiMode, setMidiMode] = useState<MidiPlaybackMode>('GENERAL MIDI (MAPPED)');

    const parseMt32LcdText = (bytes: Uint8Array): string | null => {
        for (let i = 0; i < bytes.length - 8; i++) {
            if (
                bytes[i] === 0x41 &&         // Roland ID
                bytes[i + 2] === 0x16 &&     // MT-32 Model ID
                bytes[i + 3] === 0x12        // Command ID (Data set)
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

    const handleSysEx = useCallback((synth: MT32Synth, bytes: Uint8Array) => {
        synth.sendSysEx(bytes);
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

    const silenceAllNotes = useCallback((synth: MT32Synth) => {
        for (let ch = 0; ch < 16; ch++) {
            synth.sendMidiShort(0xB0 | ch, 64, 0);
            synth.sendMidiShort(0xB0 | ch, 120, 0);
            synth.sendMidiShort(0xB0 | ch, 121, 0);
            synth.sendMidiShort(0xB0 | ch, 123, 0);
        }
    }, []);

    const resetMt32State = useCallback((synth: MT32Synth, targetSet: MT32RomSetType) => {
        silenceAllNotes(synth);
        handleSysEx(synth, createMt32ResetSysEx());
        setLcdDisplay(targetSet === 'cm32l' ? 'ROLAND CM-32L READY' : 'ROLAND MT-32 READY');
    }, [silenceAllNotes, createMt32ResetSysEx, handleSysEx]);

    const parseMidiEvents = useCallback((buffer: ArrayBuffer): { events: MidiEvent[]; duration: number; title: string } => {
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
        return { events, duration: midi.duration * 1000, title: midi.name || fallbackTitle };
    }, [fallbackTitle]);

    const stopPlayback = useCallback(() => {
        if (timerRef.current) {
            clearInterval(timerRef.current);
            timerRef.current = null;
        }

        if (mt32SynthRef.current) {
            silenceAllNotes(mt32SynthRef.current);
            mt32SynthRef.current.disconnect();
        }

        if (gainNodeRef.current) {
            try {
                gainNodeRef.current.disconnect();
            } catch {
                // Ignore disconnect errors
            }
        }

        parsedEventsRef.current = [];
        eventIndexRef.current = 0;
        pausedTimeRef.current = 0;

        setPlaybackState(prev => ({
            ...prev,
            activeEngine: null,
            isPlaying: false,
            isPaused: false,
            currentTime: 0
        }));
    }, [setPlaybackState, silenceAllNotes]);

    const loadRomsForSet = useCallback(async (targetRomSet: MT32RomSetType) => {
        setIsLoadingRom(true);
        setIsEngineReady(false);
        setRomBootError(null);

        try {
            const inventory = await mt32RomStorage.getInventoryStatus();
            setRomInventory(inventory);

            if (!mt32SynthRef.current) {
                const synth = new MT32Synth();
                await synth.initialize(audioContext?.sampleRate ?? 44100);
                mt32SynthRef.current = synth;
            }

            const loaded = await mt32SynthRef.current.loadRoms(targetRomSet);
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
            setRomInventory(clearedInventory);

            setRomBootError(msg);
            setIsEngineReady(false);
            setLcdStatus('ROM LOAD / CHECKSUM ERROR');
        } finally {
            setIsLoadingRom(false);
        }
    }, [audioContext]);

    const handleRomsImported = useCallback(async (updated: MT32RomInventoryStatus) => {
        setRomInventory(updated);

        const isSelectedSetReady =
            romSet === 'cm32l' ? updated.cm32lReady : updated.mt32Ready;

        if (isSelectedSetReady) {
            await loadRomsForSet(romSet);
        }
    }, [romSet, loadRomsForSet]);

    const handleClearRoms = useCallback(async () => {
        if (isLoadingRom) return;

        stopPlayback();
        await mt32RomStorage.clearAllRoms();
        await loadRomsForSet(romSet);
    }, [isLoadingRom, romSet, loadRomsForSet, stopPlayback]);

    useEffect(() => {
        let isMounted = true;

        const initEngine = async () => {
            if (isMounted) {
                await loadRomsForSet(romSet);
            }
        };

        void initEngine();

        return () => {
            isMounted = false;
            if (timerRef.current) {
                clearInterval(timerRef.current);
                timerRef.current = null;
            }
            if (mt32SynthRef.current) {
                silenceAllNotes(mt32SynthRef.current);
                mt32SynthRef.current.disconnect();
            }
            if (gainNodeRef.current) {
                try {
                    gainNodeRef.current.disconnect();
                } catch {
                    // Ignore disconnect errors
                }
            }
        };
    }, []); // eslint-disable-line react-hooks/exhaustive-deps

    const handleRomSetChange = useCallback(async (newRomSet: MT32RomSetType) => {
        if (romSet === newRomSet && isEngineReady) return;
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

    const handleSeek = useCallback((targetSeconds: number) => {
        const synth = mt32SynthRef.current;
        const events = parsedEventsRef.current;
        if (!synth || events.length === 0) return;

        silenceAllNotes(synth);

        let newIdx = 0;
        const lastProgramChanges = new Map<number, number>();
        const lastCC = new Map<string, number[]>();

        while (newIdx < events.length && events[newIdx].time <= targetSeconds) {
            const ev = events[newIdx];
            const channel = ev.raw[0] & 0x0f;

            if (ev.type === 'sysEx' && ev.bytes && ev.time === 0) {
                handleSysEx(synth, ev.bytes);
            } else if (ev.type === 'programChange') {
                lastProgramChanges.set(channel, ev.raw[1]);
            } else if (ev.type === 'cc') {
                const ccNum = ev.raw[1];
                lastCC.set(`${channel}_${ccNum}`, ev.raw);
            }
            newIdx++;
        }

        lastProgramChanges.forEach((prog, channel) => {
            synth.sendMidiShort(0xC0 | channel, prog, 0);
        });

        lastCC.forEach((raw) => {
            synth.sendMidiShort(raw[0], raw[1], raw[2] || 0);
        });

        eventIndexRef.current = newIdx;
        pausedTimeRef.current = targetSeconds;
        startTimeRef.current = Date.now() - (targetSeconds * 1000);

        setPlaybackState(prev => ({
            ...prev,
            currentTime: targetSeconds
        }));
    }, [setPlaybackState, silenceAllNotes, handleSysEx]);

    const handlePause = useCallback(() => {
        if (timerRef.current) {
            clearInterval(timerRef.current);
            timerRef.current = null;
        }

        if (mt32SynthRef.current) {
            silenceAllNotes(mt32SynthRef.current);
        }

        pausedTimeRef.current = (Date.now() - startTimeRef.current) / 1000;

        setPlaybackState(prev => ({
            ...prev,
            isPlaying: false,
            isPaused: true
        }));
    }, [setPlaybackState, silenceAllNotes]);

    const handleResume = useCallback(() => {
        const synth = mt32SynthRef.current;
        if (!synth || parsedEventsRef.current.length === 0) return;

        if (timerRef.current) {
            clearInterval(timerRef.current);
        }

        startTimeRef.current = Date.now() - (pausedTimeRef.current * 1000);

        setPlaybackState(prev => ({
            ...prev,
            isPlaying: true,
            isPaused: false
        }));

        timerRef.current = window.setInterval(() => {
            const elapsed = (Date.now() - startTimeRef.current) / 1000;

            while (eventIndexRef.current < parsedEventsRef.current.length && parsedEventsRef.current[eventIndexRef.current].time <= elapsed) {
                const ev = parsedEventsRef.current[eventIndexRef.current];
                if (ev.type === 'sysEx' && ev.bytes) {
                    handleSysEx(synth, ev.bytes);
                } else {
                    synth.sendMidiShort(ev.raw[0], ev.raw[1], ev.raw[2] || 0);
                }
                eventIndexRef.current++;
            }

            setPlaybackState(prev => ({ ...prev, currentTime: Math.floor(elapsed) }));

            if (eventIndexRef.current >= parsedEventsRef.current.length) {
                stopPlayback();
            }
        }, 20);
    }, [setPlaybackState, stopPlayback, handleSysEx]);

    const startPlayback = useCallback(async () => {
        if (!isEngineReady || isLoadingRom || !mt32SynthRef.current) return;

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

        const synth = mt32SynthRef.current;
        if (!gainNodeRef.current) {
            const newGain = ctx.createGain();
            newGain.gain.value = playbackState.volume;
            gainNodeRef.current = newGain;
        } else {
            gainNodeRef.current.gain.value = playbackState.volume;
        }

        synth.connectAudio(ctx, gainNodeRef.current);
        gainNodeRef.current.connect(ctx.destination);

        try {
            const response = await fetch(fileUrl);
            const arrayBuffer = await response.arrayBuffer();

            const detectedMode = detectMidiMode(arrayBuffer);
            setMidiMode(detectedMode);

            const { events, duration, title } = parseMidiEvents(arrayBuffer);

            parsedEventsRef.current = events;
            eventIndexRef.current = 0;
            pausedTimeRef.current = 0;
            startTimeRef.current = Date.now();

            setPlaybackState(prev => ({
                ...prev,
                activeEngine: 'mt32',
                isPlaying: true,
                isPaused: false,
                currentTime: 0,
                duration,
                metaInfo: { title, author: detectedMode }
            }));

            timerRef.current = window.setInterval(() => {
                const elapsed = (Date.now() - startTimeRef.current) / 1000;

                while (eventIndexRef.current < parsedEventsRef.current.length && parsedEventsRef.current[eventIndexRef.current].time <= elapsed) {
                    const ev = parsedEventsRef.current[eventIndexRef.current];
                    if (ev.type === 'sysEx' && ev.bytes) {
                        handleSysEx(synth, ev.bytes);
                    } else {
                        synth.sendMidiShort(ev.raw[0], ev.raw[1], ev.raw[2] || 0);
                    }
                    eventIndexRef.current++;
                }

                setPlaybackState(prev => ({ ...prev, currentTime: Math.floor(elapsed) }));

                if (eventIndexRef.current >= parsedEventsRef.current.length) {
                    stopPlayback();
                }
            }, 20);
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
        parseMidiEvents,
        setPlaybackState,
        handleSysEx,
        stopPlayback
    ]);

    useEffect(() => {
        if (forcedPlay && isEngineReady && !isLoadingRom) {
            const timer = setTimeout(() => {
                void startPlayback();
                setForcedPlay(false);
            }, 80);
            return () => clearTimeout(timer);
        }
    }, [fileUrl, forcedPlay, isEngineReady, isLoadingRom, startPlayback, setForcedPlay]);

    const isThisActive = playbackState.activeEngine === 'mt32';

    return (
        <div className="dos-player-card">
            <div className="dos-border">
                <div className="dos-header-title">Roland MT-32 / CM-32L Synthesizer (WASM)</div>

                <div className="dos-screen">
                    <div className="dos-row">
                        <span className="dos-label">ROMSET:</span>
                        <span className="dos-value">
                            <button
                                className={`dos-btn ${romSet === 'mt32' ? 'text-green' : ''}`}
                                onClick={() => void handleRomSetChange('mt32')}
                                disabled={isLoadingRom}
                            >
                                [ MT-32 ]
                            </button>
                            <button
                                className={`dos-btn ${romSet === 'cm32l' ? 'text-green' : ''}`}
                                onClick={() => void handleRomSetChange('cm32l')}
                                disabled={isLoadingRom}
                                style={{ marginLeft: '8px' }}
                            >
                                [ CM-32L ]
                            </button>
                            {romInventory && romInventory.storedFiles.size > 0 && (
                                <button
                                    type="button"
                                    className="dos-rom-clear-btn"
                                    onClick={() => void handleClearRoms()}
                                    disabled={isLoadingRom}
                                    title="Remove cached MT-32 / CM-32L ROM files from browser IndexedDB"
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

                <DosProgressBar
                    currentTime={isThisActive ? playbackState.currentTime : 0}
                    duration={isThisActive ? playbackState.duration : 0}
                    isPlaying={isThisActive && playbackState.isPlaying}
                    onSeek={handleSeek}
                />

                <div className="dos-player-footer">
                    <div className="dos-controls">
                        {!isThisActive || (!playbackState.isPlaying && !playbackState.isPaused) ? (
                            <button
                                className="dos-btn"
                                onClick={() => void startPlayback()}
                                disabled={!isEngineReady || isLoadingRom}
                            >
                                [ PLAY {romSet === 'cm32l' ? 'CM-32L' : 'MT-32'} ]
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