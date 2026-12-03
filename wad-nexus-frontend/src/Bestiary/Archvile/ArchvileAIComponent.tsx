import React, { useState, useEffect, useRef, useCallback } from 'react';
import { ARCHVILE_DATA } from './Archvile';
import { ARCHVILE_SOUNDS } from './Archvile_Sounds';
import { ARCHVILE_METRICS } from './Archvile_Metrics';

const getRandomSeconds = (min: number, max: number) => Math.random() * (max - min) + min;

const CANVAS_WIDTH = 280;
const CANVAS_HEIGHT = 320;
const SCALE_X = 2.5;
const SCALE_Y = 2.5 * 1.2; // Authentic Doom 320x200 -> 4:3 pixel aspect ratio
const GROUND_ANCHOR_X = Math.round(CANVAS_WIDTH / 2); // 140px
const GROUND_ANCHOR_Y = CANVAS_HEIGHT - 16; // 304px (fixed floor line)

export const FullAIArchvileViewer: React.FC = () => {
    const [currentStatus, setCurrentStatus] = useState<keyof typeof ARCHVILE_DATA>('Spawn');
    const [currentFrameIndex, setCurrentFrameIndex] = useState<number>(0);
    const [currentAngle, setCurrentAngle] = useState<number>(1);
    const [spritesReady, setSpritesReady] = useState<boolean>(false);

    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const spriteCacheRef = useRef<Map<string, HTMLImageElement>>(new Map());
    const soundCacheRef = useRef<Map<string, HTMLAudioElement>>(new Map());

    const ticRateMs = 1000 / 35;
    const accumulatedTimeRef = useRef<number>(0);
    const lastTimeRef = useRef<number>(0);
    const frameIndexRef = useRef<number>(0);
    const statusRef = useRef<keyof typeof ARCHVILE_DATA>(currentStatus);
    const angleRef = useRef<number>(currentAngle);

    const aiAttackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const aiResurrectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    useEffect(() => {
        statusRef.current = currentStatus;
        frameIndexRef.current = currentFrameIndex;
        angleRef.current = currentAngle;
    }, [currentStatus, currentFrameIndex, currentAngle]);

    // 1. Preloading all sprites (img.decode) and sounds into memory
    useEffect(() => {
        let isCancelled = false;

        const preloadAssets = async () => {
            const uniqueSpriteNames = Object.keys(ARCHVILE_METRICS);
            const cache = spriteCacheRef.current;

            await Promise.all(
                uniqueSpriteNames.map(async (name) => {
                    if (cache.has(name)) return;
                    const img = new Image();
                    img.src = `/sprites/Archvile/${name}.png`;
                    try {
                        await img.decode();
                        if (!isCancelled) {
                            cache.set(name, img);
                        }
                    } catch {
                        // Ignore missing files
                    }
                })
            );

            Object.values(ARCHVILE_SOUNDS).forEach((soundPath) => {
                if (!soundCacheRef.current.has(soundPath)) {
                    const audio = new Audio(soundPath);
                    audio.preload = 'auto';
                    soundCacheRef.current.set(soundPath, audio);
                }
            });

            if (!isCancelled) {
                setSpritesReady(true);
            }
        };

        preloadAssets();
        return () => {
            isCancelled = true;
        };
    }, []);

    // 2. Atomic rendering to <canvas> based on precise SLADE xOffset and yOffset
    const renderFrameToCanvas = useCallback(
        (status: keyof typeof ARCHVILE_DATA, frameIdx: number, angle: number) => {
            const canvas = canvasRef.current;
            if (!canvas) return;
            const ctx = canvas.getContext('2d');
            if (!ctx) return;

            const frames = ARCHVILE_DATA[status];
            const activeFrame = frames[frameIdx] ?? frames[0];
            if (!activeFrame) return;

            const spriteName = activeFrame.angle[angle];
            const img = spriteCacheRef.current.get(spriteName);
            const metrics = ARCHVILE_METRICS[spriteName];

            if (!img || !metrics) return;

            ctx.clearRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);
            ctx.imageSmoothingEnabled = false;

            ctx.save();
            ctx.translate(GROUND_ANCHOR_X, GROUND_ANCHOR_Y);
            ctx.scale(activeFrame.flip ? -SCALE_X : SCALE_X, SCALE_Y);

            ctx.drawImage(
                img,
                -metrics.xOffset,
                -metrics.yOffset,
                metrics.width,
                metrics.height
            );
            ctx.restore();
        },
        []
    );

    useEffect(() => {
        if (spritesReady) {
            renderFrameToCanvas(currentStatus, currentFrameIndex, currentAngle);
        }
    }, [spritesReady, currentStatus, currentFrameIndex, currentAngle, renderFrameToCanvas]);

    const playSound = useCallback((soundPath: string) => {
        const cached = soundCacheRef.current.get(soundPath);
        const audio = cached ? (cached.cloneNode() as HTMLAudioElement) : new Audio(soundPath);
        audio.volume = 0.1;
        audio.play().catch(() => {});
    }, []);

    const scheduleNextAttack = useCallback(() => {
        if (aiAttackTimerRef.current) return;

        const schedule = () => {
            const randomSeconds = getRandomSeconds(5, 10);
            aiAttackTimerRef.current = setTimeout(() => {
                aiAttackTimerRef.current = null;

                if (statusRef.current === 'See') {
                    setCurrentStatus('Missile');
                    setCurrentFrameIndex(0);
                    accumulatedTimeRef.current = 0;
                    // A_VileStart plays on G 0
                    playSound(ARCHVILE_SOUNDS.melee);
                } else {
                    schedule();
                }
            }, randomSeconds * 1000);
        };

        schedule();
    }, [playSound]);

    const scheduleNextResurrection = useCallback(() => {
        if (aiResurrectTimerRef.current) return;

        const schedule = () => {
            const randomSeconds = getRandomSeconds(12, 18);
            aiResurrectTimerRef.current = setTimeout(() => {
                aiResurrectTimerRef.current = null;

                if (statusRef.current === 'See') {
                    setCurrentStatus('Heal');
                    setCurrentFrameIndex(0);
                    accumulatedTimeRef.current = 0;
                    playSound(ARCHVILE_SOUNDS.heal);
                } else {
                    schedule();
                }
            }, randomSeconds * 1000);
        };

        schedule();
    }, [playSound]);

    const clearAllAILogic = () => {
        if (aiAttackTimerRef.current) {
            clearTimeout(aiAttackTimerRef.current);
            aiAttackTimerRef.current = null;
        }
        if (aiResurrectTimerRef.current) {
            clearTimeout(aiResurrectTimerRef.current);
            aiResurrectTimerRef.current = null;
        }
    };

    // AI awakening begins only when all sprites are 100% decoded.
    useEffect(() => {
        if (!spritesReady) return;

        const startTimer = setTimeout(() => {
            if (statusRef.current === 'Spawn') {
                setCurrentStatus('See');
                setCurrentFrameIndex(0);
                accumulatedTimeRef.current = 0;
                playSound(ARCHVILE_SOUNDS.sight);

                scheduleNextAttack();
                scheduleNextResurrection();
            }
        }, 6000);

        return () => {
            clearTimeout(startTimer);
            clearAllAILogic();
        };
    }, [spritesReady, playSound, scheduleNextAttack, scheduleNextResurrection]);

    // 35 Hz Doom tic cycle with precise DECORATE action-frame sounds
    useEffect(() => {
        if (!spritesReady) return;

        let animationId: number;
        lastTimeRef.current = 0;

        const loop = (currentTime: number) => {
            if (!lastTimeRef.current) lastTimeRef.current = currentTime;
            const deltaTime = currentTime - lastTimeRef.current;
            lastTimeRef.current = currentTime;

            accumulatedTimeRef.current += deltaTime;

            const frames = ARCHVILE_DATA[statusRef.current];
            const activeFrame = frames[frameIndexRef.current];

            if (!activeFrame || activeFrame.duration === -1) {
                animationId = requestAnimationFrame(loop);
                return;
            }

            const targetDurationMs = activeFrame.duration * ticRateMs;

            if (accumulatedTimeRef.current >= targetDurationMs) {
                accumulatedTimeRef.current -= targetDurationMs;

                let nextIndex = frameIndexRef.current + 1;
                let nextStatus = statusRef.current;

                if (nextIndex >= frames.length) {
                    if (
                        statusRef.current === 'Missile' ||
                        statusRef.current === 'Raise' ||
                        statusRef.current === 'Heal' ||
                        statusRef.current === 'Pain'
                    ) {
                        nextStatus = 'See';
                        nextIndex = 0;
                        setCurrentStatus('See');

                        scheduleNextAttack();
                        scheduleNextResurrection();
                    } else {
                        nextIndex = 0;
                    }
                }

                // DECORATE actions (Action Functions) in specific frames:
                if (nextStatus === 'Pain' && nextIndex === 1) {
                    // VILE Q 5 A_Pain (the second Q-frame of pain) - plays the pain sound
                    playSound(ARCHVILE_SOUNDS.pain);
                } else if (nextStatus === 'Death' && nextIndex === 1) {
                    // VILE R 7 A_Scream (the second death frame - R)
                    playSound(ARCHVILE_SOUNDS.death);
                } else if (nextStatus === 'See' && nextIndex % 4 === 0) {
                    // A_VileChase active sound
                    if (Math.random() < 0.10) {
                        playSound(ARCHVILE_SOUNDS.active);
                    }
                }

                statusRef.current = nextStatus;
                frameIndexRef.current = nextIndex;
                renderFrameToCanvas(nextStatus, nextIndex, angleRef.current);
                setCurrentFrameIndex(nextIndex);
            }

            animationId = requestAnimationFrame(loop);
        };

        animationId = requestAnimationFrame(loop);
        return () => cancelAnimationFrame(animationId);
    }, [spritesReady, renderFrameToCanvas, playSound, scheduleNextAttack, scheduleNextResurrection, ticRateMs]);

    const triggerPain = () => {
        if (
            !spritesReady ||
            statusRef.current === 'Death' ||
            statusRef.current === 'Raise' ||
            statusRef.current === 'Pain'
        ) {
            return;
        }

        // The sound plays after 5 tics (in the second Q frame), as specified in DECORATE.
        statusRef.current = 'Pain';
        frameIndexRef.current = 0;
        accumulatedTimeRef.current = 0;
        renderFrameToCanvas('Pain', 0, angleRef.current);
        setCurrentStatus('Pain');
        setCurrentFrameIndex(0);
    };

    const triggerDeath = () => {
        if (!spritesReady || statusRef.current === 'Death') return;

        clearAllAILogic();
        // The sound plays after 7 tics (on the R frame A_Scream), as specified in DECORATE
        statusRef.current = 'Death';
        frameIndexRef.current = 0;
        accumulatedTimeRef.current = 0;
        renderFrameToCanvas('Death', 0, angleRef.current);
        setCurrentStatus('Death');
        setCurrentFrameIndex(0);
    };

    const rotateRight = () => {
        setCurrentAngle((prev) => {
            const next = prev === 8 ? 1 : prev + 1;
            angleRef.current = next;
            if (spritesReady) {
                renderFrameToCanvas(statusRef.current, frameIndexRef.current, next);
            }
            return next;
        });
    };

    const rotateLeft = () => {
        setCurrentAngle((prev) => {
            const next = prev === 1 ? 8 : prev - 1;
            angleRef.current = next;
            if (spritesReady) {
                renderFrameToCanvas(statusRef.current, frameIndexRef.current, next);
            }
            return next;
        });
    };

    const sideButtonStyle: React.CSSProperties = {
        background: 'transparent',
        border: 'none',
        width: '50px',
        height: `${CANVAS_HEIGHT}px`,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        cursor: 'pointer',
        outline: 'none',
        padding: 0
    };

    return (
        <div className="monster-box" style={{ background: '#222', padding: '20px', color: '#fff', textAlign: 'center' }}>
            <h2>ARCHVILE AI SYSTEMS</h2>
            <p>
                State: <strong style={{ color: '#ff0000' }}>{currentStatus}</strong> | Angle: <strong>{currentAngle}</strong>
            </p>

            {/* Main horizontal control cluster combining buttons and canvas viewport */}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '5px', margin: '20px 0' }}>
                {/* Left Rotation Button */}
                <button
                    onClick={rotateLeft}
                    style={sideButtonStyle}
                    className="vile-nav-btn"
                    aria-label="Rotate Left"
                >
                    <div
                        style={{
                            width: 0,
                            height: 0,
                            borderTop: '15px solid transparent',
                            borderBottom: '15px solid transparent',
                            borderRight: '20px solid rgba(255, 255, 255, 0.4)',
                            transition: 'border-right-color 0.2s'
                        }}
                        className="triangle-left"
                    />
                </button>

                {/* The Black Parent <canvas> Viewport */}
                <div
                    style={{
                        position: 'relative',
                        background: '#000',
                        width: `${CANVAS_WIDTH}px`,
                        height: `${CANVAS_HEIGHT}px`,
                        border: '2px solid transparent',
                        overflow: 'hidden'
                    }}
                >
                    <canvas
                        ref={canvasRef}
                        width={CANVAS_WIDTH}
                        height={CANVAS_HEIGHT}
                        onClick={triggerPain}
                        style={{
                            display: 'block',
                            width: `${CANVAS_WIDTH}px`,
                            height: `${CANVAS_HEIGHT}px`,
                            imageRendering: 'pixelated',
                            cursor: currentStatus !== 'Death' ? 'crosshair' : 'default'
                        }}
                    />

                    {!spritesReady && (
                        <div
                            style={{
                                position: 'absolute',
                                inset: 0,
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                color: '#00ff2a',
                                fontFamily: "'Courier New', Courier, monospace",
                                fontSize: '0.85rem',
                                letterSpacing: '1px'
                            }}
                        >
                            DECODING SPRITES...
                        </div>
                    )}
                </div>

                {/* Right Rotation Button */}
                <button
                    onClick={rotateRight}
                    style={sideButtonStyle}
                    className="vile-nav-btn"
                    aria-label="Rotate Right"
                >
                    <div
                        style={{
                            width: 0,
                            height: 0,
                            borderTop: '15px solid transparent',
                            borderBottom: '15px solid transparent',
                            borderLeft: '20px solid rgba(255, 255, 255, 0.4)',
                            transition: 'border-left-color 0.2s'
                        }}
                        className="triangle-right"
                    />
                </button>
            </div>

            <style>{`
                .vile-nav-btn:hover .triangle-left {
                    border-right-color: rgba(255, 255, 255, 1) !important;
                }
                .vile-nav-btn:hover .triangle-right {
                    border-left-color: rgba(255, 255, 255, 1) !important;
                }
            `}</style>

            <div style={{ display: 'flex', justifyContent: 'center', gap: '10px' }}>
                <button
                    onClick={triggerPain}
                    disabled={!spritesReady || currentStatus === 'Death' || currentStatus === 'Raise' || currentStatus === 'Pain'}
                >
                    INJURE (Pain)
                </button>

                <button onClick={triggerDeath} disabled={!spritesReady || currentStatus === 'Death'}>
                    KILL
                </button>
            </div>
        </div>
    );
};