/**
 * @file SC55RomStorage.ts
 * @brief Persistent IndexedDB storage, recursive zero-dependency ZIP extractor,
 *        and byte-verified C++ ROM combination selector for Roland SC-55 (MK1) and SC-55mkII.
 */

const DB_NAME = 'wadnexus-sc55-roms';
const DB_VERSION = 1;
const STORE_NAME = 'romFiles';
const MAX_ZIP_DEPTH = 4;

export type SC55RomSetType = 'mkI' | 'mkII';

export const SC55_REQUIRED_ROMS = {
  mkI: [
    'sc55_rom1.bin',
    'sc55_rom2.bin',
    'sc55_waverom1.bin',
    'sc55_waverom2.bin',
    'sc55_waverom3.bin'
  ],
  mkII: [
    'rom1.bin',
    'rom2.bin',
    'rom_sm.bin',
    'waverom1.bin',
    'waverom2.bin'
  ]
} as const;

export type CanonicalRomFilename =
  | (typeof SC55_REQUIRED_ROMS)['mkI'][number]
  | (typeof SC55_REQUIRED_ROMS)['mkII'][number];

export type RomBufferIdentifier = (buffer: ArrayBuffer) => Promise<number>;
export type RomSetValidator = (
  romSet: SC55RomSetType,
  candidates: Map<CanonicalRomFilename, ArrayBuffer[]>
) => Promise<Map<CanonicalRomFilename, ArrayBuffer> | null>;

const BIT_TO_CANONICAL_ROM: Array<{ bit: number; canonicalName: CanonicalRomFilename }> = [
  // MK1 family (SC-55 v1.00 - v1.21, SC-155, SC-55ST)
  { bit: 0, canonicalName: 'sc55_rom1.bin' },
  { bit: 1, canonicalName: 'sc55_rom2.bin' },
  { bit: 3, canonicalName: 'sc55_waverom1.bin' },
  { bit: 4, canonicalName: 'sc55_waverom2.bin' },
  { bit: 5, canonicalName: 'sc55_waverom3.bin' },
  // MK2 family (SC-55mkII)
  { bit: 8, canonicalName: 'rom1.bin' },
  { bit: 9, canonicalName: 'rom2.bin' },
  { bit: 10, canonicalName: 'rom_sm.bin' },
  { bit: 11, canonicalName: 'waverom1.bin' },
  { bit: 12, canonicalName: 'waverom2.bin' }
];

function mapBitmaskToCanonicalNames(mask: number): CanonicalRomFilename[] {
  const matched: CanonicalRomFilename[] = [];
  for (const entry of BIT_TO_CANONICAL_ROM) {
    if ((mask & (1 << entry.bit)) !== 0) {
      matched.push(entry.canonicalName);
    }
  }
  return matched;
}

function areBuffersEqual(a: ArrayBuffer, b: ArrayBuffer): boolean {
  if (a.byteLength !== b.byteLength) return false;
  const viewA = new Uint8Array(a);
  const viewB = new Uint8Array(b);
  for (let i = 0; i < viewA.length; i++) {
    if (viewA[i] !== viewB[i]) return false;
  }
  return true;
}

function addCandidateBuffer(
  candidates: Map<CanonicalRomFilename, ArrayBuffer[]>,
  canonicalName: CanonicalRomFilename,
  buffer: ArrayBuffer
): void {
  const existing = candidates.get(canonicalName) ?? [];
  if (!existing.some(item => areBuffersEqual(item, buffer))) {
    existing.push(buffer);
    candidates.set(canonicalName, existing);
  }
}

function isZipBuffer(fileName: string, buffer: ArrayBuffer): boolean {
  if (fileName.toLowerCase().endsWith('.zip')) return true;
  if (buffer.byteLength >= 4) {
    return new DataView(buffer).getUint32(0, true) === 0x04034b50; // "PK\x03\x04"
  }
  return false;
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
    request.onerror = () => reject(request.error ?? new Error('Failed to open SC-55 IndexedDB.'));
  });
}

async function requestPersistentStorage(): Promise<void> {
  if (navigator.storage && navigator.storage.persist) {
    const isPersisted = await navigator.storage.persisted();
    if (!isPersisted) {
      await navigator.storage.persist();
    }
  }
}

async function saveRomEntries(entries: Map<CanonicalRomFilename, ArrayBuffer>): Promise<void> {
  if (entries.size === 0) return;
  const db = await openRomDatabase();

  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);

    entries.forEach((buffer, fileName) => {
      store.put(buffer, fileName);
    });

    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error('Failed to save ROM files to IndexedDB.'));
    };
  });

  await requestPersistentStorage();
}

/**
 * Recursively collects all unique matching ROM byte buffers across nested .ZIP archives
 * without overwriting earlier candidates.
 */
async function collectCandidatesFromZip(
  zipBuffer: ArrayBuffer,
  candidates: Map<CanonicalRomFilename, ArrayBuffer[]>,
  identifyBuffer: RomBufferIdentifier,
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
      await collectCandidatesFromZip(extractedBuffer, candidates, identifyBuffer, depth + 1);
      continue;
    }

    if (/\.(txt|nfo|md|pdf|exe|com|bat|mid|syx|png|jpg|jpeg|xml|sqlite|torrent)$/i.test(rawName)) {
      continue;
    }

    const mask = await identifyBuffer(extractedBuffer);
    for (const canonical of mapBitmaskToCanonicalNames(mask)) {
      addCandidateBuffer(candidates, canonical, extractedBuffer);
    }
  }
}

export interface SC55RomInventoryStatus {
  storedFiles: Set<CanonicalRomFilename>;
  v121Ready: boolean;
  mkIIReady: boolean;
  missingBySet: Record<SC55RomSetType, CanonicalRomFilename[]>;
}

export const sc55RomStorage = {
  async getInventoryStatus(): Promise<SC55RomInventoryStatus> {
    const db = await openRomDatabase();

    const keys: CanonicalRomFilename[] = await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAllKeys();
      req.onsuccess = () => {
        db.close();
        resolve((req.result as CanonicalRomFilename[]) ?? []);
      };
      req.onerror = () => {
        db.close();
        reject(req.error ?? new Error('Failed to read IndexedDB keys.'));
      };
    });

    const storedFiles = new Set<CanonicalRomFilename>(keys);
    const missingV121 = SC55_REQUIRED_ROMS['mkI'].filter(f => !storedFiles.has(f));
    const missingMkII = SC55_REQUIRED_ROMS['mkII'].filter(f => !storedFiles.has(f));

    return {
      storedFiles,
      v121Ready: missingV121.length === 0,
      mkIIReady: missingMkII.length === 0,
      missingBySet: {
        'mkI': missingV121,
        'mkII': missingMkII
      }
    };
  },

  async getRomSetBuffers(romSet: SC55RomSetType): Promise<Record<string, ArrayBuffer> | null> {
    const required = SC55_REQUIRED_ROMS[romSet];
    const db = await openRomDatabase();

    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const result: Record<string, ArrayBuffer> = {};
      let missing = false;

      for (const fileName of required) {
        const req = store.get(fileName);
        req.onsuccess = () => {
          if (req.result instanceof ArrayBuffer) {
            result[fileName] = req.result;
          } else {
            missing = true;
          }
        };
      }

      tx.oncomplete = () => {
        db.close();
        resolve(missing ? null : result);
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error ?? new Error('Failed to load ROM buffers from IndexedDB.'));
      };
    });
  },

  async importFiles(
    fileList: FileList | File[],
    identifyBuffer: RomBufferIdentifier,
    validateRomSet: RomSetValidator
  ): Promise<{
    importedCount: number;
    inventory: SC55RomInventoryStatus;
  }> {
    const files = Array.from(fileList);
    const candidates = new Map<CanonicalRomFilename, ArrayBuffer[]>();

    // Include any already stored files in IndexedDB so multi-step imports (uploading ROMs one by one) combine cleanly
    const existingMkI = await this.getRomSetBuffers('mkI');
    if (existingMkI) {
      for (const [k, v] of Object.entries(existingMkI)) {
        addCandidateBuffer(candidates, k as CanonicalRomFilename, v);
      }
    }
    const existingMkII = await this.getRomSetBuffers('mkII');
    if (existingMkII) {
      for (const [k, v] of Object.entries(existingMkII)) {
        addCandidateBuffer(candidates, k as CanonicalRomFilename, v);
      }
    }

    for (const file of files) {
      const lowerName = file.name.toLowerCase();
      if (/\.(rar|7z)$/i.test(lowerName)) {
        throw new Error('Unsupported archive (.rar / .7z). Please extract the files or use a .zip archive.');
      }

      const buffer = await file.arrayBuffer();

      if (isZipBuffer(file.name, buffer)) {
        await collectCandidatesFromZip(buffer, candidates, identifyBuffer, 0);
      } else {
        const mask = await identifyBuffer(buffer);
        for (const canonical of mapBitmaskToCanonicalNames(mask)) {
          addCandidateBuffer(candidates, canonical, buffer);
        }
      }
    }

    const verifiedToSave = new Map<CanonicalRomFilename, ArrayBuffer>();

    const validMkI = await validateRomSet('mkI', candidates);
    if (validMkI) {
      validMkI.forEach((buf, name) => verifiedToSave.set(name, buf));
    } else {
      // Fallback for partial single-file uploads before all 5 MK1 files are present
      for (const name of SC55_REQUIRED_ROMS.mkI) {
        const list = candidates.get(name);
        if (list && list.length === 1) {
          verifiedToSave.set(name, list[0]);
        }
      }
    }

    const validMkII = await validateRomSet('mkII', candidates);
    if (validMkII) {
      validMkII.forEach((buf, name) => verifiedToSave.set(name, buf));
    } else {
      // Fallback for partial single-file uploads before all 5 MK2 files are present
      for (const name of SC55_REQUIRED_ROMS.mkII) {
        const list = candidates.get(name);
        if (list && list.length === 1) {
          verifiedToSave.set(name, list[0]);
        }
      }
    }

    await saveRomEntries(verifiedToSave);
    const inventory = await this.getInventoryStatus();

    return {
      importedCount: verifiedToSave.size,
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
        reject(tx.error ?? new Error('Failed to clear SC-55 IndexedDB store.'));
      };
    });
  }
};