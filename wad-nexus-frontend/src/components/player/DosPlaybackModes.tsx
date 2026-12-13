/**
 * @file DosPlaybackModes.tsx
 * @brief Winamp 2.x styled Repeat and All toggle buttons with green LED indicators.
 */

import React from 'react';
import { useAudioPlayer } from '../../hooks/useAudioPlayer';
import './DosPlaybackModes.css';

export const DosPlaybackModes: React.FC = () => {
    const {
        repeatMode,
        setRepeatMode,
        playAllMode,
        setPlayAllMode
    } = useAudioPlayer();

    return (
        <div className="dos-modes-group" role="group" aria-label="Playback loop and playlist modes">
            <label
                className={`winamp-toggle-btn ${repeatMode ? 'is-checked' : ''}`}
                title={
                    playAllMode
                        ? 'Repeat entire playlist continuously'
                        : 'Continuous seamless single-track loop'
                }
            >
                <input
                    type="checkbox"
                    className="dos-checkbox-input"
                    checked={repeatMode}
                    onChange={(e) => setRepeatMode(e.target.checked)}
                />
                <span className="winamp-toggle-led" aria-hidden="true" />
                <span className="winamp-toggle-text">REPEAT</span>
            </label>

            <label
                className={`winamp-toggle-btn ${playAllMode ? 'is-checked' : ''}`}
                title="Play all tracks in the active playlist sequentially"
            >
                <input
                    type="checkbox"
                    className="dos-checkbox-input"
                    checked={playAllMode}
                    onChange={(e) => setPlayAllMode(e.target.checked)}
                />
                <span className="winamp-toggle-led" aria-hidden="true" />
                <span className="winamp-toggle-text">ALL</span>
            </label>
        </div>
    );
};