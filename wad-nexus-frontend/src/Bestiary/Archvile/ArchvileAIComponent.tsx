import React, { useState, useEffect, useRef } from 'react';
import { ARCHVILE_DATA } from './Archvile';
import { ARCHVILE_SOUNDS } from './Archvile_Sounds';
import { ARCHVILE_METRICS } from './Archvile_Metrics';

const getRandomSeconds = (min: number, max: number) => Math.random() * (max - min) + min;

export const FullAIArchvileViewer: React.FC = () => {
    const [currentStatus, setCurrentStatus] = useState<keyof typeof ARCHVILE_DATA>('Spawn');
    const [currentFrameIndex, setCurrentFrameIndex] = useState<number>(0);
    const [currentAngle, setCurrentAngle] = useState<number>(1);

    const ticRateMs = 1000 / 35;
    const accumulatedTimeRef = useRef<number>(0);
    const lastTimeRef = useRef<number>(0);
    const frameIndexRef = useRef<number>(0);
    const statusRef = useRef(currentStatus);

    const aiAttackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const aiResurrectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    useEffect(() => {
        statusRef.current = currentStatus;
        frameIndexRef.current = currentFrameIndex;
    }, [currentStatus, currentFrameIndex]);

    const playSound = (soundPath: string) => {
        const audio = new Audio(soundPath);
        audio.volume = 0.1;
        audio.play().catch(() => { });
    };

    // 1. AI Function: Schedule the next random attack in [1, 15] seconds.
    const scheduleNextAttack = () => {
        // Prevent creating duplicate timers if one is already ticking
        if (aiAttackTimerRef.current) return;

        //const randomSeconds = Math.random() * (10 - 5) + 5;
        const randomSeconds = getRandomSeconds(5, 10);
        console.log(`Attack scheduled in ${randomSeconds.toFixed(2)} seconds.`);

        aiAttackTimerRef.current = setTimeout(() => {
            // Reset the reference tracker immediately so a new one can be scheduled later
            aiAttackTimerRef.current = null;

            // Trigger action only if the monster is actively searching ('See' state)
            if (statusRef.current === 'See') {
                setCurrentStatus('Missile');
                setCurrentFrameIndex(0);
                accumulatedTimeRef.current = 0;
                playSound(ARCHVILE_SOUNDS.melee);
            } else {
                // If the monster was busy (e.g. in Pain or Healing), retry scheduling immediately
                scheduleNextAttack();
            }
        }, randomSeconds * 1000);
    };

    // 2. AI Function: Schedule the next random resurrection
    const scheduleNextResurrection = () => {
        // Prevent creating duplicate timers if one is already ticking
        if (aiResurrectTimerRef.current) return;

        const randomSeconds = getRandomSeconds(12, 18);
        console.log(`Resurrection scheduled in ${randomSeconds.toFixed(2)} seconds.`);

        aiResurrectTimerRef.current = setTimeout(() => {
            // Reset the reference tracker immediately so a new one can be scheduled later
            aiResurrectTimerRef.current = null;

            if (statusRef.current === 'See') {
                setCurrentStatus('Heal');
                setCurrentFrameIndex(0);
                accumulatedTimeRef.current = 0;
                playSound(ARCHVILE_SOUNDS.heal);
            } else {
                // If the monster was busy (e.g. Attacking or in Pain), retry scheduling immediately
                scheduleNextResurrection();
            }
        }, randomSeconds * 1000);
    };

    // Complete cleanup mechanism to prevent memory leaks and ghost timers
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


    // Initialization: Wake up cycle
    useEffect(() => {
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
    }, []);


    // Basic animation cycle
    useEffect(() => {
        let animationId: number;

        const loop = (currentTime: number) => {
            if (!lastTimeRef.current) lastTimeRef.current = currentTime;
            const deltaTime = currentTime - lastTimeRef.current;
            lastTimeRef.current = currentTime;

            accumulatedTimeRef.current += deltaTime;

            const frames = ARCHVILE_DATA[statusRef.current];
            const activeFrame = frames[frameIndexRef.current];

            if (activeFrame.duration === -1) {
                animationId = requestAnimationFrame(loop);
                return;
            }

            const targetDurationMs = activeFrame.duration * ticRateMs;

            if (accumulatedTimeRef.current >= targetDurationMs) {
                accumulatedTimeRef.current -= targetDurationMs;

                let nextIndex = frameIndexRef.current + 1;

                if (nextIndex >= frames.length) {
                    // Check if an isolated animation action has finished
                    if (statusRef.current === 'Missile' || statusRef.current === 'Raise' || statusRef.current === 'Heal' || statusRef.current === 'Pain') {
                        setCurrentStatus('See');
                        nextIndex = 0;

                        scheduleNextAttack();
                        scheduleNextResurrection();
                    } else {
                        nextIndex = 0;
                    }
                }

                // Ambient monster sound engine
                if (statusRef.current === 'See' && nextIndex % 4 === 0) {
                    if (Math.random() < 0.10) {
                        playSound(ARCHVILE_SOUNDS.active);
                    }
                }

                setCurrentFrameIndex(nextIndex);
            }

            animationId = requestAnimationFrame(loop);
        };

        animationId = requestAnimationFrame(loop);
        return () => cancelAnimationFrame(animationId);
    }, []);

    const triggerPain = () => {
        // Pain is blocked if the monster is already dead, rising from the dead, or already screaming in pain
        if (statusRef.current === 'Death' || statusRef.current === 'Raise' || statusRef.current === 'Pain') return;

        // Keep the timers running in the background, but reset current state action
        playSound(ARCHVILE_SOUNDS.pain);
        setCurrentStatus('Pain');
        setCurrentFrameIndex(0);
        accumulatedTimeRef.current = 0;
    };

    const triggerDeath = () => {
        clearAllAILogic(); // Important: if dead completely disabling both attacks and resurrections
        playSound(ARCHVILE_SOUNDS.death);
        setCurrentStatus('Death');
        setCurrentFrameIndex(0);
        accumulatedTimeRef.current = 0;
    };

    // Rotation logic: Cycle angles safely between 1 and 8
    const rotateRight = () => {
        setCurrentAngle((prev) => (prev === 8 ? 1 : prev + 1));
    };

    const rotateLeft = () => {
        setCurrentAngle((prev) => (prev === 1 ? 8 : prev - 1));
    };

    const currentFrame = ARCHVILE_DATA[currentStatus][currentFrameIndex];
    const spriteName = currentFrame.angle[currentAngle];
    const metrics = ARCHVILE_METRICS[spriteName];
    const scaleFactor = 2.5;

    const parentWidth = 280;
    const parentHeight = 320;

    const imgStyle: React.CSSProperties = {
        position: 'absolute',
        width: `${metrics.width}px`,
        height: `${metrics.height}px`,

        // X Axis: Position the sprite pivot at the exact horizontal center of the container
        left: `calc(50% - ${metrics.xOffset}px)`,

        // Y Axis: Position the sprite pivot on the ground baseline
        // The +4px adjustment from your manual testing is preserved here
        bottom: `${metrics.yOffset - metrics.height + 13}px`,

        imageRendering: 'pixelated',

        // Transform Origin: Set the scale anchor exactly at the monster's ground pivot point.
        // This ensures the sprite grows from its feet and center, preventing floating or shifting.
        transformOrigin: `${metrics.xOffset}px ${metrics.yOffset}px`,

        // Combine horizontal flipping and clean integer-based scaling
        transform: `
            ${currentFrame.flip ? 'scaleX(-1)' : 'scaleX(1)'} 
            scaleX(${scaleFactor}) 
            scaleY(${scaleFactor * 1.18})
        `
    };

    // Shared styling layout rules for transparency and highlight states on the triangles
    const sideButtonStyle = (direction: 'left' | 'right'): React.CSSProperties => ({
        background: 'transparent',
        border: 'none',
        width: '50px',
        height: `${parentHeight}px`,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        cursor: 'pointer',
        outline: 'none',
        padding: direction === 'left' ? 0 : 0
    });

    return (
        <div className="monster-box" style={{ background: '#222', padding: '20px', color: '#fff', textAlign: 'center' }}>
            <h2>ARCHVILE AI SYSTEMS</h2>
            <p>State: <strong style={{ color: '#ff0000' }}>{currentStatus}</strong> | Angle: <strong>{currentAngle}</strong></p>

            {/* Main horizontal control cluster combining buttons and viewport */}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '5px', margin: '20px 0' }}>
                
                {/* Left Rotation Button */}
                <button 
                    onClick={rotateLeft} 
                    style={sideButtonStyle('left')}
                    className="vile-nav-btn"
                >
                    <div style={{
                        width: 0,
                        height: 0,
                        borderTop: '15px solid transparent',
                        borderBottom: '15px solid transparent',
                        borderRight: '20px solid rgba(255, 255, 255, 0.4)',
                        transition: 'border-right-color 0.2s'
                    }} className="triangle-left" />
                </button>

                {/* The Black Parent Viewport */}
                <div
                    onClick={triggerPain}
                    style={{
                        position: 'relative',
                        background: '#000',
                        width: `${parentWidth}px`,
                        height: `${parentHeight}px`,
                        cursor: currentStatus !== 'Death' ? 'crosshair' : 'default',
                        border: '2px solid transparent',
                        overflow: 'hidden'
                    }}
                >
                    <img
                        src={`/sprites/Archvile/${spriteName}.png`}
                        style={imgStyle}
                        alt="Archvile"
                    />
                </div>

                {/* Right Rotation Button */}
                <button 
                    onClick={rotateRight} 
                    style={sideButtonStyle('right')}
                    className="vile-nav-btn"
                >
                    <div style={{
                        width: 0,
                        height: 0,
                        borderTop: '15px solid transparent',
                        borderBottom: '15px solid transparent',
                        borderLeft: '20px solid rgba(255, 255, 255, 0.4)',
                        transition: 'border-left-color 0.2s'
                    }} className="triangle-right" />
                </button>
            </div>

            {/* Global CSS injected inline via style block for clean component scoped hover effects */}
            <style>{`
                .vile-nav-btn:hover .triangle-left {
                    border-right-color: rgba(255, 255, 255, 1) !important;
                }
                .vile-nav-btn:hover .triangle-right {
                    border-left-color: rgba(255, 255, 255, 1) !important;
                }
            `}</style>

            <div style={{ display: 'flex', justifyContent: 'center', gap: '10px' }}>
                <button onClick={triggerPain} disabled={currentStatus === 'Death' || currentStatus === 'Raise' || currentStatus === 'Pain'}>
                    INJURE (Pain)
                </button>

                <button onClick={triggerDeath} disabled={currentStatus === 'Death'}>
                    KILL
                </button>
            </div>
        </div>
    );
};