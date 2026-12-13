/**
 * @file MT32RomDropzone.tsx
 * @brief Drag-and-drop / file-picker UI for importing Roland MT-32 and CM-32L ROMs into IndexedDB.
 */

import React, { useState, useRef } from 'react';
import {
  mt32RomStorage,
  MT32_REQUIRED_ROMS,
  type MT32RomInventoryStatus,
  type MT32RomSetType
} from '../../services/storage/MT32RomStorage';
import './MT32RomDropzone.css';

interface MT32RomDropzoneProps {
  activeRomSet: MT32RomSetType;
  inventory: MT32RomInventoryStatus | null;
  externalError?: string | null;
  onRomsImported: (updatedInventory: MT32RomInventoryStatus) => void;
}

export const MT32RomDropzone: React.FC<MT32RomDropzoneProps> = ({
  activeRomSet,
  inventory,
  externalError = null,
  onRomsImported
}) => {
  const [isDragging, setIsDragging] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const requiredFiles = MT32_REQUIRED_ROMS[activeRomSet];
  const storedFiles = inventory?.storedFiles ?? new Set<string>();

  const processSelectedFiles = async (files: FileList | null) => {
    if (!files || files.length === 0 || isProcessing) return;

    setIsProcessing(true);
    setStatusMessage('SCANNING & EXTRACTING ARCHIVES...');

    try {
      const { importedCount, inventory: updated } = await mt32RomStorage.importFiles(files);

      if (importedCount === 0) {
        setStatusMessage(
          'NO MATCHING MT-32 / CM-32L ROMS FOUND (EXPECTED 64 KB CONTROL + 512 KB / 1 MB PCM).'
        );
      } else {
        setStatusMessage(`SAVED ${importedCount} ROM FILE(S) TO BROWSER STORAGE.`);
      }

      onRomsImported(updated);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to process ROM files.';
      setStatusMessage(`ERROR: ${msg}`);
    } finally {
      setIsProcessing(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    void processSelectedFiles(e.dataTransfer.files);
  };

  return (
    <div className="mt32-rom-setup-box">
      <div className="mt32-rom-setup-header">
        [ HARDWARE ROM REQUIRED — LOCAL BROWSER STORAGE ]
      </div>

      <p className="mt32-rom-setup-desc">
        Munt requires authentic <strong>Roland MT-32</strong> (64 KB Control + 512 KB PCM) or{' '}
        <strong>CM-32L</strong> (64 KB Control + 1 MB PCM) ROM dumps. Drop individual files or a
        nested <strong>.zip</strong> archive below. Files stay privately in your browser&apos;s
        IndexedDB.
      </p>

      <div
        className={`mt32-rom-dropzone ${isDragging ? 'is-dragging' : ''}`}
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={handleDrop}
        onClick={() => fileInputRef.current?.click()}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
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
          onChange={(e) => void processSelectedFiles(e.target.files)}
        />
        <div className="mt32-dropzone-main-text">
          {isProcessing
            ? 'PROCESSING ARCHIVES...'
            : 'DROP ROLAND MT-32 / CM-32L .ZIP OR .ROM/.BIN FILES HERE (OR CLICK TO BROWSE)'}
        </div>
        <div className="mt32-dropzone-sub-text">
          Supports recursive .zip archives (up to 4 levels) and renamed ROM files
        </div>
      </div>

      {externalError && <div className="mt32-rom-feedback">ERROR: {externalError}</div>}
      {statusMessage && <div className="mt32-rom-feedback">{statusMessage}</div>}

      <div className="mt32-rom-checklist">
        <div className="mt32-rom-checklist-title">
          REQUIRED SET ({activeRomSet === 'cm32l' ? 'ROLAND CM-32L' : 'ROLAND MT-32'}):
        </div>
        <div className="mt32-rom-files-grid">
          {requiredFiles.map((fileName) => {
            const isPresent = storedFiles.has(fileName);
            return (
              <div
                key={fileName}
                className={`mt32-rom-file-item ${isPresent ? 'is-ok' : 'is-missing'}`}
              >
                <span>{isPresent ? '[ OK ]' : '[ -- ]'}</span>
                <span>{fileName}</span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};