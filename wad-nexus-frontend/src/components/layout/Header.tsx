import { useState, useEffect, useRef, useCallback } from 'react';
import './Header.css';

type DoomguyState = 'STRAIGHT' | 'LEFT' | 'RIGHT' | 'EVIL_GRIN' | 'OOF';

const MARINE_SPRITES: Record<DoomguyState, string> = {
    STRAIGHT: '/sprites/MarineHead/STFST01.png',
    LEFT: '/sprites/MarineHead/STFST02.png',
    RIGHT: '/sprites/MarineHead/STFST00.png',
    EVIL_GRIN: '/sprites/MarineHead/STFEVL0.png',
    OOF: '/sprites/MarineHead/STFOUCH0.png',
};

const CANVAS_SIZE = 90; // 75% of the 120px circle diameter (as with the previous CSS)

export default function Header() {
    const [doomguyState, setDoomguyState] = useState<DoomguyState>('STRAIGHT');
    const [spritesReady, setSpritesReady] = useState<boolean>(false);

    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const spriteCacheRef = useRef(new Map<DoomguyState, HTMLImageElement>());
    const stateRef = useRef<DoomguyState>('STRAIGHT');
    const oofTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    const drawHead = useCallback((state: DoomguyState) => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        const img = spriteCacheRef.current.get(state) ?? spriteCacheRef.current.get('STRAIGHT');
        if (!img) return;

        ctx.clearRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);
        ctx.imageSmoothingEnabled = false;

        // Maintain original sprite proportions (object-fit: contain)
        const scale = Math.min(CANVAS_SIZE / img.naturalWidth, CANVAS_SIZE / img.naturalHeight);
        const drawWidth = Math.round(img.naturalWidth * scale);
        const drawHeight = Math.round(img.naturalHeight * scale);
        const offsetX = Math.round((CANVAS_SIZE - drawWidth) / 2);
        const offsetY = Math.round((CANVAS_SIZE - drawHeight) / 2);

        ctx.drawImage(img, offsetX, offsetY, drawWidth, drawHeight);
    }, []);

    // 1. Single load of all 5 head sprites and decode them into memory
    useEffect(() => {
        let isCancelled = false;

        const preloadSprites = async () => {
            const entries = Object.entries(MARINE_SPRITES) as [DoomguyState, string][];
            const cache = spriteCacheRef.current;

            await Promise.all(
                entries.map(async ([key, url]) => {
                    if (cache.has(key)) return;
                    const img = new Image();
                    img.src = url;
                    try {
                        await img.decode();
                        if (!isCancelled) {
                            cache.set(key, img);
                        }
                    } catch {
                        // Ignore, if a specific file is not accessible
                    }
                })
            );

            if (!isCancelled) {
                setSpritesReady(true);
            }
        };

        preloadSprites();
        return () => {
            isCancelled = true;
        };
    }, []);

    // 2. Redrawing the canvas whenever the state changes or the sprites have loaded.
    useEffect(() => {
        stateRef.current = doomguyState;
        if (spritesReady) {
            drawHead(doomguyState);
        }
    }, [doomguyState, spritesReady, drawHead]);

    // 3. Blinking animation loop (works without any network requests)
    useEffect(() => {
        if (!spritesReady) return;

        const interval = setInterval(() => {
            if (stateRef.current === 'OOF') return;

            const rand = Math.random();
            if (rand < 0.7) {
                setDoomguyState('STRAIGHT');
            } else if (rand < 0.85) {
                setDoomguyState('LEFT');
            } else {
                setDoomguyState('RIGHT');
            }
        }, 1000);

        return () => {
            clearInterval(interval);
            if (oofTimerRef.current) {
                clearTimeout(oofTimerRef.current);
            }
        };
    }, [spritesReady]);

    const handleHeadClick = () => {
        if (oofTimerRef.current) {
            clearTimeout(oofTimerRef.current);
        }
        setDoomguyState('OOF');
        oofTimerRef.current = setTimeout(() => {
            oofTimerRef.current = null;
            setDoomguyState('STRAIGHT');
        }, 1500);
    };

    return (
        <header className="doom-header">
            <h1 className="doom-header-title">
                Wadnexus
            </h1>

            <div
                className="doomguy-status-bar"
                onClick={handleHeadClick}
            >
                <canvas
                    ref={canvasRef}
                    width={CANVAS_SIZE}
                    height={CANVAS_SIZE}
                    className="MarineHeadSprite"
                    aria-label="Doom Marine Status"
                />
            </div>
        </header>
    );
}