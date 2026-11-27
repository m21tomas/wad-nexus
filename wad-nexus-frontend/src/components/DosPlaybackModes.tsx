/**
 * @file DosPlaybackModes.tsx
 * @brief DOS-styled Repeat and All playback mode checkboxes shared across all audio players.
 */

import React from 'react';
import { useAudioPlayer } from '../hooks/useAudioPlayer';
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
                className={`dos-checkbox-label ${repeatMode ? 'is-checked' : ''}`}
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
                <span className="dos-checkbox-box">[{repeatMode ? 'X' : ' '}]</span>
                <span>REPEAT</span>
            </label>

            <label
                className={`dos-checkbox-label ${playAllMode ? 'is-checked' : ''}`}
                title="Play all tracks in the active playlist sequentially"
            >
                <input
                    type="checkbox"
                    className="dos-checkbox-input"
                    checked={playAllMode}
                    onChange={(e) => setPlayAllMode(e.target.checked)}
                />
                <span className="dos-checkbox-box">[{playAllMode ? 'X' : ' '}]</span>
                <span>ALL</span>
            </label>
        </div>
    );
};