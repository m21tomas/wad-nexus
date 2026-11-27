import React, { useRef } from 'react';

interface DosVolumeBarProps {
    volume: number; // Value from 0 to 1
    onVolumeChange: (newVolume: number) => void;
}

export default function DosVolumeBar({ volume, onVolumeChange }: DosVolumeBarProps) {
    const barRef = useRef<HTMLDivElement>(null);
    const blocksCount = 20; // Number of characters in the bar between MIN and MAX

    // Ensuringthat volume is always between 0 and 1 (e.g. if 80 comes in, it will convert to 1.0)
    const normalizedVolume = Math.max(0, Math.min(1, volume > 1 ? volume / 100 : volume));

    // Calculate the number of active blocks
    const activeBlocks = Math.max(0, Math.min(blocksCount, Math.round(normalizedVolume * blocksCount)));
    const inactiveBlocks = Math.max(0, blocksCount - activeBlocks);
    const volumePercentage = Math.round(normalizedVolume * 100);

    const handleVolumeClick = (e: React.MouseEvent<HTMLDivElement>) => {
        if (!barRef.current) return;

        const rect = barRef.current.getBoundingClientRect();
        const clickX = e.clientX - rect.left; // Click point px
        const width = rect.width;

        // Proportion from 0.0 to 1.0
        const percentage = Math.max(0, Math.min(1, clickX / width));

        // Round to the nearest 5% (or keep precise, but retro style looks better with 0.05 step)
        const steppedVolume = Math.round(percentage * blocksCount) / blocksCount;
        onVolumeChange(steppedVolume);
    };

    return (
        <div className="dos-volume-wrapper">
            <div className="dos-volume-header">
                <span className="dos-volume-title">MASTER VOLUME</span>
                <span className="dos-volume-percentage">[{volumePercentage.toString().padStart(3, ' ')}%]</span>
            </div>

            <div className="dos-volume-control">
                <span
                    className="dos-volume-limit clickable"
                    onClick={() => onVolumeChange(0.0)}
                    title="Mute">MIN </span>

                {/* ref placed directly on the element, which compresses exactly to the character width */}
                <span
                    className="dos-volume-bar"
                    ref={barRef}
                    onClick={handleVolumeClick}
                >
                    <span className="volume-filled">{'█'.repeat(activeBlocks)}</span>
                    <span className="volume-empty">{'░'.repeat(inactiveBlocks)}</span>
                </span>

                <span
                    className="dos-volume-limit clickable"
                    onClick={() => onVolumeChange(1.0)}
                    title="Max Volume"> MAX</span>
            </div>
        </div>
    );
}