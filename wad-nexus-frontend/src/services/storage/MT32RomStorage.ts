/**
 * @file MT32RomStorage.ts
 * @brief Persistent IndexedDB storage, recursive zero-dependency ZIP extractor,
 *        and WASM SHA-1 ROM classifier for Roland MT-32 and CM-32L (Munt).
 */

import { mt32Synth } from '../synths/MT32Synth';

const DB_NAME = 'wadnexus-mt32-roms';
const DB_VERSION = 1;
const STORE_NAME = 'romFiles';
const MAX_ZIP_DEPTH = 4;

export type MT32RomSetType = 'mt32' | 'cm32l';

export const MT32_REQUIRED_ROMS = {
  mt32: ['MT32_CONTROL.ROM', 'MT32_PCM.ROM'],
  cm32l: ['CM32L_CONTROL.ROM', 'CM32L_PCM.ROM']
} as const;

export type CanonicalMT32RomFilename =
  | (typeof MT32_REQUIRED_ROMS)['mt32'][number]
  | (typeof MT32_REQUIRED_ROMS)['cm32l'][number];

interface IdentifiedRomMatch {
  canonical: CanonicalMT32RomFilename;
  priority: number;
}

interface CollectedRomEntry {
  buffer: ArrayBuffer;
  priority: number;
}

const SLOT_TO_CANONICAL: Record<number, CanonicalMT32RomFilename> = {
  1: 'MT32_CONTROL.ROM',
  2: 'MT32_PCM.ROM',
  3: 'CM32L_CONTROL.ROM',
  4: 'CM32L_PCM.ROM'
};

function isZipBuffer(fileName: string, buffer: ArrayBuffer): boolean {
  if (fileName.toLowerCase().endsWith('.zip')) return true;
  if (buffer.byteLength >= 4) {
    return new DataView(buffer).getUint32(0, true) === 0x04034b50; // "PK\x03\x04"
  }
  return false;
}

/**
 * Identifies a ROM buffer via Munt's C++ SHA-1 database regardless of filename or extension.
 */
async function identifyMt32RomByHash(buffer: ArrayBuffer): Promise<IdentifiedRomMatch | null> {
  // Fast size pre-filter before crossing WASM boundary
  const len = buffer.byteLength;
  if (len !== 65536 && len !== 131072 && len !== 524288 && len !== 1048576) {
    return null;
  }

  const code = await mt32Synth.identifyRomBuffer(buffer);
  if (code <= 0) return null;

  const slot = Math.floor(code / 100);
  const priority = code % 100;
  const canonical = SLOT_TO_CANONICAL[slot];

  return canonical ? { canonical, priority } : null;
}

function openRomDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = window.indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Failed to open MT-32 IndexedDB.'));
  });
}

async function saveRomEntries(entries: Map<CanonicalMT32RomFilename, CollectedRomEntry>): Promise<void> {
  if (entries.size === 0) return;
  const db = await openRomDatabase();

  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);

    entries.forEach((entry, fileName) => {
      store.put(entry.buffer, fileName);
    });

    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error('Failed to save MT-32 ROM files to IndexedDB.'));
    };
  });
}

/**
 * Recursively extracts matching MT-32 / CM-32L ROMs from nested .ZIP archives up to MAX_ZIP_DEPTH.
 */
async function extractMatchingRomsFromZip(
  zipBuffer: ArrayBuffer,
  collected: Map<CanonicalMT32RomFilename, CollectedRomEntry>,
  depth = 0
): Promise<void> {
  if (depth > MAX_ZIP_DEPTH) {
    return;
  }

  const view = new DataView(zipBuffer);
  const bytes = new Uint8Array(zipBuffer);

  let eocdOffset = -1;
  const minSearch = Math.max(0, bytes.length - 65557);
  for (let i = bytes.length - 22; i >= minSearch; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }

  if (eocdOffset === -1) {
    throw new Error('Invalid or corrupted .ZIP archive (EOCD header not found).');
  }

  const entryCount = view.getUint16(eocdOffset + 10, true);
  let cdOffset = view.getUint32(eocdOffset + 16, true);
  const decoder = new TextDecoder('utf-8');

  for (let i = 0; i < entryCount && cdOffset + 46 <= bytes.length; i++) {
    if (view.getUint32(cdOffset, true) !== 0x02014b50) break;

    const compressionMethod = view.getUint16(cdOffset + 10, true);
    const compressedSize = view.getUint32(cdOffset + 20, true);
    const fileNameLen = view.getUint16(cdOffset + 28, true);
    const extraLen = view.getUint16(cdOffset + 30, true);
    const commentLen = view.getUint16(cdOffset + 32, true);
    const localHeaderOffset = view.getUint32(cdOffset + 42, true);

    const rawName = decoder.decode(bytes.subarray(cdOffset + 46, cdOffset + 46 + fileNameLen));
    cdOffset += 46 + fileNameLen + extraLen + commentLen;

    if (localHeaderOffset + 30 > bytes.length) continue;
    const localNameLen = view.getUint16(localHeaderOffset + 26, true);
    const localExtraLen = view.getUint16(localHeaderOffset + 28, true);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;

    if (dataEnd > bytes.length) continue;

    let extractedBuffer: ArrayBuffer | null = null;
    if (compressionMethod === 0) {
      extractedBuffer = zipBuffer.slice(dataStart, dataEnd);
    } else if (compressionMethod === 8) {
      const decompressedStream = new Blob([zipBuffer.slice(dataStart, dataEnd)])
        .stream()
        .pipeThrough(new DecompressionStream('deflate-raw'));
      extractedBuffer = await new Response(decompressedStream).arrayBuffer();
    }

    if (!extractedBuffer || extractedBuffer.byteLength === 0) continue;

    if (isZipBuffer(rawName, extractedBuffer)) {
      await extractMatchingRomsFromZip(extractedBuffer, collected, depth + 1);
      continue;
    }

    const match = await identifyMt32RomByHash(extractedBuffer);
    if (match) {
      const existing = collected.get(match.canonical);
      if (!existing || match.priority >= existing.priority) {
        collected.set(match.canonical, {
          buffer: extractedBuffer,
          priority: match.priority
        });
      }
    }
  }
}

export interface MT32RomInventoryStatus {
  storedFiles: Set<CanonicalMT32RomFilename>;
  mt32Ready: boolean;
  cm32lReady: boolean;
  missingBySet: Record<MT32RomSetType, CanonicalMT32RomFilename[]>;
}

export const mt32RomStorage = {
  async getInventoryStatus(): Promise<MT32RomInventoryStatus> {
    const db = await openRomDatabase();

    const keys: CanonicalMT32RomFilename[] = await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAllKeys();
      req.onsuccess = () => {
        db.close();
        resolve((req.result as CanonicalMT32RomFilename[]) ?? []);
      };
      req.onerror = () => {
        db.close();
        reject(req.error ?? new Error('Failed to read MT-32 IndexedDB keys.'));
      };
    });

    const storedFiles = new Set<CanonicalMT32RomFilename>(keys);
    const missingMt32 = MT32_REQUIRED_ROMS.mt32.filter(f => !storedFiles.has(f));
    const missingCm32l = MT32_REQUIRED_ROMS.cm32l.filter(f => !storedFiles.has(f));

    return {
      storedFiles,
      mt32Ready: missingMt32.length === 0,
      cm32lReady: missingCm32l.length === 0,
      missingBySet: {
        mt32: missingMt32,
        cm32l: missingCm32l
      }
    };
  },

  async getRomSetBuffers(romSet: MT32RomSetType): Promise<{
    control: ArrayBuffer;
    pcm: ArrayBuffer;
  } | null> {
    const [controlName, pcmName] = MT32_REQUIRED_ROMS[romSet];
    const db = await openRomDatabase();

    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      let control: ArrayBuffer | null = null;
      let pcm: ArrayBuffer | null = null;

      const ctrlReq = store.get(controlName);
      ctrlReq.onsuccess = () => {
        if (ctrlReq.result instanceof ArrayBuffer) {
          control = ctrlReq.result;
        }
      };

      const pcmReq = store.get(pcmName);
      pcmReq.onsuccess = () => {
        if (pcmReq.result instanceof ArrayBuffer) {
          pcm = pcmReq.result;
        }
      };

      tx.oncomplete = () => {
        db.close();
        resolve(control && pcm ? { control, pcm } : null);
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error ?? new Error('Failed to load MT-32 ROM buffers from IndexedDB.'));
      };
    });
  },

  async importFiles(fileList: FileList | File[]): Promise<{
    importedCount: number;
    inventory: MT32RomInventoryStatus;
  }> {
    const files = Array.from(fileList);
    const collected = new Map<CanonicalMT32RomFilename, CollectedRomEntry>();

    for (const file of files) {
      const lowerName = file.name.toLowerCase();
      if (/\.(rar|7z)$/i.test(lowerName)) {
        throw new Error('Unsupported archive (.rar / .7z). Please extract the files or use a .zip archive.');
      }

      const buffer = await file.arrayBuffer();

      if (isZipBuffer(file.name, buffer)) {
        await extractMatchingRomsFromZip(buffer, collected, 0);
      } else {
        const match = await identifyMt32RomByHash(buffer);
        if (match) {
          const existing = collected.get(match.canonical);
          if (!existing || match.priority >= existing.priority) {
            collected.set(match.canonical, {
              buffer,
              priority: match.priority
            });
          }
        }
      }
    }

    await saveRomEntries(collected);
    const inventory = await this.getInventoryStatus();

    return {
      importedCount: collected.size,
      inventory
    };
  },

  async clearAllRoms(): Promise<void> {
    const db = await openRomDatabase();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error ?? new Error('Failed to clear MT-32 IndexedDB store.'));
      };
    });
  }
};