/**
 * @file StereoMonoIndicator.tsx
 * @brief Authentic Winamp 2.x MONO / STEREO real-time Web Audio channel-difference indicator
 *        with per-track stereo latch behavior.
 */

import React, { useEffect, useState } from 'react';
import { useAudioPlayer } from '../../hooks/useAudioPlayer';
import './StereoMonoIndicator.css';

type ActiveChannelMode = 'mono' | 'stereo';
type ChannelMode = 'off' | ActiveChannelMode;

interface StereoMonoIndicatorProps {
    variant?: 'boxed' | 'plain';
}

export const StereoMonoIndicator: React.FC<StereoMonoIndicatorProps> = ({ variant = 'boxed' }) => {
    const { playbackState, stereoTapNode } = useAudioPlayer();
    const [detectedMode, setDetectedMode] = useState<ActiveChannelMode>('mono');

    const isActivelyPlaying = playbackState.isPlaying && !playbackState.isPaused;
    const canAnalyze = isActivelyPlaying && Boolean(stereoTapNode);

    // Unique per-track key so switching songs resets the stereo latch cleanly
    const trackKey = `${playbackState.activeEngine ?? ''}:${playbackState.metaInfo.title ?? ''}:${playbackState.duration}`;

    useEffect(() => {
        if (!canAnalyze || !stereoTapNode) return;

        const ctx = stereoTapNode.context as AudioContext;
        if (!ctx || ctx.state === 'closed') return;

        const splitter = ctx.createChannelSplitter(2);
        const analyserL = ctx.createAnalyser();
        const analyserR = ctx.createAnalyser();

        analyserL.fftSize = 256;
        analyserR.fftSize = 256;

        const bufferL = new Float32Array(analyserL.fftSize);
        const bufferR = new Float32Array(analyserR.fftSize);

        try {
            // Parallel passive tap — zero latency impact on main audio output
            stereoTapNode.connect(splitter);
            splitter.connect(analyserL, 0);
            splitter.connect(analyserR, 1);
        } catch {
            return;
        }

        // Per-track Winamp-style latch: once stereo is detected, stay stereo until track changes
        let isStereoLatched = false;

        const intervalId = window.setInterval(() => {
            if (isStereoLatched) return;

            analyserL.getFloatTimeDomainData(bufferL);
            analyserR.getFloatTimeDomainData(bufferR);

            let maxSignal = 0;
            let maxDiff = 0;

            for (let i = 0; i < bufferL.length; i++) {
                const l = bufferL[i];
                const r = bufferR[i];
                const absL = l < 0 ? -l : l;
                const absR = r < 0 ? -r : r;
                if (absL > maxSignal) maxSignal = absL;
                if (absR > maxSignal) maxSignal = absR;

                const diff = l - r;
                const absDiff = diff < 0 ? -diff : diff;
                if (absDiff > maxDiff) maxDiff = absDiff;
            }

            if (maxDiff > 0.0005) {
                isStereoLatched = true;
                setDetectedMode('stereo');
            } else if (maxSignal > 0.0002) {
                setDetectedMode('mono');
            }
        }, 160);

        return () => {
            window.clearInterval(intervalId);
            try {
                stereoTapNode.disconnect(splitter);
                splitter.disconnect();
            } catch {
                // Ignore disconnect errors if node was already torn down
            }
        };
    }, [canAnalyze, stereoTapNode, trackKey]);

    // Derived state during render — zero cascading renders when playback stops
    const channelMode: ChannelMode = canAnalyze ? detectedMode : 'off';

    return (
        <div
            className={`winamp-channel-indicator ${variant === 'plain' ? 'is-plain' : ''}`}
            title={
                channelMode === 'stereo'
                    ? 'Stereo output detected (L ≠ R)'
                    : channelMode === 'mono'
                        ? 'Mono output detected (L = R)'
                        : 'Audio output idle'
            }
            aria-label={`Channel mode: ${channelMode}`}
        >
            <span className={`winamp-ch-label ${channelMode === 'mono' ? 'is-lit' : ''}`}>
                mono
            </span>
            <span className={`winamp-ch-label ${channelMode === 'stereo' ? 'is-lit' : ''}`}>
                stereo
            </span>
        </div>
    );
};