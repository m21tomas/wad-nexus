/**
 * @file WinampTransportControls.tsx
 * @brief Classic Winamp-style 5-button transport bar (Previous, Play, Pause, Stop, Next).
 */

import React from 'react';

interface WinampTransportControlsProps {
    isPlaying: boolean;
    isPaused: boolean;
    disabled?: boolean;
    onPrevious?: () => void;
    onPlay: () => void;
    onPause: () => void;
    onStop: () => void;
    onNext?: () => void;
}

export const WinampTransportControls: React.FC<WinampTransportControlsProps> = ({
    isPlaying,
    isPaused,
    disabled = false,
    onPrevious,
    onPlay,
    onPause,
    onStop,
    onNext
}) => {
    return (
        <div className="winamp-transport" role="group" aria-label="Playback transport controls">
            {/* Previous Track */}
            <button
                type="button"
                className="winamp-btn"
                onClick={onPrevious}
                disabled={disabled || !onPrevious}
                title="Previous Track"
                aria-label="Previous Track"
            >
                <svg viewBox="0 0 16 16">
                    <rect x="2" y="3" width="2" height="10" />
                    <polygon points="9,3 4,8 9,13" />
                    <polygon points="14,3 9,8 14,13" />
                </svg>
            </button>

            {/* Play / Resume */}
            <button
                type="button"
                className={`winamp-btn ${isPlaying ? 'is-active' : ''}`}
                onClick={onPlay}
                disabled={disabled}
                title={isPaused ? 'Resume' : 'Play'}
                aria-label="Play"
            >
                <svg viewBox="0 0 16 16">
                    <polygon points="4,2.5 13.5,8 4,13.5" />
                </svg>
            </button>

            {/* Pause */}
            <button
                type="button"
                className={`winamp-btn ${isPaused ? 'is-active' : ''}`}
                onClick={onPause}
                disabled={disabled || (!isPlaying && !isPaused)}
                title={isPaused ? 'Resume' : 'Pause'}
                aria-label="Pause"
            >
                <svg viewBox="0 0 16 16">
                    <rect x="3.5" y="3" width="3" height="10" />
                    <rect x="9.5" y="3" width="3" height="10" />
                </svg>
            </button>

            {/* Stop */}
            <button
                type="button"
                className="winamp-btn"
                onClick={onStop}
                disabled={disabled}
                title="Stop"
                aria-label="Stop"
            >
                <svg viewBox="0 0 16 16">
                    <rect x="3.5" y="3.5" width="9" height="9" />
                </svg>
            </button>

            {/* Next Track */}
            <button
                type="button"
                className="winamp-btn"
                onClick={onNext}
                disabled={disabled || !onNext}
                title="Next Track"
                aria-label="Next Track"
            >
                <svg viewBox="0 0 16 16">
                    <polygon points="2,3 7,8 2,13" />
                    <polygon points="7,3 12,8 7,13" />
                    <rect x="12" y="3" width="2" height="10" />
                </svg>
            </button>
        </div>
    );
};