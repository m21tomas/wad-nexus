/**
 * @file DigitalPlayer.tsx
 * @brief Native HTML5 <audio> + Web Audio API player UI for local digital files and remote audio URLs.
 */

import { useState, useEffect, useRef, useCallback, type FormEvent } from 'react';
import { useAudioPlayer } from '../../hooks/useAudioPlayer';
import { useUserMusic } from '../../hooks/useUserMusic';
import { getExtensionFromPath } from '../../context/UserMusicContext';
import {
    digitalAudioPlayer,
    probeRemoteAudioUrl
} from '../../services/digital/DigitalAudioPlayer';
import { WinampTransportControls } from '../player/WinampTransportControls';
import DosProgressBar from '../player/DosProgressBar';
import DosVolumeBar from '../player/DosVolumeBar';
import { DosPlaybackModes } from '../player/DosPlaybackModes';
import { StereoMonoIndicator } from '../player/StereoMonoIndicator';
import './DigitalPlayer.css';

interface DigitalPlayerProps {
    fileUrl: string;
    fileName?: string;
    fallbackTitle: string;
    fallbackArtist?: string;
    forcedPlay?: boolean;
}

const FORMAT_DISPLAY_NAMES: Record<string, string> = {
    flac: 'FLAC (LOSSLESS)',
    wav: 'WAV (PCM)',
    mp3: 'MP3 (MPEG AUDIO)',
    ogg: 'OGG (VORBIS / OPUS)',
    oga: 'OGG AUDIO',
    opus: 'OPUS (OGG)',
    m4a: 'M4A (MP4 AUDIO / AAC / ALAC)',
    mp4: 'MP4 (AUDIO TRACK)',
    aac: 'AAC (ADTS)',
    webm: 'WEBM (OPUS / VORBIS)',
    weba: 'WEBA (WEBM AUDIO)'
};

function resolveFormatLabel(fileName: string | undefined, fileUrl: string): string {
    const ext = getExtensionFromPath(fileName || fileUrl);
    if (!ext) return 'DIGITAL AUDIO STREAM';
    return FORMAT_DISPLAY_NAMES[ext] ?? `${ext.toUpperCase()} AUDIO`;
}

function resolveSourceLabel(fileUrl: string): string {
    const lower = fileUrl.toLowerCase();
    if (lower.startsWith('blob:')) return 'LOCAL FILE (DIRECT STREAM)';
    if (lower.startsWith('data:')) return 'INLINE DATA URI';
    try {
        const parsed = new URL(fileUrl, window.location.origin);
        return parsed.origin === window.location.origin
            ? `APP ASSET (${parsed.pathname})`
            : `REMOTE URL (${parsed.hostname})`;
    } catch {
        return 'AUDIO SOURCE';
    }
}

export function DigitalPlayer({
    fileUrl,
    fileName,
    fallbackTitle,
    fallbackArtist,
    forcedPlay = false
}: DigitalPlayerProps) {
    const {
        playbackState,
        setPlaybackState,
        stopAllAudio,
        updateVolume,
        repeatMode,
        playAllMode,
        notifyTrackEnded,
        notifyPreviousTrack,
        notifyNextTrack,
        registerStereoTap,
        setForcedPlay,
        setSelectedTrack
    } = useAudioPlayer();

    const { addCustomUrl } = useUserMusic();

    const [statusText, setStatusText] = useState<string>('READY');
    const [errorMsg, setErrorMsg] = useState<string | null>(null);
    const [sampleRateHz, setSampleRateHz] = useState<number | null>(null);
    const [urlInput, setUrlInput] = useState<string>('');
    const [urlError, setUrlError] = useState<string | null>(null);
    const [isCheckingUrl, setIsCheckingUrl] = useState<boolean>(false);

    const playbackStateRef = useRef(playbackState);
    const repeatModeRef = useRef(repeatMode);
    const playAllModeRef = useRef(playAllMode);
    const lastLoadedUrlRef = useRef<string>('');
    const fileUrlRef = useRef(fileUrl);
    const fallbackTitleRef = useRef(fallbackTitle);
    const fallbackArtistRef = useRef(fallbackArtist);

    const formatLabel = resolveFormatLabel(fileName, fileUrl);
    const sourceLabel = resolveSourceLabel(fileUrl);
    const formatLabelRef = useRef(formatLabel);

    useEffect(() => {
        playbackStateRef.current = playbackState;
        repeatModeRef.current = repeatMode;
        playAllModeRef.current = playAllMode;
        fileUrlRef.current = fileUrl;
        fallbackTitleRef.current = fallbackTitle;
        fallbackArtistRef.current = fallbackArtist;
        formatLabelRef.current = formatLabel;
    }, [playbackState, repeatMode, playAllMode, fileUrl, fallbackTitle, fallbackArtist, formatLabel]);

    const stopPlayback = useCallback((resetForcedPlay = true) => {
        digitalAudioPlayer.stop();
        if (resetForcedPlay) {
            setForcedPlay(false);
        }
        setStatusText('STOPPED');
        setPlaybackState((prev) =>
            prev.activeEngine === 'digital'
                ? {
                    ...prev,
                    activeEngine: null,
                    isPlaying: false,
                    isPaused: false,
                    currentTime: 0
                }
                : prev
        );
    }, [setForcedPlay, setPlaybackState]);

    const pausePlayback = useCallback(() => {
        digitalAudioPlayer.pause();
        setForcedPlay(false);
        setStatusText('PAUSED');
        setPlaybackState((prev) =>
            prev.activeEngine === 'digital'
                ? {
                    ...prev,
                    isPlaying: true,
                    isPaused: true
                }
                : prev
        );
    }, [setForcedPlay, setPlaybackState]);

    const startPlayback = useCallback(async (startSeconds = 0) => {
        setErrorMsg(null);
        setStatusText('LOADING...');

        stopAllAudio('digital');
        digitalAudioPlayer.setVolume(playbackStateRef.current.volume);

        const ctx = digitalAudioPlayer.ensureAudioGraph();
        setSampleRateHz(ctx.sampleRate);
        registerStereoTap(digitalAudioPlayer.getOutputNode());

        lastLoadedUrlRef.current = fileUrlRef.current;

        setPlaybackState((prev) => ({
            ...prev,
            activeEngine: 'digital',
            isPlaying: true,
            isPaused: false,
            currentTime: startSeconds,
            metaInfo: {
                title: fallbackTitleRef.current,
                author: fallbackArtistRef.current || 'Unknown Artist',
                format: formatLabelRef.current
            }
        }));

        await digitalAudioPlayer.loadAndPlay(fileUrlRef.current, startSeconds);
    }, [stopAllAudio, registerStereoTap, setPlaybackState]);

    const handlePlayButton = useCallback(async () => {
        const cur = playbackStateRef.current;
        if (cur.activeEngine === 'digital' && cur.isPaused) {
            setErrorMsg(null);
            digitalAudioPlayer.setVolume(cur.volume);
            const ctx = digitalAudioPlayer.ensureAudioGraph();
            setSampleRateHz(ctx.sampleRate);
            registerStereoTap(digitalAudioPlayer.getOutputNode());
            await digitalAudioPlayer.resume();
            return;
        }

        if (cur.activeEngine === 'digital' && cur.isPlaying && !cur.isPaused) {
            return;
        }

        await startPlayback(0);
    }, [registerStereoTap, startPlayback]);

    const handleSeek = useCallback((seconds: number) => {
        digitalAudioPlayer.seek(seconds);
        setPlaybackState((prev) =>
            prev.activeEngine === 'digital'
                ? { ...prev, currentTime: seconds }
                : prev
        );
    }, [setPlaybackState]);

    const handleUrlSubmit = async (e: FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        if (isCheckingUrl) return;
        setUrlError(null);

        const raw = urlInput.trim();
        if (!raw) {
            setUrlError('Enter a valid http:// or https:// audio stream link.');
            return;
        }

        setIsCheckingUrl(true);
        const probe = await probeRemoteAudioUrl(raw);
        setIsCheckingUrl(false);

        if (!probe.ok) {
            setUrlError(probe.reason ?? 'Audio URL is unreachable or blocked.');
            return;
        }

        const track = addCustomUrl(raw);
        if (!track) {
            setUrlError('Invalid URL. Enter a valid http:// or https:// audio stream link.');
            return;
        }

        setUrlInput('');
        setSelectedTrack(track);
        setForcedPlay(true);
    };

    // Wire singleton audio engine callbacks
    useEffect(() => {
        digitalAudioPlayer.setCallbacks({
            onMetadata: ({ durationMs }) => {
                setPlaybackState((prev) => ({
                    ...prev,
                    duration: durationMs
                }));
            },
            onTimeUpdate: (currentTimeSeconds, durationMs) => {
                setPlaybackState((prev) => {
                    if (prev.activeEngine !== 'digital') return prev;
                    return {
                        ...prev,
                        currentTime: currentTimeSeconds,
                        duration: durationMs > 0 ? durationMs : prev.duration
                    };
                });
            },
            onPlayStateChange: (state) => {
                if (state === 'playing') {
                    setStatusText('PLAYING');
                    setPlaybackState((prev) => ({
                        ...prev,
                        activeEngine: 'digital',
                        isPlaying: true,
                        isPaused: false,
                        metaInfo: {
                            title: fallbackTitleRef.current,
                            author: fallbackArtistRef.current || 'Unknown Artist',
                            format: formatLabelRef.current
                        }
                    }));
                } else if (state === 'paused') {
                    setStatusText('PAUSED');
                    setPlaybackState((prev) =>
                        prev.activeEngine === 'digital'
                            ? { ...prev, isPlaying: true, isPaused: true }
                            : prev
                    );
                } else {
                    setStatusText('STOPPED');
                }
            },
            onEnded: () => {
                if (repeatModeRef.current && !playAllModeRef.current) {
                    void startPlayback(0);
                    return;
                }

                if (playAllModeRef.current) {
                    setStatusText('NEXT TRACK...');
                    setPlaybackState((prev) =>
                        prev.activeEngine === 'digital'
                            ? { ...prev, activeEngine: null, isPlaying: false, isPaused: false, currentTime: 0 }
                            : prev
                    );
                    notifyTrackEnded();
                    return;
                }

                stopPlayback(true);
            },
            onError: (err) => {
                const isRemote =
                    /^https?:\/\//i.test(err.url) &&
                    (() => {
                        try {
                            return new URL(err.url).origin !== window.location.origin;
                        } catch {
                            return false;
                        }
                    })();

                const details =
                    err.code === 4 && isRemote
                        ? ' (Remote server may block CORS, link may have expired, or format is unsupported.)'
                        : err.code === 3 || err.code === 4
                            ? ' (ffmpeg.wasm fallback for unsupported codecs arrives in Part 2.)'
                            : '';

                setErrorMsg(`${err.message}${details}`);
                setStatusText('ERROR');
                setPlaybackState((prev) =>
                    prev.activeEngine === 'digital'
                        ? { ...prev, activeEngine: null, isPlaying: false, isPaused: false, currentTime: 0 }
                        : prev
                );
            }
        });

        return () => {
            digitalAudioPlayer.stop();
            digitalAudioPlayer.setCallbacks(null);
        };
    }, [notifyTrackEnded, setPlaybackState, startPlayback, stopPlayback]);

    // Listen to global stop-all and Media Session pause events
    useEffect(() => {
        const handleStopAll = (e: Event) => {
            const customEvent = e as CustomEvent<{ source?: string }>;
            if (customEvent.detail?.source !== 'digital') {
                digitalAudioPlayer.stop();
                setStatusText('READY');
                setPlaybackState((prev) =>
                    prev.activeEngine === 'digital'
                        ? { ...prev, activeEngine: null, isPlaying: false, isPaused: false, currentTime: 0 }
                        : prev
                );
            }
        };

        const handleMediaPause = () => {
            if (playbackStateRef.current.activeEngine === 'digital') {
                pausePlayback();
            }
        };

        window.addEventListener('wadnexus-stop-all-audio', handleStopAll);
        window.addEventListener('wadnexus-media-pause', handleMediaPause);
        return () => {
            window.removeEventListener('wadnexus-stop-all-audio', handleStopAll);
            window.removeEventListener('wadnexus-media-pause', handleMediaPause);
        };
    }, [pausePlayback, setPlaybackState]);

    // Load metadata on track selection, or autoplay / resume on forcedPlay
    useEffect(() => {
        const isSameLoadedUrl = lastLoadedUrlRef.current === fileUrl;
        const cur = playbackStateRef.current;

        if (forcedPlay) {
            if (isSameLoadedUrl && cur.activeEngine === 'digital' && cur.isPaused) {
                void handlePlayButton();
            } else {
                void startPlayback(0);
            }
            return;
        }

        if (!isSameLoadedUrl) {
            lastLoadedUrlRef.current = fileUrl;
            setErrorMsg(null);
            setStatusText('READY');
            digitalAudioPlayer.setVolume(cur.volume);
            digitalAudioPlayer.load(fileUrl, 0);
            setPlaybackState((prev) => ({
                ...prev,
                currentTime: 0,
                duration: 0,
                metaInfo: {
                    title: fallbackTitle,
                    author: fallbackArtist || 'Unknown Artist',
                    format: formatLabel
                }
            }));
        }
    }, [
        fileUrl,
        forcedPlay,
        fallbackTitle,
        fallbackArtist,
        formatLabel,
        handlePlayButton,
        startPlayback,
        setPlaybackState
    ]);

    const isThisActive = playbackState.activeEngine === 'digital';
    const displayCurrentTime = isThisActive ? playbackState.currentTime : 0;
    const displayDurationMs = playbackState.duration;

    return (
        <fieldset className="digital-player-shell">
            <legend className="digital-player-legend">
                Digital Audio Player (HTML5 + Web Audio)
            </legend>

            <div className="digital-readout-panel">
                <div className="digital-readout-row">
                    <span className="digital-readout-label">TITLE:</span>
                    <span className="digital-readout-value is-title">{fallbackTitle}</span>
                </div>

                <div className="digital-readout-row">
                    <span className="digital-readout-label">ARTIST:</span>
                    <span className="digital-readout-value is-artist">
                        {fallbackArtist || 'Unknown Artist'}
                    </span>
                </div>

                <div className="digital-readout-row">
                    <span className="digital-readout-label">FORMAT:</span>
                    <span className="digital-readout-value is-format">{formatLabel}</span>
                    <StereoMonoIndicator variant="boxed" />
                </div>

                <div className="digital-readout-row">
                    <span className="digital-readout-label">SOURCE:</span>
                    <span className="digital-readout-value is-source">{sourceLabel}</span>
                </div>

                <div className="digital-readout-row">
                    <span className="digital-readout-label">STATUS:</span>
                    <span className={`digital-readout-value is-status ${errorMsg ? 'is-error' : ''}`}>
                        {statusText}
                        {sampleRateHz ? ` @ ${(sampleRateHz / 1000).toFixed(sampleRateHz % 1000 === 0 ? 0 : 1)} kHz` : ''}
                    </span>
                </div>
            </div>

            {errorMsg && <div className="digital-error-banner">{errorMsg}</div>}

            <DosProgressBar
                currentTime={displayCurrentTime}
                duration={displayDurationMs}
                isPlaying={isThisActive && playbackState.isPlaying}
                onSeek={handleSeek}
            />

            <div className="digital-controls-row">
                <WinampTransportControls
                    isPlaying={isThisActive && playbackState.isPlaying && !playbackState.isPaused}
                    isPaused={isThisActive && playbackState.isPaused}
                    onPrevious={notifyPreviousTrack}
                    onPlay={() => void handlePlayButton()}
                    onPause={pausePlayback}
                    onStop={() => stopPlayback(true)}
                    onNext={notifyNextTrack}
                />

                <DosPlaybackModes />

                <div className="digital-volume-wrap">
                    <DosVolumeBar volume={playbackState.volume} onVolumeChange={updateVolume} />
                </div>
            </div>

            <form className="digital-url-form" onSubmit={(e) => void handleUrlSubmit(e)}>
                <label className="digital-url-label" htmlFor="digital-url-input">
                    URL:
                </label>
                <input
                    id="digital-url-input"
                    type="url"
                    value={urlInput}
                    disabled={isCheckingUrl}
                    onChange={(e) => {
                        setUrlInput(e.target.value);
                        if (urlError) setUrlError(null);
                    }}
                    placeholder="https://example.com/track.flac (or .mp3, .ogg, .m4a, .opus, .wav)"
                    className="digital-url-input"
                />
                <button type="submit" className="digital-url-btn" disabled={isCheckingUrl}>
                    {isCheckingUrl ? '[ CHECKING... ]' : '[ LOAD URL ]'}
                </button>
            </form>

            {urlError && <div className="digital-url-error">{urlError}</div>}
        </fieldset>
    );
}