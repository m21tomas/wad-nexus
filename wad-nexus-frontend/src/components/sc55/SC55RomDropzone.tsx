/**
 * @file SC55RomDropzone.tsx
 * @brief Drag-and-drop & file picker prompt for loading local Roland SC-55
 *        ROM sets (.zip, .bin, .rom) into browser IndexedDB storage.
 */

import React, { useState, useRef } from 'react';
import {
    sc55RomStorage,
    SC55_REQUIRED_ROMS,
    type SC55RomInventoryStatus
} from '../../services/storage/SC55RomStorage';
import { sc55Synth } from '../../services/synths/SC55Synth';
import type { SC55RomSetType } from '../../services/synths/SC55Synth';
import './SC55RomDropzone.css';

interface SC55RomDropzoneProps {
    activeRomSet: SC55RomSetType;
    inventory: SC55RomInventoryStatus | null;
    externalError?: string | null;
    onRomsImported: (updatedInventory: SC55RomInventoryStatus) => void;
}

export const SC55RomDropzone: React.FC<SC55RomDropzoneProps> = ({
    activeRomSet,
    inventory,
    externalError,
    onRomsImported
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
            const { importedCount, inventory: updated } = await sc55RomStorage.importFiles(
                files,
                buf => sc55Synth.identifyRomBuffer(buf),
                (romSet, candidates) => sc55Synth.selectValidRomSet(romSet, candidates)
            );
            if (importedCount === 0) {
                setFeedbackMsg('NO MATCHING SC-55 ROM FILES FOUND IN SELECTION.');
            } else {
                setFeedbackMsg(`SAVED ${importedCount} ROM FILE(S) TO BROWSER STORAGE.`);
            }
            onRomsImported(updated);
        } catch (err) {
            const msg = err instanceof Error ? err.message : 'Failed to extract ROM files.';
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

    const targetList = SC55_REQUIRED_ROMS[activeRomSet];
    const targetTitle =
        activeRomSet === 'mkII'
            ? 'SC-55mkII (33075 Hz) REQUIRED FILES'
            : 'SC-55mkI (32000 Hz) REQUIRED FILES';

    return (
        <div className="sc55-rom-setup-box">
            <div className="sc55-rom-setup-header">
                [ HARDWARE ROM REQUIRED — LOCAL BROWSER STORAGE ]
            </div>

            <p className="sc55-rom-setup-desc">
                Nuked-SC55 emulates the real Hitachi H8/532 microcontroller and requires original
                Roland firmware &amp; wave ROMs. Only two ROM sets are supported:{' '}
                <strong>Roland SC-55 (mkI / v1.21)</strong> and <strong>Roland SC-55mkII</strong>.
                Drop a <strong>.ZIP</strong> archive or <strong>.BIN / .ROM</strong> files below —
                your browser saves them permanently in <strong>IndexedDB</strong> (nothing is
                uploaded to any server).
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
                        ? 'EXTRACTING & SAVING ROMS TO INDEXEDDB...'
                        : 'DRAG & DROP SC-55 .ZIP OR .BIN / .ROM FILES HERE'}
                </div>
                <div className="sc55-dropzone-sub-text">
                    [ SUPPORTED SETS: SC-55 mkI (v1.21) & SC-55mkII — CLICK TO BROWSE ]
                </div>
            </div>

            {(feedbackMsg || externalError) && (
                <div className="sc55-rom-feedback">
                    {feedbackMsg ?? `ERROR: ${externalError}`}
                </div>
            )}

            <div className="sc55-rom-checklist">
                <div className="sc55-rom-checklist-title">{targetTitle}:</div>
                <div className="sc55-rom-files-grid">
                    {targetList.map(filename => {
                        const isPresent = inventory?.storedFiles.has(filename) ?? false;
                        return (
                            <div
                                key={filename}
                                className={`sc55-rom-file-item ${isPresent ? 'is-ok' : 'is-missing'}`}
                            >
                                <span>{isPresent ? '[ OK ]' : '[ -- ]'}</span>
                                <span>{filename}</span>
                            </div>
                        );
                    })}
                </div>
            </div>
        </div>
    );
};