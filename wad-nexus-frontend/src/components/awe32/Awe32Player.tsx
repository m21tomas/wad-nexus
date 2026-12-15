/**
 * @file Awe32Player.tsx
 * @brief React UI component for the Sound Blaster AWE32 (EMU8000) WebAssembly synthesizer in WadNexus.
 */

import React, { useState, useRef, useEffect, useCallback } from 'react';
import { awe32Synth, type Awe32DramTelemetry } from '../../services/synths/Awe32Synth';
import {
    awe32Storage,
    type Awe32DriverVariant,
    type Awe32InventoryStatus,
    type Awe32RamKb
} from '../../services/storage/Awe32Storage';
import { useAudioPlayer } from '../../hooks/useAudioPlayer';
import { usePersistentSynthMixer } from '../../hooks/usePersistentSynthMixer';
import { useGlobalXmiSettings, getGlobalMuteXmiTriggers } from '../../hooks/useGlobalXmiSettings';
import { detectMidiMode, type MidiPlaybackMode } from '../../services/midiDetector';
import { Awe32RomDropzone } from './Awe32RomDropzone';
import { Awe32ControlPanel } from './Awe32ControlPanel';
import DosProgressBar from '../player/DosProgressBar';
import DosVolumeBar from '../player/DosVolumeBar';
import { DosPlaybackModes } from '../player/DosPlaybackModes';
import { extractAudioMetadata, type ExtractedTrackMetadata } from '../../services/metadataParser';
import { WinampTransportControls } from '../player/WinampTransportControls';
import { StereoMonoIndicator } from '../player/StereoMonoIndicator';
import { RiffMetadataRows } from '../player/RiffMetadataRows';
import type { CatalogTrack } from '../../data/musicCatalog';
import { detectMidiContainerFormat, convertContainerToSmf } from '../../services/midiContainerConverter';
import { MidiChannelMixer } from '../player/MidiChannelMixer';
import '../opl3/ChiptunePlayer.css';
import '../sc55/SC-55Player.css';

interface Awe32PlayerProps {
    fileUrl: string;
    fallbackTitle?: string;
    forcedPlay?: boolean;
}

const STORAGE_REVERB_KEY = 'wadnexus_awe32_reverb';
const STORAGE_CHORUS_KEY = 'wadnexus_awe32_chorus';
const STORAGE_EQ_KEY = 'wadnexus_awe32_eq';
const STORAGE_EQ_BASS_KEY = 'wadnexus_awe32_eq_bass';
const STORAGE_EQ_TREBLE_KEY = 'wadnexus_awe32_eq_treble';

function readInitialEqLevel(key: string): number {
    const savedLevel = localStorage.getItem(key);
    if (savedLevel !== null) {
        const parsed = Number(savedLevel);
        if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 11) {
            return Math.round(parsed);
        }
    }
    const legacyEnabled = localStorage.getItem(STORAGE_EQ_KEY);
    return legacyEnabled === '0' ? 5 : 7;
}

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

    const {
        mixerState,
        setMutes,
        setSolos,
        setUserVolumes,
        setUserPanOffsets,
        toggleExpanded
    } = usePersistentSynthMixer('awe32');

    const { mutes, solos, userVolumes: channelVolumes, userPanOffsets, isExpanded } = mixerState;
    const [channelPans, setChannelPans] = useState<number[]>(() =>
        Array.from({ length: 16 }, (_, ch) => Math.max(0, Math.min(127, 64 + mixerState.userPanOffsets[ch])))
    );

    const [isEngineReady, setIsEngineReady] = useState<boolean>(false);
    const [isLoadingFiles, setIsLoadingFiles] = useState<boolean>(true);
    const [isExportingSf2, setIsExportingSf2] = useState<boolean>(false);
    const [inventory, setInventory] = useState<Awe32InventoryStatus | null>(null);
    const [bootError, setBootError] = useState<string | null>(null);
    const [midiMode, setMidiMode] = useState<MidiPlaybackMode>('GENERAL MIDI (GM)');
    const [statusText, setStatusText] = useState<string>('SOUND BLASTER AWE32 READY');

    const [driverVariant, setDriverVariant] = useState<Awe32DriverVariant>(() =>
        awe32Storage.getDriverVariant()
    );
    const [ramKb, setRamKb] = useState<Awe32RamKb>(() => awe32Storage.getRamKb());
    const [dramTelemetry, setDramTelemetry] = useState<Awe32DramTelemetry>(() =>
        awe32Synth.getDramTelemetry()
    );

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

    const [eqBass, setEqBass] = useState<number>(() => readInitialEqLevel(STORAGE_EQ_BASS_KEY));
    const [eqTreble, setEqTreble] = useState<number>(() => readInitialEqLevel(STORAGE_EQ_TREBLE_KEY));

    const uiTimerRef = useRef<number | null>(null);
    const lastDisplayedSecondRef = useRef<number>(-1);
    const isMountedRef = useRef<boolean>(true);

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

    const isSingleTrackLoop = repeatMode && !playAllMode;
    const trackComposer = selectedTrack?.composer;

    const [channelPeaks, setChannelPeaks] = useState<number[]>(() => Array(16).fill(0));
    const [channelPrograms, setChannelPrograms] = useState<number[]>(() => Array(16).fill(0));
    const [activeChannels, setActiveChannels] = useState<boolean[]>(() => Array(16).fill(false));

    useEffect(() => {
        if (!isEngineReady) return;
        for (let ch = 0; ch < 16; ch++) {
            awe32Synth.setChannelVolume(ch, channelVolumes[ch]);
            if (userPanOffsets[ch] === 0) {
                awe32Synth.resetChannelPan(ch);
            } else {
                awe32Synth.setChannelPan(ch, Math.max(0, Math.min(127, 64 + userPanOffsets[ch])));
            }
        }
    }, [isEngineReady]); // eslint-disable-line react-hooks/exhaustive-deps

    useEffect(() => {
        const anySolo = solos.some(Boolean);
        let mask = 0;
        for (let ch = 0; ch < 16; ch++) {
            const audible = anySolo ? (solos[ch] && !mutes[ch]) : !mutes[ch];
            if (audible) mask |= (1 << ch);
        }
        awe32Synth.setChannelMask(mask);
    }, [mutes, solos]);

    useEffect(() => {
        awe32Synth.setOnMixerTelemetry((telemetry) => {
            if (!isMountedRef.current) return;
            setChannelPeaks(telemetry.peaks);
            setChannelPrograms(telemetry.programs);
            setChannelPans(telemetry.pans);
            setActiveChannels(telemetry.activeChannels);
        });
        return () => {
            awe32Synth.setOnMixerTelemetry(null);
        };
    }, []);

    useEffect(() => {
        awe32Synth.setLoopSingleTrack(isSingleTrackLoop);
    }, [isSingleTrackLoop]);

    useEffect(() => {
        awe32Synth.setEffects({
            reverbPreset,
            chorusPreset,
            eqBass,
            eqTreble
        });
    }, [reverbPreset, chorusPreset, eqBass, eqTreble]);

    useEffect(() => {
        awe32Synth.setOnDramTelemetry((telemetry) => {
            if (isMountedRef.current) {
                setDramTelemetry(telemetry);
            }
        });
        return () => {
            awe32Synth.setOnDramTelemetry(null);
        };
    }, []);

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

        setChannelPeaks(Array(16).fill(0));

    }, [stopUiTimer, setPlaybackState]);

    const loadAwe32Resources = useCallback(async (forceReload = false) => {
        setIsLoadingFiles(true);
        setBootError(null);

        try {
            const currentInventory = await awe32Storage.getInventoryStatus();
            if (!isMountedRef.current) return;
            setInventory(currentInventory);
            setDriverVariant(currentInventory.driverVariant);
            setRamKb(currentInventory.ramKb);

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
                eqBass,
                eqTreble
            });

            setDramTelemetry(awe32Synth.getDramTelemetry());

            const chainMeta = awe32Synth.getActiveChainMeta();
            const bankLabel = chainMeta.length > 0
                ? chainMeta
                    .map(item => (item.midiBank >= 0 ? `${item.name}@${item.midiBank}` : item.name))
                    .join(' + ')
                : null;

            setIsEngineReady(true);
            setStatusText(
                bankLabel
                    ? `AWE32 READY [${bankLabel} @ 44.1 kHz]`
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
    }, [reverbPreset, chorusPreset, eqBass, eqTreble]);

    const startPlayback = useCallback(async (
        initialSeekSeconds = 0,
        startPaused = false,
        overrideXmi?: { sequenceIndex?: number; muteXmiTriggers?: boolean }
    ) => {
        if (!isEngineReady || isLoadingFiles) return;

        stopUiTimer();
        awe32Synth.stopAudio();
        stopAllAudio('awe32');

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

            const containerFormat = detectMidiContainerFormat(arrayBuffer);
            const converted = convertContainerToSmf(arrayBuffer, {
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

            const needsSmfConversion =
                containerFormat === 'HMP' ||
                containerFormat === 'HMI' ||
                containerFormat === 'MUS' ||
                containerFormat === 'MIDS' ||
                containerFormat === 'XMI';

            const playableBuffer = needsSmfConversion
                ? converted.smfBuffer
                : arrayBuffer;

            const preferredTitle =
                converted.sourceFormat === 'XMI' && converted.sequenceTitle
                    ? converted.sequenceTitle
                    : fallbackTitle;

            const { duration, isXmi } = await awe32Synth.loadMidiBuffer(
                playableBuffer,
                preferredTitle
            );
            if (!isMountedRef.current) return;

            const detectedMode = isXmi || containerFormat === 'XMI'
                ? ('MILES XMIDI (AIL)' as MidiPlaybackMode)
                : detectMidiMode(playableBuffer);
            setMidiMode(detectedMode);

            awe32Synth.setLoopSingleTrack(isSingleTrackLoop);

            const meta = extractAudioMetadata(arrayBuffer, {
                title: preferredTitle,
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
            console.error('Error starting AWE32 MIDI/XMI playback:', err);
            setBootError(err instanceof Error ? err.message : 'Failed to play MIDI/XMI file.');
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
        registerStereoTap,
        xmiState
    ]);

    const reloadChainPreservingPlayback = useCallback(async () => {
        const wasPlaying = playbackState.activeEngine === 'awe32' && playbackState.isPlaying;
        const wasPaused = playbackState.activeEngine === 'awe32' && playbackState.isPaused;
        const resumePos = playbackState.activeEngine === 'awe32' ? awe32Synth.getCurrentTimeSeconds() : 0;

        setBootError(null);
        await loadAwe32Resources(true);

        if (wasPlaying) {
            void startPlayback(resumePos, false);
        } else if (wasPaused) {
            awe32Synth.seek(resumePos);
        }
    }, [
        playbackState.activeEngine,
        playbackState.isPlaying,
        playbackState.isPaused,
        loadAwe32Resources,
        startPlayback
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
            await reloadChainPreservingPlayback();
        }
    }, [reloadChainPreservingPlayback]);

    const handleAddMoreFiles = useCallback(async (files: FileList | File[]) => {
        setBootError(null);

        try {
            const { importedCount, inventory: updated } = await awe32Storage.importFiles(files);
            if (importedCount === 0) {
                setBootError('NO VALID AWE32 SOUNDFONT (.SBK / .SF2 / .MDI) FOUND.');
                return;
            }

            if (!isEngineReady) { await handleFilesImported(updated); } else { setInventory(updated); }
        } catch (err) {
            const msg = err instanceof Error ? err.message : 'Failed to import SoundFont bank.';
            setBootError(msg);
        }
    }, [handleFilesImported, isEngineReady]);

    const handleClearFiles = useCallback(async () => {
        if (isLoadingFiles) return;
        stopPlayback();
        await awe32Storage.clearAll();
        await loadAwe32Resources(true);
    }, [isLoadingFiles, stopPlayback, loadAwe32Resources]);

    const handleBaseBankChange = useCallback(async (bankId: string) => {
        if (isLoadingFiles) return;
        await awe32Storage.setBaseBankInChain(bankId);
        await reloadChainPreservingPlayback();
    }, [isLoadingFiles, reloadChainPreservingPlayback]);

    const handleAddBankToChain = useCallback(async (bankId: string) => {
        if (isLoadingFiles) return;
        await awe32Storage.addBankToChain(bankId, -1);
        await reloadChainPreservingPlayback();
    }, [isLoadingFiles, reloadChainPreservingPlayback]);

    const handleRemoveBankFromChain = useCallback(async (uid: string) => {
        if (isLoadingFiles) return;
        await awe32Storage.removeBankFromChain(uid);
        await reloadChainPreservingPlayback();
    }, [isLoadingFiles, reloadChainPreservingPlayback]);

    const handleMoveBankInChain = useCallback(async (uid: string, direction: 'up' | 'down') => {
        if (isLoadingFiles) return;
        await awe32Storage.moveBankInChain(uid, direction);
        await reloadChainPreservingPlayback();
    }, [isLoadingFiles, reloadChainPreservingPlayback]);

    const handleChainEntryMidiBankChange = useCallback(async (uid: string, midiBank: number) => {
        if (isLoadingFiles) return;
        await awe32Storage.setChainEntryMidiBank(uid, midiBank);
        await reloadChainPreservingPlayback();
    }, [isLoadingFiles, reloadChainPreservingPlayback]);

    const handleChainEntryRomModeToggle = useCallback(async (uid: string, nextSamplesInRom: boolean) => {
        if (isLoadingFiles) return;
        await awe32Storage.setChainEntryRomMode(uid, nextSamplesInRom);
        await reloadChainPreservingPlayback();
    }, [isLoadingFiles, reloadChainPreservingPlayback]);

    const handleDeleteStoredBank = useCallback(async (bankId: string) => {
        if (isLoadingFiles) return;
        await awe32Storage.deleteStoredBank(bankId);
        await reloadChainPreservingPlayback();
    }, [isLoadingFiles, reloadChainPreservingPlayback]);

    const handleDriverVariantChange = useCallback(async (variant: Awe32DriverVariant) => {
        setDriverVariant(variant);
        setInventory(prev => (prev ? { ...prev, driverVariant: variant } : prev));
        try {
            const telemetry = await awe32Synth.setDriverVariant(variant);
            setDramTelemetry(telemetry);
        } catch (err) {
            setBootError(err instanceof Error ? err.message : 'Failed to switch driver variant.');
        }
    }, []);

    const handleRamKbChange = useCallback(async (nextRamKb: Awe32RamKb) => {
        setRamKb(nextRamKb);
        setInventory(prev => (prev ? { ...prev, ramKb: nextRamKb } : prev));
        try {
            const telemetry = await awe32Synth.setRamKb(nextRamKb);
            setDramTelemetry(telemetry);
        } catch (err) {
            setBootError(err instanceof Error ? err.message : 'Failed to resize SIMM DRAM.');
        }
    }, []);

    const handleExportSf2 = useCallback(async () => {
        if (!isEngineReady || isExportingSf2) return;
        setIsExportingSf2(true);
        setBootError(null);

        try {
            const chainMeta = awe32Synth.getActiveChainMeta();
            const topName = chainMeta[chainMeta.length - 1]?.name.replace(/\.[^.]+$/, '') || 'WadNexus_AWE32';
            const sf2Buffer = await awe32Synth.exportSf2({
                bankName: `${topName} (AWE32 EMU8000)`,
                bakeRom: true,
                awe32Modulators: true
            });

            const blob = new Blob([sf2Buffer], { type: 'application/octet-stream' });
            const url = URL.createObjectURL(blob);
            const anchor = document.createElement('a');
            anchor.href = url;
            anchor.download = `${topName}_AWE32.sf2`;
            document.body.appendChild(anchor);
            anchor.click();
            document.body.removeChild(anchor);
            URL.revokeObjectURL(url);
        } catch (err) {
            setBootError(err instanceof Error ? err.message : 'Failed to export SoundFont (.sf2).');
        } finally {
            if (isMountedRef.current) {
                setIsExportingSf2(false);
            }
        }
    }, [isEngineReady, isExportingSf2]);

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

    const handleEqLevelsChange = useCallback((bass: number, treble: number) => {
        setEqBass(bass);
        setEqTreble(treble);
        localStorage.setItem(STORAGE_EQ_BASS_KEY, String(bass));
        localStorage.setItem(STORAGE_EQ_TREBLE_KEY, String(treble));
        localStorage.setItem(STORAGE_EQ_KEY, bass !== 5 || treble !== 5 ? '1' : '0');
        awe32Synth.setEqualizerLevels(bass, treble);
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
    const activeChainMeta = awe32Synth.getActiveChainMeta();
    const activeBankStackLabel = activeChainMeta.length > 0
        ? activeChainMeta
            .map(item => (item.midiBank >= 0 ? `${item.name}@${item.midiBank}` : item.name))
            .join(' + ')
        : 'ROM';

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
        const keepPaused = playbackState.activeEngine === 'awe32' && playbackState.isPaused;
        void startPlayback(0, keepPaused, { sequenceIndex: newIndex });
    }, [playbackState.activeEngine, playbackState.isPaused, startPlayback]);

    const handleToggleXmiTriggers = useCallback(() => {
        const nextMute = !muteXmiTriggers;
        setMuteXmiTriggers(nextMute);

        if (playbackState.activeEngine === 'awe32' && (playbackState.isPlaying || playbackState.isPaused)) {
            const currentPos = awe32Synth.getCurrentTimeSeconds();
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
                                ? 'LOADING EMU8000 ROM & BANK CHAIN...'
                                : isThisActive && playbackState.isPlaying
                                    ? `PLAYING AWE32 EMU8000 [${activeBankStackLabel}]`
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
                        isExportingSf2={isExportingSf2}
                        romName={inventory?.romName ?? null}
                        banks={inventory?.banks ?? []}
                        bankChain={inventory?.bankChain ?? []}
                        driverVariant={driverVariant}
                        ramKb={ramKb}
                        dramTelemetry={dramTelemetry}
                        errorMessage={bootError}
                        reverbPreset={reverbPreset}
                        chorusPreset={chorusPreset}
                        eqBass={eqBass}
                        eqTreble={eqTreble}
                        onReverbChange={handleReverbChange}
                        onChorusChange={handleChorusChange}
                        onEqLevelsChange={handleEqLevelsChange}
                        onDriverVariantChange={variant => void handleDriverVariantChange(variant)}
                        onRamKbChange={nextRam => void handleRamKbChange(nextRam)}
                        onBaseBankChange={bankId => void handleBaseBankChange(bankId)}
                        onAddBankToChain={bankId => void handleAddBankToChain(bankId)}
                        onRemoveBankFromChain={uid => void handleRemoveBankFromChain(uid)}
                        onMoveBankInChain={(uid, dir) => void handleMoveBankInChain(uid, dir)}
                        onChainEntryMidiBankChange={(uid, slot) =>
                            void handleChainEntryMidiBankChange(uid, slot)
                        }
                        onChainEntryRomModeToggle={(uid, isRom) =>
                            void handleChainEntryRomModeToggle(uid, isRom)
                        }
                        onDeleteStoredBank={bankId => void handleDeleteStoredBank(bankId)}
                        onAddMoreFiles={files => void handleAddMoreFiles(Array.from(files))}
                        onExportSf2={() => void handleExportSf2()}
                        xmiSequenceCount={activeXmi?.sequenceCount ?? 1}
                        xmiSequenceIndex={activeXmi?.sequenceIndex ?? 0}
                        xmiSequenceTitle={activeXmi?.sequenceTitle ?? ''}
                        hasXmiTriggers={activeXmi?.hasXmiTriggers ?? false}
                        muteXmiTriggers={muteXmiTriggers}
                        onXmiSequenceChange={handleXmiSequenceChange}
                        onToggleXmiTriggers={handleToggleXmiTriggers}
                    />
                )}

                {isEngineReady && (
                    <MidiChannelMixer
                        engineTitle="EMU8000 16-CH MIXER"
                        disabled={!isEngineReady || isLoadingFiles}
                        mutes={mutes}
                        solos={solos}
                        volumes={channelVolumes}
                        pans={channelPans}
                        peaks={channelPeaks}
                        programs={channelPrograms}
                        activeChannels={activeChannels}
                        isExpanded={isExpanded}
                        onToggleExpand={toggleExpanded}
                        onToggleMute={ch =>
                            setMutes(prev => prev.map((v, i) => (i === ch ? !v : v)))
                        }
                        onToggleSolo={ch =>
                            setSolos(prev => prev.map((v, i) => (i === ch ? !v : v)))
                        }
                        onVolumeChange={(ch, vol) => {
                            setUserVolumes(prev => prev.map((v, i) => (i === ch ? vol : v)));
                            awe32Synth.setChannelVolume(ch, vol);
                        }}
                        onPanChange={(ch, pan) => {
                            setChannelPans(prev => prev.map((v, i) => (i === ch ? pan : v)));
                            setUserPanOffsets(prev => prev.map((v, i) => (i === ch ? pan - 64 : v)));
                            awe32Synth.setChannelPan(ch, pan);
                        }}
                        onResetChannelPan={ch => {
                            setUserPanOffsets(prev => prev.map((v, i) => (i === ch ? 0 : v)));
                            setChannelPans(prev => prev.map((v, i) => (i === ch ? 64 : v)));
                            awe32Synth.resetChannelPan(ch);
                        }}
                        onAllOn={() => {
                            setMutes(Array(16).fill(false));
                            setSolos(Array(16).fill(false));
                        }}
                        onResetVolumes={() => {
                            setUserVolumes(Array(16).fill(100));
                            for (let ch = 0; ch < 16; ch++) {
                                awe32Synth.setChannelVolume(ch, 100);
                            }
                        }}
                        onResetPans={() => {
                            setUserPanOffsets(Array(16).fill(0));
                            setChannelPans(Array(16).fill(64));
                            for (let ch = 0; ch < 16; ch++) {
                                awe32Synth.resetChannelPan(ch);
                            }
                        }}
                        onToggleDrums={() =>
                            setMutes(prev => prev.map((v, i) => (i === 9 ? !v : v)))
                        }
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