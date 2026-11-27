import { useEffect, useRef, useCallback } from 'react';
import './ChiptunePlayer.css';
import DosProgressBar from './DosProgressBar';
import DosVolumeBar from './DosVolumeBar';
import { useAudioPlayer } from '../hooks/useAudioPlayer';

interface ChiptunePlayerProps {
    fileUrl: string;
    fallbackTitle: string;
    forcedPlay?: boolean;
}

export default function ChiptunePlayer({ fileUrl, fallbackTitle, forcedPlay = false }: ChiptunePlayerProps) {
    const { 
        registerJuergenPlayer, 
        stopAllAudio, 
        playbackState, 
        setPlaybackState,
        updateVolume,
        setForcedPlay
    } = useAudioPlayer();

    const isEngineReady = Boolean(window.ScriptNodePlayer && window.backend_AdPlug);

    const fileUrlRef = useRef(fileUrl);
    useEffect(() => {
        fileUrlRef.current = fileUrl;
    }, [fileUrl]);

    const stopPlayback = useCallback(() => {
        const playerInstance = window.ScriptNodePlayer?.getInstance();

        if (playerInstance) {
            try {
                playerInstance.pause();
                const rawInstance = playerInstance as unknown as {
                    _gainNode?: GainNode;
                    _node?: AudioNode;
                };

                if (rawInstance._gainNode && rawInstance._gainNode.gain) {
                    rawInstance._gainNode.gain.value = 0;
                    rawInstance._gainNode.disconnect();
                }

                if (rawInstance._node) {
                    rawInstance._node.disconnect();
                }
            } catch (e) {
                console.warn("Klaida atjungiant GainNode:", e);
            }
        }

        setPlaybackState(prev => ({
            ...prev,
            activeEngine: null,
            isPlaying: false,
            isPaused: false,
            currentTime: 0
        }));
    }, [setPlaybackState]);

    const startPlayback = useCallback((forcePlay: boolean = false) => {
        if (!forcePlay && (playbackState.isPlaying || !isEngineReady)) return;

        // Atgaiviname AudioContext, jei jis buvo suspenduotas
        try {
            const audioCtx = typeof window.ScriptNodePlayer?.getWebAudioContext === 'function'
                ? window.ScriptNodePlayer.getWebAudioContext()
                : null;

            if (audioCtx && audioCtx.state === 'suspended') {
                void audioCtx.resume();
            }
        } catch (e) {
            console.warn("Klaida atgaivinant AudioContext:", e);
        }

        stopAllAudio('juergen');

        const backend = window.backend_AdPlug;
        if (!backend) return;

        if (typeof backend._assertSyncNodeReadiness !== 'function') {
            backend._assertSyncNodeReadiness = function () {};
        }

        const adapter = new AdPlugBackendAdapter();
        window.ScriptNodePlayer._setGlobalWebAudioCtx();

        const currentUrlToPlay = fileUrlRef.current;

        window.ScriptNodePlayer.createInstance(
            adapter,
            "",
            [],
            false,
            () => {
                const activeInstance = window.ScriptNodePlayer.getInstance();
                if (!activeInstance) return;

                registerJuergenPlayer(activeInstance);

                // KVIETIMAS SU TEISINGA ARGUMENTŲ SEKA:
                activeInstance.loadMusicFromURL(
                    currentUrlToPlay,                   // 1. url
                    { track: 0 },                       // 2. options
                    undefined,                          // 3. onCompletion
                    (failFile: string) => {             // 4. onFail
                        console.error("Nepavyko užkrauti per loadMusicFromURL:", failFile);
                        setPlaybackState(prev => ({ ...prev, isPlaying: false }));
                    },
                    undefined,                          // 5. onProgress
                    (readyFile: string) => {            // 6. onTrackReadyToPlay
                        console.log("Kūrinys paruoštas grojimui:", readyFile);
                        
                        const maxTime = activeInstance.getMaxPlaybackPosition();
                        
                        if (typeof activeInstance.setVolume === 'function') {
                            activeInstance.setVolume(playbackState.volume);
                        }

                        activeInstance.play();

                        let title = fallbackTitle;
                        let author = 'Unknown Composer';

                        if (activeInstance._backendAdapter) {
                            const info = activeInstance._backendAdapter.getSongInfoMeta();
                            const validTitle = typeof info.title === 'string' ? info.title.trim() : '';
                            const validAuthor = typeof info.author === 'string' ? info.author.trim() : '';
                            
                            if (validTitle) title = validTitle;
                            if (validAuthor) author = validAuthor;
                        }

                        setPlaybackState(prev => ({
                            ...prev,
                            activeEngine: 'juergen',
                            isPlaying: true,
                            isPaused: false,
                            duration: maxTime,
                            metaInfo: { title, author }
                        }));
                    }
                );
            },
            (track: string) => { console.log("Track ready:", track); },
            () => {
                setPlaybackState(prev => ({ ...prev, isPlaying: false, currentTime: 0 }));
            },
            undefined,
            undefined,
            4096
        );
    }, [playbackState.isPlaying, playbackState.volume, isEngineReady, stopAllAudio, registerJuergenPlayer, setPlaybackState, fallbackTitle]);

    useEffect(() => {
        if (forcedPlay && isEngineReady) {
            const timer = setTimeout(() => {
                stopPlayback();
                startPlayback(true);
                setForcedPlay(false); // Nuliejame būseną po paleidimo!
            }, 80);

            return () => clearTimeout(timer);
        }
    }, [fileUrl, forcedPlay, isEngineReady, startPlayback, stopPlayback, setForcedPlay]);

    function togglePause() {
        const playerInstance = window.ScriptNodePlayer.getInstance();
        if (!playerInstance || !playbackState.isPlaying) return;

        if (!playbackState.isPaused) {
            playerInstance.pause();
            setPlaybackState(prev => ({ ...prev, isPaused: true }));
        } else {
            playerInstance.resume();
            setPlaybackState(prev => ({ ...prev, isPaused: false }));
        }
    }

    const formatTime = (secs: number) => {
        const minutes = Math.floor(secs / 60);
        const remainingSeconds = secs % 60;
        return `${minutes}:${remainingSeconds < 10 ? '0' : ''}${remainingSeconds}`;
    };

    const isThisActive = playbackState.activeEngine === 'juergen' || playbackState.activeEngine === 'vgm';

    return (
        <div className="dos-player-card">
            <div className="dos-border">
                <div className="dos-header-title">webAdPlug OPL3 Engine v2.0</div>

                <div className="dos-screen">
                    <div className="dos-row">
                        <span className="dos-label">TITLE:</span>
                        <span className="dos-value text-green">{isThisActive ? playbackState.metaInfo.title : fallbackTitle}</span>
                    </div>
                    <div className="dos-row">
                        <span className="dos-label">AUTHOR:</span>
                        <span className="dos-value text-cyan">{isThisActive ? playbackState.metaInfo.author : '---'}</span>
                    </div>
                    <div className="dos-row">
                        <span className="dos-label">TIME:</span>
                        <span className="dos-value text-yellow">{formatTime(isThisActive ? playbackState.currentTime : 0)}</span>
                    </div>
                    <div className="dos-row">
                        <span className="dos-label">STATUS:</span>
                        <span className={`dos-value ${isThisActive && playbackState.isPlaying && !playbackState.isPaused ? 'text-blink' : ''}`}>
                            {!isEngineReady
                                ? 'LOADING OPL3 CORE...'
                                : isThisActive && playbackState.isPlaying
                                    ? playbackState.isPaused ? 'PAUSED' : 'REALTIME FM SYNTHESIS (WOODYOPL)'
                                    : 'STOPPED'}
                        </span>
                    </div>
                </div>

                <DosProgressBar
                    currentTime={isThisActive ? playbackState.currentTime : 0}
                    duration={isThisActive ? playbackState.duration : 0}
                    isPlaying={isThisActive && playbackState.isPlaying}
                    onSeek={(targetSeconds) => {
                        const playerInstance = window.ScriptNodePlayer.getInstance();
                        if (playerInstance) {
                            playerInstance.seekPlaybackPosition(targetSeconds * 1000);
                            setPlaybackState(prev => ({ ...prev, currentTime: targetSeconds }));
                        }
                    }}
                />

                <div className="dos-player-footer">
                    <div className="dos-controls">
                        {!isEngineReady ? (
                            <button className="dos-btn" disabled style={{ color: '#555', cursor: 'not-allowed' }}>
                                [ LOADING... ]
                            </button>
                        ) : (!playbackState.isPlaying || !isThisActive) ? (
                            <button className="dos-btn" onClick={() => startPlayback(false)}>
                                [ PLAY ]
                            </button>
                        ) : null}
                        
                        <button className="dos-btn text-red" onClick={stopPlayback}>[ STOP ]</button>
                        
                        {isThisActive && !playbackState.isPaused && playbackState.isPlaying ? (
                            <button className="dos-btn text-yellow" onClick={togglePause}>[ PAUSE ]</button>
                        ) : isThisActive && playbackState.isPaused && playbackState.isPlaying ? (
                            <button className="dos-btn text-green" onClick={togglePause}>[ RESUME ]</button>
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
}