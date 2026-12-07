/**
 * @file Awe32ControlPanel.tsx
 * @brief Interactive EMU8000 DSP (Reverb / Chorus / Equalizer) and SoundFont / MDI
 *        bank switcher panel for the Sound Blaster AWE32 synthesizer.
 */

import React, { useRef } from 'react';
import {
    AWE32_REVERB_PRESETS,
    AWE32_CHORUS_PRESETS
} from '../services/Awe32Synth';
import type { StoredAwe32Bank } from '../services/Awe32Storage';
import './Awe32ControlPanel.css';

interface Awe32ControlPanelProps {
    isEngineReady: boolean;
    isLoading: boolean;
    romName: string | null;
    banks: Omit<StoredAwe32Bank, 'buffer'>[];
    activeBankId: string | null;
    errorMessage?: string | null;
    reverbPreset: number;
    chorusPreset: number;
    equalizerEnabled: boolean;
    onReverbChange: (presetId: number) => void;
    onChorusChange: (presetId: number) => void;
    onEqualizerToggle: () => void;
    onBankSelect: (bankId: string) => void;
    onAddMoreFiles: (files: FileList) => void;
}

export const Awe32ControlPanel: React.FC<Awe32ControlPanelProps> = ({
    isEngineReady,
    isLoading,
    romName,
    banks,
    activeBankId,
    errorMessage,
    reverbPreset,
    chorusPreset,
    equalizerEnabled,
    onReverbChange,
    onChorusChange,
    onEqualizerToggle,
    onBankSelect,
    onAddMoreFiles
}) => {
    const addFileInputRef = useRef<HTMLInputElement | null>(null);

    const activeBank = banks.find(b => b.id === activeBankId) ?? banks[0] ?? null;
    const isDisabled = !isEngineReady || isLoading;

    const cycleReverb = (delta: number) => {
        const next = (reverbPreset + delta + AWE32_REVERB_PRESETS.length) % AWE32_REVERB_PRESETS.length;
        onReverbChange(next);
    };

    const cycleChorus = (delta: number) => {
        const next = (chorusPreset + delta + AWE32_CHORUS_PRESETS.length) % AWE32_CHORUS_PRESETS.length;
        onChorusChange(next);
    };

    const formatSize = (bytes: number): string => {
        if (bytes >= 1024 * 1024) {
            return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
        }
        return `${Math.round(bytes / 1024)} KB`;
    };

    const driverModeLabel = activeBank?.driverVariant === 1
        ? 'DOS MILES (SBAWE32.MDI)'
        : 'WIN95 VXD (SBAWE.VXD)';

    const memoryModeLabel = activeBank?.samplesInRom
        ? '1 MB WAVE ROM + 2 MB DRAM'
        : `28 MB ONBOARD DRAM (${activeBank ? formatSize(activeBank.size) : '--'})`;

    return (
        <div className="awe32-hardware-panel">
            {/* LEFT: EMU8000 HARDWARE & MEMORY TELEMETRY */}
            <div className="awe32-panel-chip-info">
                <div className="awe32-chip-badge-row">
                    <span className="awe32-chip-badge">CREATIVE EMU8000</span>
                    <span className="awe32-driver-pill">32-VOICE</span>
                </div>

                <div className="awe32-telemetry-grid">
                    <div className="awe32-telemetry-row">
                        <span className="awe32-telemetry-key">WAVE ROM:</span>
                        <span className="awe32-telemetry-val">
                            {romName ? `${romName} (1 MB)` : 'LOADED (1 MB)'}
                        </span>
                    </div>
                    <div className="awe32-telemetry-row">
                        <span className="awe32-telemetry-key">MEMORY:</span>
                        <span className="awe32-telemetry-val is-amber">{memoryModeLabel}</span>
                    </div>
                    <div className="awe32-telemetry-row">
                        <span className="awe32-telemetry-key">DRIVER:</span>
                        <span className="awe32-telemetry-val">{driverModeLabel}</span>
                    </div>
                </div>
            </div>

            {/* CENTER: EMU8000 DSP REVERB & CHORUS MATRIX */}
            <div className="awe32-panel-dsp">
                <div className="awe32-dsp-block">
                    <div className="awe32-dsp-header">
                        <span className="awe32-silk-label">EMU8000 REVERB</span>
                        <span className="awe32-dsp-readout">
                            {AWE32_REVERB_PRESETS[reverbPreset]?.label ?? 'Hall 2'}
                        </span>
                    </div>
                    <div className="awe32-dsp-selector-row">
                        <div className="awe32-dsp-step-well">
                            <button
                                type="button"
                                className="awe32-dsp-step-btn"
                                disabled={isDisabled}
                                onClick={() => cycleReverb(-1)}
                                title="Previous Reverb Preset"
                            >
                                ◀
                            </button>
                            <div className="awe32-dsp-step-divider" />
                            <button
                                type="button"
                                className="awe32-dsp-step-btn"
                                disabled={isDisabled}
                                onClick={() => cycleReverb(1)}
                                title="Next Reverb Preset"
                            >
                                ▶
                            </button>
                        </div>

                        <select
                            className="awe32-dsp-select"
                            value={reverbPreset}
                            disabled={isDisabled}
                            onChange={e => onReverbChange(Number(e.target.value))}
                            aria-label="EMU8000 Reverb Preset"
                        >
                            {AWE32_REVERB_PRESETS.map(p => (
                                <option key={p.id} value={p.id}>
                                    {p.id + 1}. {p.label}
                                </option>
                            ))}
                        </select>
                    </div>
                </div>

                <div className="awe32-dsp-block">
                    <div className="awe32-dsp-header">
                        <span className="awe32-silk-label">EMU8000 CHORUS</span>
                        <span className="awe32-dsp-readout">
                            {AWE32_CHORUS_PRESETS[chorusPreset]?.label ?? 'Chorus 3'}
                        </span>
                    </div>
                    <div className="awe32-dsp-selector-row">
                        <div className="awe32-dsp-step-well">
                            <button
                                type="button"
                                className="awe32-dsp-step-btn"
                                disabled={isDisabled}
                                onClick={() => cycleChorus(-1)}
                                title="Previous Chorus Preset"
                            >
                                ◀
                            </button>
                            <div className="awe32-dsp-step-divider" />
                            <button
                                type="button"
                                className="awe32-dsp-step-btn"
                                disabled={isDisabled}
                                onClick={() => cycleChorus(1)}
                                title="Next Chorus Preset"
                            >
                                ▶
                            </button>
                        </div>

                        <select
                            className="awe32-dsp-select"
                            value={chorusPreset}
                            disabled={isDisabled}
                            onChange={e => onChorusChange(Number(e.target.value))}
                            aria-label="EMU8000 Chorus Preset"
                        >
                            {AWE32_CHORUS_PRESETS.map(p => (
                                <option key={p.id} value={p.id}>
                                    {p.id + 1}. {p.label}
                                </option>
                            ))}
                        </select>
                    </div>
                </div>
            </div>

            {/* RIGHT: SOUNDFONT BANK SELECTOR & 2-BAND EQUALIZER */}
            <div className="awe32-panel-bank-eq">
                <div className="awe32-dsp-block">
                    <div className="awe32-bank-header">
                        <span className="awe32-silk-label">SOUNDFONT / MDI BANK</span>
                        <button
                            type="button"
                            className="awe32-add-bank-btn"
                            disabled={isLoading}
                            onClick={() => addFileInputRef.current?.click()}
                            title="Import additional .SF2, .SBK, .MDI or .ZIP SoundFont banks"
                        >
                            + ADD SF2
                        </button>
                        <input
                            ref={addFileInputRef}
                            type="file"
                            multiple
                            hidden
                            onChange={e => {
                                if (e.target.files && e.target.files.length > 0) {
                                    onAddMoreFiles(e.target.files);
                                    e.target.value = '';
                                }
                            }}
                        />
                    </div>

                    <select
                        className="awe32-bank-select"
                        value={activeBank?.id ?? ''}
                        disabled={isDisabled || banks.length === 0}
                        onChange={e => onBankSelect(e.target.value)}
                        aria-label="Active SoundFont or Driver Bank"
                    >
                        {banks.map(b => (
                            <option key={b.id} value={b.id}>
                                {b.name} ({formatSize(b.size)})
                            </option>
                        ))}
                    </select>
                </div>

                {errorMessage && (
                    <div className="awe32-bank-error" role="alert">
                        {errorMessage.startsWith('ERROR:') ? errorMessage : `ERROR: ${errorMessage}`}
                    </div>
                )}

                <div className="awe32-eq-row">
                    <button
                        type="button"
                        className={`awe32-eq-toggle-btn ${equalizerEnabled ? 'is-active' : ''}`}
                        disabled={isDisabled}
                        onClick={onEqualizerToggle}
                        title="Toggle EMU8000 Hardware Bass/Treble Equalizer"
                    >
                        <span className="awe32-eq-led" aria-hidden="true" />
                        <span>EMU8K EQ: {equalizerEnabled ? 'ON' : 'OFF'}</span>
                    </button>

                    <span className="awe32-volume-mini">
                        DAC: 44.1 kHz
                    </span>
                </div>
            </div>
        </div>
    );
};