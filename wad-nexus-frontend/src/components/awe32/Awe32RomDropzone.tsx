/**
 * @file Awe32RomDropzone.tsx
 * @brief Drag-and-drop & file picker prompt for loading local Sound Blaster AWE32
 *        1 MB Wave ROM (awe32.raw) and SoundFont / DOS driver banks (.sbk, .sf2, .mdi)
 *        into browser IndexedDB storage.
 */

import React, { useState, useRef } from 'react';
import {
    awe32Storage,
    type Awe32InventoryStatus
} from '../../services/storage/Awe32Storage';
import '../sc55/SC55RomDropzone.css';

interface Awe32RomDropzoneProps {
    inventory: Awe32InventoryStatus | null;
    externalError?: string | null;
    onFilesImported: (updatedInventory: Awe32InventoryStatus) => void;
}

export const Awe32RomDropzone: React.FC<Awe32RomDropzoneProps> = ({
    inventory,
    externalError,
    onFilesImported
}) => {
    const [isDragging, setIsDragging] = useState(false);
    const [isImporting, setIsImporting] = useState(false);
    const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);
    const fileInputRef = useRef<HTMLInputElement | null>(null);

    const processSelectedFiles = async (files: FileList | null) => {
        if (!files || files.length === 0) return;

        setIsImporting(true);
        setFeedbackMsg(null);

        try {
            const { importedCount, inventory: updated } = await awe32Storage.importFiles(files);
            if (importedCount === 0) {
                setFeedbackMsg('NO VALID AWE32 1 MB ROM OR SOUNDFONT (.SBK / .SF2 / .MDI) FOUND.');
            } else {
                setFeedbackMsg(`SAVED ${importedCount} AWE32 FILE(S) TO BROWSER STORAGE.`);
            }
            onFilesImported(updated);
        } catch (err) {
            const msg = err instanceof Error ? err.message : 'Failed to import AWE32 files.';
            setFeedbackMsg(`ERROR: ${msg}`);
        } finally {
            setIsImporting(false);
            if (fileInputRef.current) {
                fileInputRef.current.value = '';
            }
        }
    };

    const handleDrop = (e: React.DragEvent) => {
        e.preventDefault();
        e.stopPropagation();
        setIsDragging(false);
        void processSelectedFiles(e.dataTransfer.files);
    };

    const hasRom = inventory?.hasRom ?? false;
    const hasBanks = (inventory?.banks.length ?? 0) > 0;
    const bankLabel = hasBanks
        ? inventory!.banks.map(b => b.name).join(', ')
        : 'SYNTHGM.SBK / SBAWE32.MDI / *.SF2';

    return (
        <div className="sc55-rom-setup-box">
            <div className="sc55-rom-setup-header">
                [ EMU8000 WAVE ROM &amp; SOUNDFONT REQUIRED — LOCAL BROWSER STORAGE ]
            </div>

            <p className="sc55-rom-setup-desc">
                Sound Blaster AWE32 emulates the Creative EMU8000 synthesizer chip and requires two
                components: the <strong>1 MB Wave ROM</strong> (<code>awe32.raw</code>, exact{' '}
                1,048,576 bytes) and at least one preset bank (<strong>SYNTHGM.SBK</strong>,{' '}
                <strong>SBAWE32.MDI</strong>, or any <strong>.SF2 / .SBK</strong> SoundFont). Drop a{' '}
                <strong>.ZIP</strong> archive or individual files below — your browser saves them
                permanently in <strong>IndexedDB</strong> (nothing is uploaded to any server).
            </p>

            <div
                className={`sc55-rom-dropzone ${isDragging ? 'is-dragging' : ''}`}
                onDragOver={e => {
                    e.preventDefault();
                    setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={handleDrop}
                onClick={() => fileInputRef.current?.click()}
                role="button"
                tabIndex={0}
                onKeyDown={e => {
                    if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        fileInputRef.current?.click();
                    }
                }}
            >
                <input
                    ref={fileInputRef}
                    type="file"
                    multiple
                    hidden
                    onChange={e => void processSelectedFiles(e.target.files)}
                />

                <div className="sc55-dropzone-main-text">
                    {isImporting
                        ? 'EXTRACTING & VERIFYING FILES IN INDEXEDDB...'
                        : 'DRAG & DROP AWE32 .ZIP OR .RAW / .SBK / .SF2 / .MDI FILES HERE'}
                </div>
                <div className="sc55-dropzone-sub-text">
                    [ REQUIRED: 1 MB WAVE ROM + SOUNDFONT / DRIVER BANK — CLICK TO BROWSE ]
                </div>
            </div>

            {(feedbackMsg || externalError) && (
                <div className="sc55-rom-feedback">
                    {feedbackMsg ?? `ERROR: ${externalError}`}
                </div>
            )}

            <div className="sc55-rom-checklist">
                <div className="sc55-rom-checklist-title">AWE32 REQUIRED COMPONENTS:</div>
                <div className="sc55-rom-files-grid">
                    <div className={`sc55-rom-file-item ${hasRom ? 'is-ok' : 'is-missing'}`}>
                        <span>{hasRom ? '[ OK ]' : '[ -- ]'}</span>
                        <span>{hasRom && inventory?.romName ? `${inventory.romName} (1 MB)` : 'awe32.raw (1,048,576 B)'}</span>
                    </div>

                    <div className={`sc55-rom-file-item ${hasBanks ? 'is-ok' : 'is-missing'}`}>
                        <span>{hasBanks ? '[ OK ]' : '[ -- ]'}</span>
                        <span>{bankLabel}</span>
                    </div>
                </div>
            </div>
        </div>
    );
};