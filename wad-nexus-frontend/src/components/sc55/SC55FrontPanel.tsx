/**
 * @file SC55FrontPanel.tsx
 * @brief Hardware-accurate Roland SC-55 front faceplate with recessed wells,
 *        tactile buttons, rotary volume knob, and live dot-matrix LCD.
 */

import React, { useState, useRef, useEffect, useCallback } from 'react';
import {
    sc55Synth,
    SC55_BUTTON,
    type SC55ButtonId,
    type SC55RomSetType
} from '../../services/synths/SC55Synth';
import {
    useGlobalSc55PanelState,
    setGlobalSc55PoweredOffRomSet
} from '../../hooks/useGlobalSc55PanelState';
import { SC55LcdDisplay } from './SC55LcdDisplay';
import './SC55FrontPanel.css';

interface SC55FrontPanelProps {
    isEngineReady: boolean;
    isLoadingRom: boolean;
    romSet: SC55RomSetType;
    isPlaying: boolean;
    currentTime: number;
    volume: number;
    onVolumeChange: (volume: number) => void;
    xmiSequenceCount?: number;
    xmiSequenceIndex?: number;
    xmiSequenceTitle?: string;
    hasXmiTriggers?: boolean;
    muteXmiTriggers?: boolean;
    onXmiSequenceChange?: (newIndex: number) => void;
    onToggleXmiTriggers?: () => void;
    onResetPanel?: () => void;
}

interface DualButtonConfig {
    label: string;
    leftId: SC55ButtonId;
    rightId: SC55ButtonId;
    isRoundPair?: boolean;
}

const LEFT_COLUMN_CONTROLS: DualButtonConfig[] = [
    { label: 'PART', leftId: SC55_BUTTON.PART_L, rightId: SC55_BUTTON.PART_R, isRoundPair: true },
    { label: 'LEVEL', leftId: SC55_BUTTON.LEVEL_L, rightId: SC55_BUTTON.LEVEL_R },
    { label: 'REVERB', leftId: SC55_BUTTON.REVERB_L, rightId: SC55_BUTTON.REVERB_R },
    { label: 'KEY SHIFT', leftId: SC55_BUTTON.KEY_SHIFT_L, rightId: SC55_BUTTON.KEY_SHIFT_R }
];

const RIGHT_COLUMN_CONTROLS: DualButtonConfig[] = [
    { label: 'INSTRUMENT', leftId: SC55_BUTTON.INST_L, rightId: SC55_BUTTON.INST_R },
    { label: 'PAN', leftId: SC55_BUTTON.PAN_L, rightId: SC55_BUTTON.PAN_R },
    { label: 'CHORUS', leftId: SC55_BUTTON.CHORUS_L, rightId: SC55_BUTTON.CHORUS_R },
    { label: 'MIDI CH', leftId: SC55_BUTTON.MIDI_CH_L, rightId: SC55_BUTTON.MIDI_CH_R }
];

export const SC55FrontPanel: React.FC<SC55FrontPanelProps> = ({
    isEngineReady,
    isLoadingRom,
    romSet,
    isPlaying,
    currentTime,
    volume,
    onVolumeChange,
    onResetPanel,
    xmiSequenceCount = 1,
    xmiSequenceIndex = 0,
    xmiSequenceTitle = '',
    hasXmiTriggers = false,
    muteXmiTriggers = true,
    onXmiSequenceChange,
    onToggleXmiTriggers
}) => {
    const [pressedButtons, setPressedButtons] = useState<Record<number, boolean>>({});
    const [resetPressed, setResetPressed] = useState<boolean>(false);
    const { keepPanelState, poweredOffRomSet } = useGlobalSc55PanelState();
    const [localPoweredOffRomSet, setLocalPoweredOffRomSet] = useState<SC55RomSetType | null>(null);
    const effectivePoweredOff = keepPanelState ? poweredOffRomSet : localPoweredOffRomSet;
    const isPoweredOn = isEngineReady && !isLoadingRom && effectivePoweredOff !== romSet;
    const [lcdRefreshTick, setLcdRefreshTick] = useState<number>(0);

    const activeHoldRef = useRef<SC55ButtonId | null>(null);
    const idleStepTimerRef = useRef<number | null>(null);
    const knobDragStartYRef = useRef<number | null>(null);
    const knobDragStartVolRef = useRef<number>(volume);

    const stopIdleStepper = useCallback(() => {
        if (idleStepTimerRef.current !== null) {
            window.clearInterval(idleStepTimerRef.current);
            idleStepTimerRef.current = null;
        }
    }, []);

    const handleButtonDown = useCallback((buttonId: SC55ButtonId, e: React.PointerEvent) => {
        e.preventDefault();
        if (!isEngineReady || isLoadingRom) return;

        activeHoldRef.current = buttonId;
        setPressedButtons(prev => ({ ...prev, [buttonId]: true }));
        sc55Synth.pressButton(buttonId);
        setLcdRefreshTick(t => t + 1);

        if (buttonId === SC55_BUTTON.POWER) {
            const nextOff = effectivePoweredOff === romSet ? null : romSet;
            setLocalPoweredOffRomSet(nextOff);
            setGlobalSc55PoweredOffRomSet(nextOff);
        }

        // Keep stepping emulated MCU while button is held down during idle state
        stopIdleStepper();
        idleStepTimerRef.current = window.setInterval(() => {
            if (!isPlaying) {
                sc55Synth.stepIdleIfStopped(1536);
                setLcdRefreshTick(t => t + 1);
            }
        }, 55);
    }, [isEngineReady, isLoadingRom, isPlaying, stopIdleStepper, romSet, effectivePoweredOff]);

    const handleButtonUp = useCallback((buttonId: SC55ButtonId) => {
        if (!pressedButtons[buttonId] && activeHoldRef.current !== buttonId) return;

        stopIdleStepper();
        activeHoldRef.current = null;
        setPressedButtons(prev => ({ ...prev, [buttonId]: false }));
        sc55Synth.releaseButton(buttonId);
        setLcdRefreshTick(t => t + 1);
    }, [pressedButtons, stopIdleStepper]);

    useEffect(() => {
        const handleGlobalPointerUp = () => {
            if (activeHoldRef.current !== null) {
                const id = activeHoldRef.current;
                stopIdleStepper();
                activeHoldRef.current = null;
                setPressedButtons(prev => ({ ...prev, [id]: false }));
                sc55Synth.releaseButton(id);
                setLcdRefreshTick(t => t + 1);
            }
            knobDragStartYRef.current = null;
        };

        window.addEventListener('pointerup', handleGlobalPointerUp);
        return () => {
            window.removeEventListener('pointerup', handleGlobalPointerUp);
            stopIdleStepper();
        };
    }, [stopIdleStepper]);

    // Rotary VOLUME knob drag & wheel interaction synced with global player volume
    const handleKnobPointerDown = (e: React.PointerEvent) => {
        e.preventDefault();
        knobDragStartYRef.current = e.clientY;
        knobDragStartVolRef.current = volume;

        const handleMove = (moveEvent: PointerEvent) => {
            if (knobDragStartYRef.current === null) return;
            const deltaY = knobDragStartYRef.current - moveEvent.clientY;
            const nextVol = Math.max(0, Math.min(1, knobDragStartVolRef.current + deltaY / 110));
            onVolumeChange(Number(nextVol.toFixed(2)));
        };

        const handleUp = () => {
            knobDragStartYRef.current = null;
            window.removeEventListener('pointermove', handleMove);
            window.removeEventListener('pointerup', handleUp);
        };

        window.addEventListener('pointermove', handleMove);
        window.addEventListener('pointerup', handleUp);
    };

    const handleKnobWheel = (e: React.WheelEvent) => {
        e.preventDefault();
        const step = e.deltaY < 0 ? 0.05 : -0.05;
        const nextVol = Math.max(0, Math.min(1, volume + step));
        onVolumeChange(Number(nextVol.toFixed(2)));
    };

    // Map volume [0..1] to physical rotary angle [-135deg .. +135deg]
    const knobAngleDeg = -135 + volume * 270;

    const renderControlPair = (cfg: DualButtonConfig) => {
        const leftPressed = !!pressedButtons[cfg.leftId];
        const rightPressed = !!pressedButtons[cfg.rightId];

        return (
            <div className="sc55-control-group" key={cfg.label}>
                <div className="sc55-silk-label">{cfg.label}</div>

                {cfg.isRoundPair ? (
                    <div className="sc55-round-pair-row">
                        <div className="sc55-round-well">
                            <button
                                type="button"
                                className={`sc55-round-tactile-btn ${leftPressed ? 'is-pressed' : ''}`}
                                aria-label={`${cfg.label} Previous`}
                                onPointerDown={e => handleButtonDown(cfg.leftId, e)}
                                onPointerUp={() => handleButtonUp(cfg.leftId)}
                            >
                                <span className="sc55-arrow-glyph">◀</span>
                            </button>
                        </div>
                        <div className="sc55-round-well">
                            <button
                                type="button"
                                className={`sc55-round-tactile-btn ${rightPressed ? 'is-pressed' : ''}`}
                                aria-label={`${cfg.label} Next`}
                                onPointerDown={e => handleButtonDown(cfg.rightId, e)}
                                onPointerUp={() => handleButtonUp(cfg.rightId)}
                            >
                                <span className="sc55-arrow-glyph">▶</span>
                            </button>
                        </div>
                    </div>
                ) : (
                    <div className="sc55-pill-well">
                        <button
                            type="button"
                            className={`sc55-pill-half-btn sc55-pill-left ${leftPressed ? 'is-pressed' : ''}`}
                            aria-label={`${cfg.label} Decrease`}
                            onPointerDown={e => handleButtonDown(cfg.leftId, e)}
                            onPointerUp={() => handleButtonUp(cfg.leftId)}
                        >
                            <span className="sc55-arrow-glyph">◀</span>
                        </button>
                        <div className="sc55-pill-divider" />
                        <button
                            type="button"
                            className={`sc55-pill-half-btn sc55-pill-right ${rightPressed ? 'is-pressed' : ''}`}
                            aria-label={`${cfg.label} Increase`}
                            onPointerDown={e => handleButtonDown(cfg.rightId, e)}
                            onPointerUp={() => handleButtonUp(cfg.rightId)}
                        >
                            <span className="sc55-arrow-glyph">▶</span>
                        </button>
                    </div>
                )}
            </div>
        );
    };

    return (
        <div className="sc55-hardware-faceplate">
            {/* LEFT SECTION: POWER / VOLUME / MIDI IN 2 / PHONES */}
            <div className="sc55-faceplate-left">
                <div className="sc55-left-top-row">
                    <div className="sc55-power-block">
                        <span className="sc55-silk-label">POWER</span>
                        <div className="sc55-power-switch-row">
                            <div className="sc55-power-well">
                                <button
                                    type="button"
                                    className={`sc55-power-rocker ${pressedButtons[SC55_BUTTON.POWER] ? 'is-pressed' : ''}`}
                                    aria-label="Power Standby"
                                    onPointerDown={e => handleButtonDown(SC55_BUTTON.POWER, e)}
                                    onPointerUp={() => handleButtonUp(SC55_BUTTON.POWER)}
                                />
                            </div>
                            <span
                                className={`sc55-power-led ${isPoweredOn && isEngineReady ? 'is-on' : ''}`}
                                title={isPoweredOn ? 'POWER ON' : 'STANDBY'}
                            />
                        </div>
                        <span className="sc55-standby-label">STANDBY ┘</span>
                    </div>

                    <div className="sc55-volume-block">
                        <span className="sc55-silk-label">VOLUME</span>
                        <div
                            className="sc55-knob-well"
                            onPointerDown={handleKnobPointerDown}
                            onWheel={handleKnobWheel}
                            title={`Master Volume: ${Math.round(volume * 100)}% (Drag or scroll)`}
                        >
                            <div
                                className="sc55-rotary-knob"
                                style={{ transform: `rotate(${knobAngleDeg}deg)` }}
                            >
                                <span className="sc55-knob-pointer" />
                            </div>
                        </div>
                        <div className="sc55-knob-dots">
                            <span />
                            <span />
                        </div>
                    </div>
                </div>
                {/* STATE & RESET HARDWARE BUTTONS BELOW STANDBY */}
                <div className="sc55-left-state-row">
                    <div className="sc55-state-control">
                        <span className="sc55-silk-label">STATE</span>
                        <div className="sc55-state-btn-row">
                            <div className="sc55-hw-mini-well">
                                <button
                                    type="button"
                                    className={`sc55-hw-mini-btn ${keepPanelState ? 'is-latched' : ''}`}
                                    aria-pressed={keepPanelState}
                                    disabled={!isEngineReady || isLoadingRom}
                                    onClick={() => {
                                        const next = !keepPanelState;
                                        sc55Synth.setKeepPanelState(next);
                                        if (!next) {
                                            sc55Synth.resetSavedPanelState();
                                        }
                                    }}
                                    title="Preserve front-panel settings across SEEK, STOP, track changes, and remounts"
                                />
                            </div>
                            <span
                                className={`sc55-state-led ${keepPanelState && isEngineReady ? 'is-on' : ''}`}
                                title={keepPanelState ? 'STATE HOLD: ON' : 'STATE HOLD: OFF'}
                            />
                        </div>
                    </div>

                    <div className="sc55-state-control">
                        <span className="sc55-silk-label">RESET</span>
                        <div className="sc55-hw-mini-well">
                            <button
                                type="button"
                                className={`sc55-hw-mini-btn ${resetPressed ? 'is-pressed' : ''}`}
                                disabled={!isEngineReady || isLoadingRom}
                                onPointerDown={e => {
                                    e.preventDefault();
                                    if (!isEngineReady || isLoadingRom) return;
                                    setResetPressed(true);
                                    onResetPanel?.();
                                    setLcdRefreshTick(t => t + 1);
                                }}
                                onPointerUp={() => setResetPressed(false)}
                                onPointerLeave={() => setResetPressed(false)}
                                title="Perform GS Reset and restore default panel state"
                            />
                        </div>
                    </div>
                </div>
                <div className="sc55-left-bottom-row">
                    <div className="sc55-jack-block">
                        <div className="sc55-midi-din-well">
                            <div className="sc55-midi-din-socket">
                                <span className="sc55-din-notch" />
                                <span className="sc55-din-pin pin-1" />
                                <span className="sc55-din-pin pin-2" />
                                <span className="sc55-din-pin pin-3" />
                                <span className="sc55-din-pin pin-4" />
                                <span className="sc55-din-pin pin-5" />
                            </div>
                        </div>
                        <span className="sc55-silk-label">MIDI IN 2</span>
                    </div>

                    <div className="sc55-jack-block">
                        <div className="sc55-phones-well">
                            <div className="sc55-phones-ring">
                                <div className="sc55-phones-bore" />
                            </div>
                        </div>
                        <span className="sc55-silk-label">PHONES</span>
                    </div>
                </div>
            </div>

            {/* CENTER SECTION: LIVE DOT-MATRIX LCD */}
            <div className="sc55-faceplate-center">
                <SC55LcdDisplay
                    isEngineReady={isEngineReady}
                    isLoadingRom={isLoadingRom}
                    romSet={romSet}
                    isPlaying={isPlaying}
                    currentTime={currentTime}
                    refreshTrigger={lcdRefreshTick}
                    getLcdBufferInfo={() => sc55Synth.getLcdBufferInfo()}
                    subscribeLcdFrame={sc55Synth.subscribeLcdFrame}
                />
            </div>

            {/* GLOSSY PIANO-BLACK ALL / MUTE STRIP */}
            <div className="sc55-faceplate-gloss-strip">
                <div className="sc55-gloss-btn-row">
                    <span className="sc55-gloss-label">ALL</span>
                    <div className="sc55-gloss-well">
                        <button
                            type="button"
                            className={`sc55-all-btn ${pressedButtons[SC55_BUTTON.ALL] ? 'is-pressed' : ''}`}
                            aria-label="ALL Parts Mode"
                            onPointerDown={e => handleButtonDown(SC55_BUTTON.ALL, e)}
                            onPointerUp={() => handleButtonUp(SC55_BUTTON.ALL)}
                        />
                    </div>
                </div>

                <div className="sc55-gloss-btn-row">
                    <span className="sc55-gloss-label">MUTE</span>
                    <div className="sc55-gloss-well">
                        <button
                            type="button"
                            className={`sc55-mute-btn ${pressedButtons[SC55_BUTTON.MUTE] ? 'is-pressed' : ''}`}
                            aria-label="Mute Part"
                            onPointerDown={e => handleButtonDown(SC55_BUTTON.MUTE, e)}
                            onPointerUp={() => handleButtonUp(SC55_BUTTON.MUTE)}
                        />
                    </div>
                </div>
            </div>

            {/* RIGHT SECTION: 2x4 PARAMETER MATRIX WITH RECESSED WELLS */}
            <div className="sc55-faceplate-right">
                <div className="sc55-button-column">
                    {LEFT_COLUMN_CONTROLS.map(renderControlPair)}
                </div>
                <div className="sc55-panel-seam" />
                <div className="sc55-button-column">
                    {RIGHT_COLUMN_CONTROLS.map(renderControlPair)}
                </div>
            </div>

            {(xmiSequenceCount > 1 || hasXmiTriggers) && (
                <div className="sc55-xmi-subpanel">
                    {xmiSequenceCount > 1 && (
                        <div className="sc55-xmi-group">
                            <span className="sc55-silk-label">XMI SEQUENCE</span>
                            <div className="sc55-pill-well sc55-xmi-stepper">
                                <button
                                    type="button"
                                    className="sc55-pill-half-btn sc55-pill-left"
                                    disabled={!isEngineReady || isLoadingRom}
                                    onClick={() =>
                                        onXmiSequenceChange?.(
                                            (xmiSequenceIndex - 1 + xmiSequenceCount) % xmiSequenceCount
                                        )
                                    }
                                    title="Previous XMI Sequence"
                                >
                                    <span className="sc55-arrow-glyph">◀</span>
                                </button>
                                <div className="sc55-pill-divider" />
                                <button
                                    type="button"
                                    className="sc55-pill-half-btn sc55-pill-right"
                                    disabled={!isEngineReady || isLoadingRom}
                                    onClick={() =>
                                        onXmiSequenceChange?.((xmiSequenceIndex + 1) % xmiSequenceCount)
                                    }
                                    title="Next XMI Sequence"
                                >
                                    <span className="sc55-arrow-glyph">▶</span>
                                </button>
                            </div>
                            <span className="sc55-xmi-readout">
                                {xmiSequenceIndex + 1} / {xmiSequenceCount}
                            </span>
                            {xmiSequenceTitle && (
                                <span className="sc55-xmi-seq-name" title={xmiSequenceTitle}>
                                    {xmiSequenceTitle}
                                </span>
                            )}
                        </div>
                    )}

                    {hasXmiTriggers && (
                        <div className="sc55-xmi-group">
                            <span className="sc55-silk-label">MILES LAYERS</span>
                            <button
                                type="button"
                                className={`sc55-xmi-trigger-btn ${!muteXmiTriggers ? 'is-active' : ''}`}
                                disabled={!isEngineReady || isLoadingRom}
                                onClick={() => onToggleXmiTriggers?.()}
                                title="Toggle Miles XMIDI CC 119 dynamic layer triggers"
                            >
                                <span className="sc55-xmi-trigger-led" aria-hidden="true" />
                                <span>CC 119: {muteXmiTriggers ? 'MUTED' : 'ON'}</span>
                            </button>
                        </div>
                    )}
                </div>
            )}
        </div>
    );
};