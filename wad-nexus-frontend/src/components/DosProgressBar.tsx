import React, { useRef } from 'react';

interface DosProgressBarProps {
    currentTime: number; // in seconds
    duration: number;    // in milliseconds
    isPlaying: boolean;
    onSeek: (seconds: number) => void;
}

export default function DosProgressBar({ currentTime, duration, isPlaying, onSeek }: DosProgressBarProps) {
    const totalSeconds = Math.floor(duration / 1000) || 1; // for calculating the total duration in seconds
    const blocksCount = 40; // How many total plates will be on the bar

    // Calculating how many plates should be active (green) at this time
    const activeBlocks = isPlaying
        ? Math.round((currentTime / totalSeconds) * blocksCount)
        : 0;


    // Creatinga reference (ref) specifically for the plate wrapper
    const blocksWrapperRef = useRef<HTMLDivElement>(null);

    // This function will allow reacting to clicks anywhere on the progress bar
    const handleBarClick = (e: React.MouseEvent<HTMLDivElement>) => {
        if (!isPlaying || !blocksWrapperRef.current) return;

        const rect = blocksWrapperRef.current.getBoundingClientRect();
        const clickX = e.clientX - rect.left; // Click point in pixels from the left edge
        const width = rect.width; // Total width of the progress bar in pixels

        // Proportion from 0 to 1
        const percentage = Math.max(0, Math.min(1, clickX / width));
        const targetSeconds = Math.floor(percentage * totalSeconds);

        onSeek(targetSeconds);
    };

    return (
        <div
            className={`dos-progress-container ${!isPlaying ? 'disabled' : ''}`}>
            {/* Time on the left */}
            <span className="dos-time">
                {Math.floor(currentTime / 60)}:{Math.floor(currentTime % 60).toString().padStart(2, '0')}
            </span>

            {/* Plate bar */}
            <div 
                className="dos-blocks-wrapper"
                ref={blocksWrapperRef}
                onClick={handleBarClick}
                style={{ cursor: isPlaying ? 'pointer' : 'not-allowed' }}
            >
                {Array.from({ length: blocksCount }).map((_, index) => {
                    const isActive = index < activeBlocks;
                    return (
                        <div
                            key={index}
                            className={`dos-block ${isActive ? 'active' : 'inactive'}`}
                        />
                    );
                })}
            </div>

            {/* Time on the right */}
            <span className="dos-time">
                {Math.floor(duration / 60000)}:{Math.floor((duration % 60000) / 1000).toString().padStart(2, '0')}
            </span>
        </div>
    );
}