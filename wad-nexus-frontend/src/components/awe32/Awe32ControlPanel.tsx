/**
 * @file Awe32ControlPanel.tsx
 * @brief Interactive EMU8000 DSP (Reverb / Chorus / 2-Band EQ), SIMM DRAM / driver selector,
 *        direct Base Bank selector + layered SoundFont chain manager (OVR / @1..@127),
 *        and SF2 exporter for the Sound Blaster AWE32 synthesizer.
 */

import React, { useRef, useState } from 'react';
import {
    AWE32_REVERB_PRESETS,
    AWE32_CHORUS_PRESETS,
    AWE32_DRIVER_FAMILIES,
    AWE32_RAM_OPTIONS,
    type Awe32DramTelemetry
} from '../../services/synths/Awe32Synth';
import type {
    Awe32BankChainEntry,
    Awe32DriverVariant,
    Awe32RamKb,
    StoredAwe32Bank
} from '../../services/storage/Awe32Storage';
import './Awe32ControlPanel.css';

interface Awe32ControlPanelProps {
    isEngineReady: boolean;
    isLoading: boolean;
    isExportingSf2?: boolean;
    romName: string | null;
    banks: Omit<StoredAwe32Bank, 'buffer'>[];
    bankChain: Awe32BankChainEntry[];
    driverVariant: Awe32DriverVariant;
    ramKb: Awe32RamKb;
    dramTelemetry: Awe32DramTelemetry;
    errorMessage?: string | null;
    reverbPreset: number;
    chorusPreset: number;
    eqBass: number;
    eqTreble: number;
    onReverbChange: (presetId: number) => void;
    onChorusChange: (presetId: number) => void;
    onEqLevelsChange: (bass: number, treble: number) => void;
    onDriverVariantChange: (variant: Awe32DriverVariant) => void;
    onRamKbChange: (ramKb: Awe32RamKb) => void;
    onBaseBankChange: (bankId: string) => void;
    onAddBankToChain: (bankId: string) => void;
    onRemoveBankFromChain: (uid: string) => void;
    onMoveBankInChain: (uid: string, direction: 'up' | 'down') => void;
    onChainEntryMidiBankChange: (uid: string, midiBank: number) => void;
    onChainEntryRomModeToggle: (uid: string, nextSamplesInRom: boolean) => void;
    onDeleteStoredBank: (bankId: string) => void;
    onAddMoreFiles: (files: FileList | File[]) => void;
    onExportSf2: () => void;
    xmiSequenceCount?: number;
    xmiSequenceIndex?: number;
    xmiSequenceTitle?: string;
    hasXmiTriggers?: boolean;
    muteXmiTriggers?: boolean;
    onXmiSequenceChange?: (newIndex: number) => void;
    onToggleXmiTriggers?: () => void;
}

const MIDI_BANK_SLOTS = Array.from({ length: 127 }, (_, i) => i + 1);

export const Awe32ControlPanel: React.FC<Awe32ControlPanelProps> = ({
    isEngineReady,
    isLoading,
    isExportingSf2 = false,
    romName,
    banks,
    bankChain,
    driverVariant,
    ramKb,
    dramTelemetry,
    errorMessage,
    reverbPreset,
    chorusPreset,
    eqBass,
    eqTreble,
    onReverbChange,
    onChorusChange,
    onEqLevelsChange,
    onDriverVariantChange,
    onRamKbChange,
    onBaseBankChange,
    onAddBankToChain,
    onRemoveBankFromChain,
    onMoveBankInChain,
    onChainEntryMidiBankChange,
    onChainEntryRomModeToggle,
    onDeleteStoredBank,
    onAddMoreFiles,
    onExportSf2,
    xmiSequenceCount = 1,
    xmiSequenceIndex = 0,
    xmiSequenceTitle = '',
    hasXmiTriggers = false,
    muteXmiTriggers = true,
    onXmiSequenceChange,
    onToggleXmiTriggers
}) => {
    const addFileInputRef = useRef<HTMLInputElement | null>(null);
    const [selectedLayerBankId, setSelectedLayerBankId] = useState<string>('');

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

    const formatEqDb = (level: number): string => {
        const db = (level - 5) * 2;
        if (db === 0) return `${level} (0dB)`;
        return db > 0 ? `${level} (+${db}dB)` : `${level} (${db}dB)`;
    };

    const usedBytes = dramTelemetry.dramUsedBytes;
    const totalBytes = dramTelemetry.dramTotalBytes || ramKb * 1024;
    const isDramOverflow = usedBytes > totalBytes;
    const fillPercent = totalBytes > 0 ? Math.min(100, Math.round((usedBytes / totalBytes) * 100)) : 0;

    const baseEntry = bankChain[0] ?? null;
    const baseBankMeta = baseEntry ? (banks.find(b => b.id === baseEntry.bankId) ?? null) : null;
    const baseEffectiveSamplesInRom = baseEntry && baseBankMeta
        ? (typeof baseEntry.samplesInRomOverride === 'boolean'
            ? baseEntry.samplesInRomOverride
            : baseBankMeta.samplesInRom)
        : false;

    const layerEntries = bankChain.slice(1);

    const defaultLayerCandidate =
        banks.find(b => b.id !== baseEntry?.bankId)?.id ?? banks[0]?.id ?? '';
    const effectiveLayerBankId = banks.some(b => b.id === selectedLayerBankId)
        ? selectedLayerBankId
        : defaultLayerCandidate;

    const isEqFlat = eqBass === 5 && eqTreble === 5;

    return (
        <div className="awe32-hardware-panel">
            {/* LEFT: EMU8000 HARDWARE, SIMM DRAM & DRIVER TELEMETRY */}
            <div className="awe32-panel-chip-info">
                <div className="awe32-chip-badge-row">
                    <span className="awe32-chip-badge">CREATIVE EMU8000</span>
                    <span className="awe32-driver-pill">32-VOICE</span>
                </div>

                <div className="awe32-telemetry-grid">
                    <div className="awe32-telemetry-row">
                        <span className="awe32-telemetry-key">WAVE ROM:</span>
                        <span className="awe32-telemetry-val" title={romName ?? '1 MB EMU8000 Wave ROM'}>
                            {romName ? `${romName}` : '1 MB ROM'}
                        </span>
                    </div>

                    <div className="awe32-telemetry-row">
                        <span className="awe32-telemetry-key">DRAM USED:</span>
                        <span
                            className={`awe32-telemetry-val ${isDramOverflow ? 'is-danger' : usedBytes > 0 ? 'is-amber' : ''
                                }`}
                            title={
                                isDramOverflow
                                    ? 'Loaded SoundFont samples exceed the selected onboard SIMM DRAM capacity!'
                                    : `${usedBytes.toLocaleString()} / ${totalBytes.toLocaleString()} bytes`
                            }
                        >
                            {formatSize(usedBytes)} / {formatSize(totalBytes)}
                            {isDramOverflow ? ' !' : ''}
                        </span>
                    </div>

                    <div className="awe32-dram-bar-track" title={`DRAM Usage: ${fillPercent}%`}>
                        <div
                            className={`awe32-dram-bar-fill ${isDramOverflow ? 'is-overflow' : fillPercent > 80 ? 'is-warning' : ''
                                }`}
                            style={{ width: `${fillPercent}%` }}
                        />
                    </div>

                    <div className="awe32-telemetry-row">
                        <span className="awe32-telemetry-key">SIMM RAM:</span>
                        <select
                            className="awe32-hw-mini-select"
                            value={ramKb}
                            disabled={isDisabled}
                            onChange={e => onRamKbChange(Number(e.target.value) as Awe32RamKb)}
                            aria-label="Onboard SIMM DRAM Capacity"
                        >
                            {AWE32_RAM_OPTIONS.map(opt => (
                                <option key={opt.kb} value={opt.kb}>
                                    {opt.label}
                                </option>
                            ))}
                        </select>
                    </div>

                    <div className="awe32-telemetry-row">
                        <span className="awe32-telemetry-key">DRIVER:</span>
                        <select
                            className="awe32-hw-mini-select"
                            value={driverVariant}
                            disabled={isDisabled}
                            onChange={e => onDriverVariantChange(Number(e.target.value) as Awe32DriverVariant)}
                            aria-label="Emulated Creative AWE32 Driver Family"
                        >
                            {AWE32_DRIVER_FAMILIES.map(drv => (
                                <option key={drv.id} value={drv.id}>
                                    {drv.label}
                                </option>
                            ))}
                        </select>
                    </div>
                </div>
            </div>

            {/* CENTER: EMU8000 DSP REVERB, CHORUS & 2-BAND HARDWARE EQ */}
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

                <div className="awe32-eq-box">
                    <div className="awe32-dsp-header">
                        <span className="awe32-silk-label">EMU8000 HARDWARE EQ</span>
                        <button
                            type="button"
                            className="awe32-eq-preset-btn"
                            disabled={isDisabled}
                            onClick={() => onEqLevelsChange(isEqFlat ? 7 : 5, isEqFlat ? 7 : 5)}
                            title={
                                isEqFlat
                                    ? 'Restore Creative default EQ boost (7 / 7)'
                                    : 'Set EMU8000 EQ to flat 0 dB response (5 / 5)'
                            }
                        >
                            {isEqFlat ? 'DEF 7/7' : 'FLAT 5/5'}
                        </button>
                    </div>

                    <div className="awe32-eq-sliders">
                        <label className="awe32-eq-slider-row">
                            <span className="awe32-eq-band-name">BASS</span>
                            <input
                                type="range"
                                className="awe32-eq-range"
                                min={0}
                                max={11}
                                step={1}
                                value={eqBass}
                                disabled={isDisabled}
                                onChange={e => onEqLevelsChange(Number(e.target.value), eqTreble)}
                            />
                            <span className="awe32-eq-band-val">{formatEqDb(eqBass)}</span>
                        </label>

                        <label className="awe32-eq-slider-row">
                            <span className="awe32-eq-band-name">TREBLE</span>
                            <input
                                type="range"
                                className="awe32-eq-range"
                                min={0}
                                max={11}
                                step={1}
                                value={eqTreble}
                                disabled={isDisabled}
                                onChange={e => onEqLevelsChange(eqBass, Number(e.target.value))}
                            />
                            <span className="awe32-eq-band-val">{formatEqDb(eqTreble)}</span>
                        </label>
                    </div>
                </div>
            </div>

            {/* RIGHT: DIRECT BASE BANK SELECTOR + LAYERED SOUNDFONT CHAIN */}
            <div className="awe32-panel-bank-eq">
                <div className="awe32-dsp-block">
                    <div className="awe32-bank-header">
                        <span className="awe32-silk-label">BASE BANK</span>
                            <div className="awe32-bank-actions">
                                <button
                                    type="button"
                                    className="awe32-add-bank-btn"
                                    disabled={isLoading}
                                    onClick={() => addFileInputRef.current?.click()}
                                    title="Import .SF2, .SBK, .MDI or .ZIP SoundFont banks into browser storage"
                                >
                                    + IMPORT SF2
                                </button>

                                <button
                                    type="button"
                                    className="awe32-add-bank-btn"
                                    disabled={isDisabled || isExportingSf2 || bankChain.length === 0}
                                    onClick={onExportSf2}
                                    title={
                                        bankChain.length > 1
                                            ? `Merge ${bankChain.length} chained banks and 1 MB Wave ROM into a standalone .SF2 file`
                                            : 'Bake 1 MB Wave ROM and active bank into a standalone .SF2 file'
                                    }
                                >
                                    {isExportingSf2 ? 'EXPORTING...' : 'EXPORT SF2'}
                                </button>
                            </div>
                            <input
                                ref={addFileInputRef}
                                type="file"
                                multiple
                                hidden
                                onChange={e => {
                                    if (e.target.files && e.target.files.length > 0) {
                                        onAddMoreFiles(Array.from(e.target.files));
                                        e.target.value = '';
                                    }
                                }}
                            />
                    </div>

                    <div className="awe32-base-bank-row">
                        <select
                            className="awe32-bank-select is-primary"
                            value={baseEntry?.bankId ?? ''}
                            disabled={isDisabled || banks.length === 0}
                            onChange={e => onBaseBankChange(e.target.value)}
                            aria-label="Primary Base SoundFont or Driver Bank"
                        >
                            {banks.map(b => (
                                <option key={b.id} value={b.id}>
                                    {b.name} ({formatSize(b.size)})
                                </option>
                            ))}
                        </select>

                        {baseEntry && (
                            <>
                                <select
                                    className="awe32-chain-slot-select"
                                    value={baseEntry.midiBank}
                                    disabled={isDisabled}
                                    onChange={e =>
                                        onChainEntryMidiBankChange(baseEntry.uid, Number(e.target.value))
                                    }
                                    title="OVR = Bank 0 default, @1..@127 = Dedicated MIDI CC 0 Bank Select slot"
                                >
                                    <option value={-1}>OVR</option>
                                    {MIDI_BANK_SLOTS.map(slot => (
                                        <option key={slot} value={slot}>
                                            @{slot}
                                        </option>
                                    ))}
                                </select>

                                <button
                                    type="button"
                                    className={`awe32-chain-rom-btn ${baseEffectiveSamplesInRom ? 'is-rom' : ''}`}
                                    disabled={isDisabled}
                                    onClick={() =>
                                        onChainEntryRomModeToggle(baseEntry.uid, !baseEffectiveSamplesInRom)
                                    }
                                    title={
                                        baseEffectiveSamplesInRom
                                            ? 'ROM mode: Bank references 1 MB Wave ROM samples (--rombank)'
                                            : 'DRAM mode: Bank uploads custom PCM samples into onboard SIMM DRAM'
                                    }
                                >
                                    {baseEffectiveSamplesInRom ? 'ROM' : 'DRAM'}
                                </button>

                                {banks.length > 1 && (
                                    <button
                                        type="button"
                                        className="awe32-chain-mini-btn is-danger"
                                        disabled={isDisabled}
                                        onClick={() => onDeleteStoredBank(baseEntry.bankId)}
                                        title="Delete this SoundFont file from browser IndexedDB storage"
                                    >
                                        DEL
                                    </button>
                                )}
                            </>
                        )}
                    </div>
                </div>

                {/* ADDITIONAL LAYERED BANKS (SLOTS 2..N) */}
                <div className="awe32-dsp-block">
                    <div className="awe32-bank-header">
                        <span className="awe32-silk-label">
                            LAYERED BANKS ({layerEntries.length})
                        </span>
                    </div>

                    {layerEntries.length > 0 && (
                        <div className="awe32-chain-list" role="list" aria-label="Layered SoundFont Banks">
                            {layerEntries.map((entry, idx) => {
                                const bankMeta = banks.find(b => b.id === entry.bankId);
                                if (!bankMeta) return null;

                                const effectiveSamplesInRom =
                                    typeof entry.samplesInRomOverride === 'boolean'
                                        ? entry.samplesInRomOverride
                                        : bankMeta.samplesInRom;

                                return (
                                    <div key={entry.uid} className="awe32-chain-item" role="listitem">
                                        <div className="awe32-chain-order-btns">
                                            <button
                                                type="button"
                                                className="awe32-chain-mini-btn"
                                                disabled={isDisabled}
                                                onClick={() => onMoveBankInChain(entry.uid, 'up')}
                                                title={
                                                    idx === 0
                                                        ? 'Promote to Base Bank (Slot 1)'
                                                        : 'Move earlier in load order'
                                                }
                                            >
                                                ▲
                                            </button>
                                            <button
                                                type="button"
                                                className="awe32-chain-mini-btn"
                                                disabled={isDisabled || idx === layerEntries.length - 1}
                                                onClick={() => onMoveBankInChain(entry.uid, 'down')}
                                                title="Move later in load order (higher override priority)"
                                            >
                                                ▼
                                            </button>
                                        </div>

                                        <span
                                            className="awe32-chain-name"
                                            title={`${idx + 2}. ${bankMeta.name} (${formatSize(bankMeta.size)})`}
                                        >
                                            {idx + 2}. {bankMeta.name}
                                        </span>

                                        <select
                                            className="awe32-chain-slot-select"
                                            value={entry.midiBank}
                                            disabled={isDisabled}
                                            onChange={e =>
                                                onChainEntryMidiBankChange(entry.uid, Number(e.target.value))
                                            }
                                            title="OVR = Bank 0 override, @1..@127 = Dedicated MIDI CC 0 Bank Select slot"
                                        >
                                            <option value={-1}>OVR</option>
                                            {MIDI_BANK_SLOTS.map(slot => (
                                                <option key={slot} value={slot}>
                                                    @{slot}
                                                </option>
                                            ))}
                                        </select>

                                        <button
                                            type="button"
                                            className={`awe32-chain-rom-btn ${effectiveSamplesInRom ? 'is-rom' : ''}`}
                                            disabled={isDisabled}
                                            onClick={() =>
                                                onChainEntryRomModeToggle(entry.uid, !effectiveSamplesInRom)
                                            }
                                            title={
                                                effectiveSamplesInRom
                                                    ? 'ROM mode: Bank references 1 MB Wave ROM samples (--rombank)'
                                                    : 'DRAM mode: Bank uploads custom PCM samples into onboard SIMM DRAM'
                                            }
                                        >
                                            {effectiveSamplesInRom ? 'ROM' : 'DRAM'}
                                        </button>

                                        <button
                                            type="button"
                                            className="awe32-chain-mini-btn is-danger"
                                            disabled={isDisabled}
                                            onClick={() => onRemoveBankFromChain(entry.uid)}
                                            title="Remove layer from active chain"
                                        >
                                            ✕
                                        </button>
                                    </div>
                                );
                            })}
                        </div>
                    )}

                    <div className="awe32-chain-add-row">
                        <select
                            className="awe32-bank-select"
                            value={effectiveLayerBankId}
                            disabled={isDisabled || banks.length === 0}
                            onChange={e => setSelectedLayerBankId(e.target.value)}
                            aria-label="Select SoundFont to Layer"
                        >
                            {banks.map(b => (
                                <option key={b.id} value={b.id}>
                                    + {b.name} ({formatSize(b.size)})
                                </option>
                            ))}
                        </select>

                        <button
                            type="button"
                            className="awe32-add-bank-btn"
                            disabled={isDisabled || !effectiveLayerBankId}
                            onClick={() => {
                                if (effectiveLayerBankId) {
                                    onAddBankToChain(effectiveLayerBankId);
                                }
                            }}
                            title="Layer selected SoundFont bank on top of the Base Bank"
                        >
                            + CHAIN
                        </button>
                    </div>
                </div>

                {errorMessage && (
                    <div className="awe32-bank-error" role="alert">
                        {errorMessage.startsWith('ERROR:') ? errorMessage : `ERROR: ${errorMessage}`}
                    </div>
                )}
            </div>

            {(xmiSequenceCount > 1 || hasXmiTriggers) && (
                <div className="awe32-xmi-subpanel">
                    {xmiSequenceCount > 1 && (
                        <div className="awe32-xmi-group">
                            <span className="awe32-silk-label">XMI SEQUENCE</span>
                            <div className="awe32-dsp-step-well">
                                <button
                                    type="button"
                                    className="awe32-dsp-step-btn"
                                    disabled={isDisabled}
                                    onClick={() =>
                                        onXmiSequenceChange?.(
                                            (xmiSequenceIndex - 1 + xmiSequenceCount) % xmiSequenceCount
                                        )
                                    }
                                    title="Previous XMI Sequence"
                                >
                                    ◀
                                </button>
                                <div className="awe32-dsp-step-divider" />
                                <button
                                    type="button"
                                    className="awe32-dsp-step-btn"
                                    disabled={isDisabled}
                                    onClick={() =>
                                        onXmiSequenceChange?.((xmiSequenceIndex + 1) % xmiSequenceCount)
                                    }
                                    title="Next XMI Sequence"
                                >
                                    ▶
                                </button>
                            </div>
                            <span className="awe32-dsp-readout" style={{ minWidth: '64px' }}>
                                {xmiSequenceIndex + 1} / {xmiSequenceCount}
                            </span>
                            {xmiSequenceTitle && (
                                <span className="awe32-xmi-seq-name" title={xmiSequenceTitle}>
                                    {xmiSequenceTitle}
                                </span>
                            )}
                        </div>
                    )}

                    {hasXmiTriggers && (
                        <div className="awe32-xmi-group">
                            <span className="awe32-silk-label">MILES LAYERS</span>
                            <button
                                type="button"
                                className={`awe32-chain-rom-btn ${!muteXmiTriggers ? 'is-rom' : ''}`}
                                disabled={isDisabled}
                                onClick={() => onToggleXmiTriggers?.()}
                                title="Toggle Miles XMIDI CC 119 dynamic layer triggers"
                            >
                                CC 119: {muteXmiTriggers ? 'MUTED' : 'ON'}
                            </button>
                        </div>
                    )}
                </div>
            )}
        </div>
    );
};