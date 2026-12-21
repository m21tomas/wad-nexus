/**
 * @file SC55LcdDisplay.tsx
 * @brief Live HTML5 Canvas renderer for the emulated Roland SC-55 741x268 dot-matrix LCD.
 */

import React, { useEffect, useRef } from 'react';
import type { SC55LcdBufferInfo, SC55RomSetType } from '../../services/synths/SC55Synth';
import './SC55LcdDisplay.css';

interface SC55LcdDisplayProps {
    /** True once the WASM core and ROMs are initialized. */
    isEngineReady: boolean;
    /** True while ROM binaries are being loaded and booted. */
    isLoadingRom: boolean;
    /** Active ROM revision ('sc55_v1.21' or 'mkII') to trigger static frame refresh on switch. */
    romSet: SC55RomSetType;
    /** True while MIDI playback is active (runs 60 FPS loop; renders static frame when idle). */
    isPlaying: boolean;
    /** Current playback second (triggers static redraw on seek while paused). */
    currentTime: number;
    /** Button press trigger to refresh the LCD display. */
    refreshTrigger?: number
    /** Callback returning current WASM LCD buffer pointer and dimensions. */
    getLcdBufferInfo: () => SC55LcdBufferInfo | null;
    /** Optional subscription notified whenever the worklet pushes a new LCD frame. */
    subscribeLcdFrame?: (listener: () => void) => () => void;
}

export const SC55LcdDisplay: React.FC<SC55LcdDisplayProps> = ({
    isEngineReady,
    isLoadingRom,
    romSet,
    isPlaying,
    currentTime,
    refreshTrigger,
    getLcdBufferInfo,
    subscribeLcdFrame
}) => {
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const imageDataRef = useRef<ImageData | null>(null);
    const dst32Ref = useRef<Uint32Array | null>(null);
    const heapU32Ref = useRef<Uint32Array | null>(null);
    const rafIdRef = useRef<number | null>(null);
    const paintFrameRef = useRef<(() => void) | null>(null);

    useEffect(() => {
        if (!isEngineReady || isLoadingRom) return;

        const paintFrame = () => {
            const canvas = canvasRef.current;
            const info = getLcdBufferInfo();

            if (canvas && info && info.ptr >= 0 && info.heapU8) {
                const { ptr, width, height, stridePixels, heapU8 } = info;

                if (canvas.width !== width || canvas.height !== height) {
                    canvas.width = width;
                    canvas.height = height;
                    imageDataRef.current = null;
                    dst32Ref.current = null;
                }

                const ctx = canvas.getContext('2d', { alpha: false });
                if (ctx) {
                    if (!imageDataRef.current || !dst32Ref.current) {
                        const imgData = ctx.createImageData(width, height);
                        imageDataRef.current = imgData;
                        dst32Ref.current = new Uint32Array(imgData.data.buffer);
                    }

                    // Reuse Uint32Array view unless WASM memory buffer grew and detached
                    if (!heapU32Ref.current || heapU32Ref.current.buffer !== heapU8.buffer) {
                        heapU32Ref.current = new Uint32Array(heapU8.buffer);
                    }

                    const src32 = heapU32Ref.current;
                    const dst32 = dst32Ref.current;
                    const baseIndex = ptr >>> 2; // Convert byte offset to uint32 index

                    for (let y = 0; y < height; y++) {
                        const srcRow = baseIndex + y * stridePixels;
                        const dstRow = y * width;
                        for (let x = 0; x < width; x++) {
                            // BGR888 (0x00BBGGRR) -> opaque RGBA [R, G, B, 0xFF]
                            dst32[dstRow + x] = src32[srcRow + x] | 0xff000000;
                        }
                    }

                    ctx.putImageData(imageDataRef.current, 0, 0);
                }
            }
        };

        paintFrameRef.current = paintFrame;

        const renderFrame = () => {
            paintFrame();
            if (isPlaying) {
                rafIdRef.current = window.requestAnimationFrame(renderFrame);
            }
        };

        renderFrame();

        return () => {
            if (rafIdRef.current !== null) {
                window.cancelAnimationFrame(rafIdRef.current);
                rafIdRef.current = null;
            }
        };
    }, [isEngineReady, isLoadingRom, romSet, isPlaying, currentTime, refreshTrigger, getLcdBufferInfo]);

    useEffect(() => {
        if (!isEngineReady || isLoadingRom || !subscribeLcdFrame) return;
        return subscribeLcdFrame(() => {
            paintFrameRef.current?.();
        });
    }, [isEngineReady, isLoadingRom, subscribeLcdFrame]);

    return (
        <div className="sc55-lcd-chassis-section">
            <div className="sc55-lcd-bezel-frame">
                <div className="sc55-lcd-top-legend">
                    <div className="sc55-lcd-top-left-labels">
                        <span>PART</span>
                        <span>INSTRUMENT</span>
                    </div>
                    <span className="sc55-roland-badge">Roland</span>
                </div>

                <div className="sc55-lcd-screen-recess">
                    <canvas
                        ref={canvasRef}
                        className="sc55-lcd-canvas"
                        width={741}
                        height={268}
                    />
                </div>

                <div className="sc55-lcd-bottom-legend">
                    <span className="sc55-sound-canvas-badge">
                        SOUND <em>Canvas</em>
                    </span>
                    <span className="sc55-part-gs-badge">
                        PART <strong className="sc55-gs-mark">GS</strong>
                    </span>
                </div>
            </div>
        </div>
    );
};