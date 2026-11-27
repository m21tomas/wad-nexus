import React, { useEffect, useCallback } from 'react';
import DosProgressBar from './DosProgressBar';
import DosVolumeBar from './DosVolumeBar';
import { useAudioPlayer } from '../hooks/useAudioPlayer';
import type { ProfileType } from '../context/AudioPlayerContext';
import './ChiptunePlayer.css';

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
        setForcedPlay
    } = useAudioPlayer();

    const [availableBanks, setAvailableBanks] = React.useState<{ id: number; name: string }[]>([]);

    const stopPlayback = useCallback(() => {
        if (adlMidiInstance) {
            try {
                adlMidiInstance.stop();
            } catch (e) {
                console.warn('Klaida stabdant grojimą:', e);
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

    // Užkrauname bankų sąrašą pasirinkimų meniu (neliečiame paties grojančio variklio)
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
                console.error('Klaida gaunant MIDI bankus:', err);
            }
        };

        void setupPlayer();
        return () => { isMounted = false; };
    }, [adlMidiInstance, activeProfile, initAdlMidiEngine]);

    // 2. BANKO KEITIMAS (Vykdomas TIK vartotojui tiesiogiai paspaudus ant UI select)
    const handleBankChange = async (bankId: number) => {
        setSelectedBankId(bankId);
        if (adlMidiInstance) {
            try {
                await adlMidiInstance.setBank(bankId);
            } catch (e) {
                console.error('Klaida keičiant banką:', e);
            }
        }
    };

    const handleProfileChange = async (newProfile: ProfileType) => {
        stopPlayback();
        await initAdlMidiEngine(newProfile);
    };

    // 3. GROJIMO PRADŽIA
    const startPlayback = useCallback(async () => {
        if (!adlMidiInstance || !isEngineReady || !fileUrl) return;

        // Sustabdo kitus grojančius šaltinius (pvz. VGM / Juergen)
        stopAllAudio('midi');

        try {
            await adlMidiInstance.resume();

            if (adlMidiInstance.node) {
                const nativeCtx = adlMidiInstance.node.context as AudioContext;
                if (nativeCtx.state === 'suspended') {
                    await nativeCtx.resume();
                }
            }

            const response = await fetch(fileUrl);
            const arrayBuffer = await response.arrayBuffer();
            const info = await adlMidiInstance.loadMidi(arrayBuffer);

            // Banką nustatome TIK prieš naujos dainos paleidimą
            await adlMidiInstance.setBank(selectedBankId);
            adlMidiInstance.play();

            setPlaybackState(prev => ({
                ...prev,
                activeEngine: 'midi',
                isPlaying: true,
                isPaused: false,
                duration: info.duration * 1000,
                metaInfo: { title: fallbackTitle, author: `ADLMIDI (${activeProfile.toUpperCase()})` }
            }));
        } catch (error: unknown) {
            console.error('Klaida grojant MIDI failą:', error);
        }
    }, [adlMidiInstance, isEngineReady, fileUrl, stopAllAudio, selectedBankId, setPlaybackState, fallbackTitle, activeProfile]);

    const togglePause = useCallback(async () => {
        if (!adlMidiInstance || !playbackState.isPlaying) return;

        if (playbackState.isPaused) {
            await adlMidiInstance.resume();
            adlMidiInstance.play();
            setPlaybackState(prev => ({ ...prev, isPaused: false }));
        } else {
            await adlMidiInstance.suspend();
            setPlaybackState(prev => ({ ...prev, isPaused: true }));
        }
    }, [adlMidiInstance, playbackState.isPlaying, playbackState.isPaused, setPlaybackState]);

    const handleSeek = useCallback((targetSeconds: number) => {
        if (!adlMidiInstance) return;
        adlMidiInstance.seek(targetSeconds);
        setPlaybackState(prev => ({ ...prev, currentTime: targetSeconds }));
    }, [adlMidiInstance, setPlaybackState]);

    // 4. FORCED PLAY LOGIKA
    useEffect(() => {
        if (forcedPlay && isEngineReady) {
            const timer = setTimeout(() => {
                void startPlayback();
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

    return (
        <div className="dos-player-card">
            <div className="dos-border">
                <div className="dos-header-title" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span>libADLMIDI Native Player</span>

                    <div style={{ display: 'flex', gap: '5px' }}>
                        <select
                            value={selectedBankId}
                            onChange={(e) => void handleBankChange(Number(e.target.value))}
                            style={{ background: '#000', color: '#ff00ff', border: '1px solid #ff00ff', fontSize: '11px', cursor: 'pointer' }}
                        >
                            {availableBanks.length > 0 ? (
                                availableBanks.map((b) => (
                                    <option key={b.id} value={b.id}>
                                        {b.name}
                                    </option>
                                ))
                            ) : (
                                <option value={0}>Standard Bank</option>
                            )}
                        </select>

                        <select
                            value={activeProfile}
                            onChange={(e) => void handleProfileChange(e.target.value as ProfileType)}
                            style={{ background: '#000', color: '#00ff00', border: '1px solid #00ff00', fontSize: '11px', cursor: 'pointer' }}
                        >
                            <option value="nuked">Nuked OPL3</option>
                            <option value="dosbox">DosBox OPL3</option>
                            <option value="light">Light Engine</option>
                            <option value="full">Full Engine</option>
                        </select>
                    </div>
                </div>

                <div className="dos-screen">
                    <div className="dos-row">
                        <span className="dos-label">TITLE:</span>
                        <span className="dos-value text-green">{isThisActive ? playbackState.metaInfo.title : fallbackTitle}</span>
                    </div>
                    <div className="dos-row">
                        <span className="dos-label">PROFILE / BANK:</span>
                        <span className="dos-value text-cyan">{activeProfile.toUpperCase()} (ID: {selectedBankId})</span>
                    </div>
                    <div className="dos-row">
                        <span className="dos-label">TIME:</span>
                        <span className="dos-value text-yellow">{formatTime(isThisActive ? playbackState.currentTime : 0)} / {formatTime((isThisActive ? playbackState.duration : 0) / 1000)}</span>
                    </div>
                    <div className="dos-row">
                        <span className="dos-label">STATUS:</span>
                        <span className={`dos-value ${isThisActive && playbackState.isPlaying && !playbackState.isPaused ? 'text-blink' : ''}`}>
                            {!isEngineReady
                                ? 'LOADING WASM CORE...'
                                : isThisActive && playbackState.isPlaying
                                    ? playbackState.isPaused ? 'PAUSED' : 'PLAYING MIDI (NATIVE SEQUENCER)'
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
                    <div className="dos-controls">
                        {!isEngineReady ? (
                            <button className="dos-btn" disabled style={{ color: '#555', cursor: 'not-allowed' }}>
                                [ LOADING... ]
                            </button>
                        ) : (!playbackState.isPlaying || !isThisActive) ? (
                            <button className="dos-btn" onClick={() => void startPlayback()}>
                                [ PLAY ]
                            </button>
                        ) : null}
                        <button className="dos-btn text-red" onClick={stopPlayback}>[ STOP ]</button>
                        {isThisActive && !playbackState.isPaused && playbackState.isPlaying ? (
                            <button className="dos-btn text-yellow" onClick={() => void togglePause()}>[ PAUSE ]</button>
                        ) : isThisActive && playbackState.isPaused && playbackState.isPlaying ? (
                            <button className="dos-btn text-green" onClick={() => void togglePause()}>[ RESUME ]</button>
                        ) : null}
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