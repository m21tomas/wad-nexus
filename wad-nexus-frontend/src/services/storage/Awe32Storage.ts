// src/services/Awe32Storage.ts
/**
 * @file Awe32Storage.ts
 * @brief Persistent IndexedDB storage, recursive zero-dependency ZIP extractor,
 *        and header-verified SoundFont / Wave ROM storage matching AWE32Emu
 *        SoundFont.cpp and Emu8000Regs.h (24-bit addressing / 28 MB max DRAM).
 */

const DB_NAME = 'wadnexus_awe32_storage';
const DB_VERSION = 1;
const STORE_FILES = 'awe32_files';
const ACTIVE_BANK_KEY = 'wadnexus_awe32_active_bank';
const OVERLAY_BANK_KEY = 'wadnexus_awe32_overlay_bank';
const MAX_ZIP_DEPTH = 4;
const AWE32_WAVE_ROM_SIZE = 1048576; // Exact 1 MB (1024 * 1024 bytes)

// EMU8000 24-bit sample word addressing = 16,777,216 words = 32 MB total address space.
// First 0x200000 words (4 MB) are reserved for Wave ROM (kDramOffset = 0x200000u),
// leaving 0xE00000 words = 28 MB (29,360,128 bytes) max user DRAM payload.
const AWE32_MAX_DRAM_BYTES = 28 * 1024 * 1024;

export interface StoredAwe32Bank {
  id: string;
  name: string;
  size: number;
  samplesInRom: boolean;
  driverVariant: 0 | 1; // 0 = Win95 (SBK/SF2), 1 = DOS (SBAWE32.MDI)
  buffer: ArrayBuffer;
}

export interface Awe32InventoryStatus {
  hasRom: boolean;
  romName: string | null;
  banks: Omit<StoredAwe32Bank, 'buffer'>[];
  activeBankId: string | null;
  overlayBankId: string | null;
  isReady: boolean;
}

interface ExtractedCandidate {
  fileName: string;
  buffer: ArrayBuffer;
}

function isZipBuffer(fileName: string, buffer: ArrayBuffer): boolean {
  if (fileName.toLowerCase().endsWith('.zip')) return true;
  if (buffer.byteLength >= 4) {
    return new DataView(buffer).getUint32(0, true) === 0x04034b50; // "PK\x03\x04"
  }
  return false;
}

function inspectSoundFontBuffer(buffer: ArrayBuffer): {
  valid: boolean;
  hasOwnSampleData: boolean;
  sampleDataBytes: number;
} {
  if (buffer.byteLength < 12) {
    return { valid: false, hasOwnSampleData: false, sampleDataBytes: 0 };
  }
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);

  if (
    bytes[0] !== 0x52 || bytes[1] !== 0x49 || bytes[2] !== 0x46 || bytes[3] !== 0x46 ||
    bytes[8] !== 0x73 || bytes[9] !== 0x66 || bytes[10] !== 0x62 || bytes[11] !== 0x6b
  ) {
    return { valid: false, hasOwnSampleData: false, sampleDataBytes: 0 };
  }

  const riffEnd = Math.min(buffer.byteLength, 8 + view.getUint32(4, true));
  const pos = 12;
  let hasIfIl = false;
  let hasShdr = false;
  let sampleDataBytes = 0;

  const walk = (start: number, end: number) => {
    let cursor = start;
    while (cursor + 8 <= end) {
      const id = String.fromCharCode(bytes[cursor], bytes[cursor + 1], bytes[cursor + 2], bytes[cursor + 3]);
      const size = view.getUint32(cursor + 4, true);
      const data = cursor + 8;
      if (data > end) break;

      if (id === 'LIST' && data + 4 <= end) {
        walk(data + 4, Math.min(data + size, end));
      } else if (id === 'ifil') {
        hasIfIl = true;
      } else if (id === 'shdr') {
        hasShdr = true;
      } else if (id === 'smpl' && size > 0) {
        sampleDataBytes = size;
      }

      cursor = data + size + (size & 1);
    }
  };

  walk(pos, riffEnd);
  return {
    valid: hasIfIl && hasShdr,
    hasOwnSampleData: sampleDataBytes > 0,
    sampleDataBytes
  };
}

/*
function isValidMilesMdiDriver(buffer: ArrayBuffer): boolean {
  if (buffer.byteLength < 7) return false;
  const b = new Uint8Array(buffer, 0, 7);
  return (
    b[0] === 0x41 && // 'A'
    b[1] === 0x49 && // 'I'
    b[2] === 0x4c && // 'L'
    b[3] === 0x33 && // '3'
    b[4] === 0x4d && // 'M'
    b[5] === 0x44 && // 'D'
    b[6] === 0x49    // 'I'
  );
}
*/
/**
 * Locates the "AIL3MDI" header inside 1994 raw (32 KB) or 1995 MZ-wrapped (37 KB+)
 * Miles Sound System .MDI drivers and returns a buffer starting at "AIL3MDI"
 * so both storage validation and C++ SoundFont.cpp recognize it cleanly.
 */
function normalizeMilesMdiDriver(buffer: ArrayBuffer): ArrayBuffer | null {
  if (buffer.byteLength < 7) return null;
  const bytes = new Uint8Array(buffer);
  const searchLimit = Math.min(bytes.length - 7, 8192);

  for (let i = 0; i <= searchLimit; i++) {
    if (
      bytes[i] === 0x41 &&     // 'A'
      bytes[i + 1] === 0x49 && // 'I'
      bytes[i + 2] === 0x4c && // 'L'
      bytes[i + 3] === 0x33 && // '3'
      bytes[i + 4] === 0x4d && // 'M'
      bytes[i + 5] === 0x44 && // 'D'
      bytes[i + 6] === 0x49    // 'I'
    ) {
      return i === 0 ? buffer : buffer.slice(i);
    }
  }

  return null;
}

function openAwe32Database(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = window.indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_FILES)) {
        db.createObjectStore(STORE_FILES, { keyPath: 'id' });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Failed to open AWE32 IndexedDB.'));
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

async function collectCandidatesFromZip(
  zipBuffer: ArrayBuffer,
  out: ExtractedCandidate[],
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

    const baseName = rawName.split(/[/\\]/).pop() || '';
    if (!baseName || baseName.startsWith('.') || rawName.startsWith('__MACOSX')) continue;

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

    if (isZipBuffer(baseName, extractedBuffer)) {
      await collectCandidatesFromZip(extractedBuffer, out, depth + 1);
      continue;
    }

    if (/\.(txt|nfo|md|pdf|exe|com|bat|mid|midi|rmi|xmi|syx|png|jpg|jpeg|xml|sqlite|torrent)$/i.test(baseName)) {
      continue;
    }

    out.push({ fileName: baseName, buffer: extractedBuffer });
  }
}

export const awe32Storage = {
  async getInventoryStatus(): Promise<Awe32InventoryStatus> {
    const db = await openAwe32Database();

    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_FILES, 'readonly');
      const store = tx.objectStore(STORE_FILES);
      const req = store.getAll();

      req.onsuccess = () => {
        db.close();
        const all = (req.result as Array<{
          id: string;
          name: string;
          size: number;
          samplesInRom?: boolean;
          driverVariant?: 0 | 1;
        }>) ?? [];

        const rom = all.find(f => f.id === 'ROM_1MB') || null;
        const banks = all
          .filter(f => f.id.startsWith('BANK_'))
          .map(b => ({
            id: b.id,
            name: b.name,
            size: b.size,
            samplesInRom: Boolean(b.samplesInRom),
            driverVariant: (b.driverVariant ?? 0) as 0 | 1
          }));

        let activeBankId = localStorage.getItem(ACTIVE_BANK_KEY);
        if (banks.length > 0 && !banks.some(b => b.id === activeBankId)) {
          activeBankId = banks[0].id;
          localStorage.setItem(ACTIVE_BANK_KEY, activeBankId);
        } else if (banks.length === 0) {
          activeBankId = null;
        }

        let overlayBankId = localStorage.getItem(OVERLAY_BANK_KEY);
        if (!overlayBankId || overlayBankId === activeBankId || !banks.some(b => b.id === overlayBankId)) {
          overlayBankId = null;
          localStorage.removeItem(OVERLAY_BANK_KEY);
        }

        resolve({
          hasRom: Boolean(rom),
          romName: rom ? rom.name : null,
          banks,
          activeBankId,
          overlayBankId,
          isReady: Boolean(rom) && banks.length > 0
        });
      };

      req.onerror = () => {
        db.close();
        reject(req.error ?? new Error('Failed to read AWE32 IndexedDB inventory.'));
      };
    });
  },

  async getActiveBuffers(): Promise<{
    romBuffer: ArrayBuffer;
    bank: StoredAwe32Bank;
    overlayBank: StoredAwe32Bank | null;
  } | null> {
    const status = await this.getInventoryStatus();
    if (!status.isReady || !status.activeBankId) return null;

    const db = await openAwe32Database();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_FILES, 'readonly');
      const store = tx.objectStore(STORE_FILES);
      const romReq = store.get('ROM_1MB');
      const bankReq = store.get(status.activeBankId!);
      const overlayReq = status.overlayBankId ? store.get(status.overlayBankId) : null;

      tx.oncomplete = () => {
        db.close();
        if (!romReq.result?.buffer || !bankReq.result?.buffer) {
          resolve(null);
          return;
        }
        resolve({
          romBuffer: romReq.result.buffer as ArrayBuffer,
          bank: bankReq.result as StoredAwe32Bank,
          overlayBank: (overlayReq?.result?.buffer ? (overlayReq.result as StoredAwe32Bank) : null)
        });
      };

      tx.onerror = () => {
        db.close();
        reject(tx.error ?? new Error('Failed to load AWE32 buffers from IndexedDB.'));
      };
    });
  },

  setActiveBank(bankId: string): void {
    localStorage.setItem(ACTIVE_BANK_KEY, bankId);
    if (localStorage.getItem(OVERLAY_BANK_KEY) === bankId) {
      localStorage.removeItem(OVERLAY_BANK_KEY);
    }
  },

  setOverlayBank(bankId: string | null): void {
    if (!bankId) {
      localStorage.removeItem(OVERLAY_BANK_KEY);
    } else {
      localStorage.setItem(OVERLAY_BANK_KEY, bankId);
    }
  },

  async importFiles(
    fileList: FileList | File[]
  ): Promise<{ importedCount: number; inventory: Awe32InventoryStatus }> {
    const files = Array.from(fileList);
    const existingStatus = await this.getInventoryStatus();
    const candidates: ExtractedCandidate[] = [];

    for (const file of files) {
      const lowerName = file.name.toLowerCase();
      if (/\.(rar|7z)$/i.test(lowerName)) {
        throw new Error('Unsupported archive (.rar / .7z). Please extract the files or use a .zip archive.');
      }

      const buffer = await file.arrayBuffer();

      if (isZipBuffer(file.name, buffer)) {
        await collectCandidatesFromZip(buffer, candidates, 0);
      } else {
        const baseName = file.name.split(/[/\\]/).pop() || file.name;
        candidates.push({ fileName: baseName, buffer });
      }
    }

    let importedCount = 0;
    const records: Array<Record<string, unknown>> = [];
    const importedBanks: Array<{ id: string; isDriverMdi: boolean }> = [];

    for (const { fileName, buffer } of candidates) {
      const lower = fileName.toLowerCase();

      // 1. Exact 1 MB (1,048,576 bytes) EMU8000 Wave ROM
      if (
        buffer.byteLength === AWE32_WAVE_ROM_SIZE &&
        (lower.endsWith('.raw') || lower.endsWith('.rom') || lower.endsWith('.bin'))
      ) {
        records.push({
          id: 'ROM_1MB',
          name: fileName,
          size: buffer.byteLength,
          buffer
        });
        importedCount++;
        continue;
      }

      // 2. SoundFont 1.0 (.sbk) or SoundFont 2.x (.sf2)
      if (lower.endsWith('.sbk') || lower.endsWith('.sf2')) {
        const sf = inspectSoundFontBuffer(buffer);
        if (sf.valid) {
          if (sf.sampleDataBytes > AWE32_MAX_DRAM_BYTES) {
            const payloadMb = (sf.sampleDataBytes / (1024 * 1024)).toFixed(1);
            throw new Error(
              `${fileName}: SoundFont sample data (${payloadMb} MB) exceeds the EMU8000 24-bit hardware DRAM limit (28 MB max).`
            );
          }

          const bankId = `BANK_${fileName.toUpperCase()}`;
          records.push({
            id: bankId,
            name: fileName,
            size: buffer.byteLength,
            samplesInRom: !sf.hasOwnSampleData,
            driverVariant: 0,
            buffer
          });
          importedBanks.push({ id: bankId, isDriverMdi: false });
          importedCount++;
          continue;
        }
      }

      /*
      // 3. DOS Miles Sound System driver ("AIL3MDI")
      if (lower.endsWith('.mdi') && isValidMilesMdiDriver(buffer)) {
        const bankId = `BANK_${fileName.toUpperCase()}`;
        records.push({
          id: bankId,
          name: fileName,
          size: buffer.byteLength,
          samplesInRom: true,
          driverVariant: 1,
          buffer
        });
        importedBanks.push({ id: bankId, isDriverMdi: true });
        importedCount++;
      }
      */
      // 3. DOS Miles Sound System driver ("AIL3MDI" at offset 0 or after 1995 MZ stub)
      if (lower.endsWith('.mdi')) {
        const normalizedMdi = normalizeMilesMdiDriver(buffer);
        if (normalizedMdi) {
          const bankId = `BANK_${fileName.toUpperCase()}`;
          records.push({
            id: bankId,
            name: fileName,
            size: buffer.byteLength,
            samplesInRom: true,
            driverVariant: 1,
            buffer: normalizedMdi
          });
          importedBanks.push({ id: bankId, isDriverMdi: true });
          importedCount++;
        }
      }
    }
    /*
    if (importedBanks.length > 0) {
      const mdiBank = importedBanks.find(b => b.isDriverMdi);
      if (mdiBank) {
        localStorage.setItem(ACTIVE_BANK_KEY, mdiBank.id);
        const nonMdi = importedBanks.find(b => !b.isDriverMdi);
        if (nonMdi) {
          localStorage.setItem(OVERLAY_BANK_KEY, nonMdi.id);
        }
      } else if (!existingStatus.activeBankId) {
        localStorage.setItem(ACTIVE_BANK_KEY, importedBanks[0].id);
        if (importedBanks.length > 1) {
          localStorage.setItem(OVERLAY_BANK_KEY, importedBanks[1].id);
        }
      } else {
        // Keep the existing base bank (e.g. SBAWE32.MDI) and auto-layer the newly added bank on top
        const newOverlay = importedBanks[importedBanks.length - 1];
        if (newOverlay.id !== existingStatus.activeBankId) {
          localStorage.setItem(OVERLAY_BANK_KEY, newOverlay.id);
        }
      }
    }
    */
   if (importedBanks.length > 0) {
      // Only the very first time (when no BASE bank is present) selecting an initial BASE, so that the synthesizer can start up.
      if (!existingStatus.activeBankId) {
        const mdiBank = importedBanks.find(b => b.isDriverMdi);
        const initialBase = mdiBank ?? importedBanks[0];
        localStorage.setItem(ACTIVE_BANK_KEY, initialBase.id);
      }
    }

    if (records.length > 0) {
      const db = await openAwe32Database();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_FILES, 'readwrite');
        const store = tx.objectStore(STORE_FILES);
        for (const rec of records) {
          store.put(rec);
        }
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => {
          db.close();
          reject(tx.error ?? new Error('Failed to save AWE32 files to IndexedDB.'));
        };
      });

      await requestPersistentStorage();
    }

    const inventory = await this.getInventoryStatus();
    return { importedCount, inventory };
  },

  async clearAll(): Promise<void> {
    localStorage.removeItem(ACTIVE_BANK_KEY);
    localStorage.removeItem(OVERLAY_BANK_KEY);
    const db = await openAwe32Database();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_FILES, 'readwrite');
      tx.objectStore(STORE_FILES).clear();
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error ?? new Error('Failed to clear AWE32 IndexedDB store.'));
      };
    });
  }
};