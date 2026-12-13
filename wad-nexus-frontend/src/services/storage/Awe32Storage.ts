// src/services/storage/Awe32Storage.ts
/**
 * @file Awe32Storage.ts
 * @brief Persistent IndexedDB storage, recursive zero-dependency ZIP extractor,
 *        ordered SoundFont chain manager (OVR / @1..@127 slots), and hardware
 *        configuration storage matching AWE32Emu (24-bit addressing / 28 MB max DRAM).
 */

const DB_NAME = 'wadnexus_awe32_storage';
const DB_VERSION = 1;
const STORE_FILES = 'awe32_files';

const ACTIVE_BANK_KEY = 'wadnexus_awe32_active_bank';
const OVERLAY_BANK_KEY = 'wadnexus_awe32_overlay_bank';
const BANK_CHAIN_KEY = 'wadnexus_awe32_bank_chain_v1';
const DRIVER_VARIANT_KEY = 'wadnexus_awe32_driver_variant';
const RAM_KB_KEY = 'wadnexus_awe32_ram_kb';

const MAX_ZIP_DEPTH = 4;
const AWE32_WAVE_ROM_SIZE = 1048576; // Exact 1 MB (1024 * 1024 bytes)
const AWE32_MAX_DRAM_BYTES = 28 * 1024 * 1024;

export type Awe32DriverVariant = 0 | 1 | 2; // 0 = Win95 (SBAWE.VXD), 1 = DOS (SBAWE32.MDI), 2 = DOS SDK
export type Awe32RamKb = 512 | 2048 | 8192 | 28672;

export interface StoredAwe32Bank {
  id: string;
  name: string;
  size: number;
  samplesInRom: boolean;
  driverVariant: 0 | 1; // 0 = SBK/SF2, 1 = DOS MDI driver
  buffer: ArrayBuffer;
}

export interface Awe32BankChainEntry {
  uid: string;
  bankId: string;
  /** -1 = OVR (Bank 0 override / ROM bank description), 1..127 = dedicated CC 0 slot (@1..@127) */
  midiBank: number;
  /** Optional user override for ROM-only sample mapping (--rombank) */
  samplesInRomOverride?: boolean;
}

export interface ResolvedAwe32ChainItem {
  uid: string;
  bankId: string;
  name: string;
  size: number;
  samplesInRom: boolean;
  driverVariant: 0 | 1;
  midiBank: number;
  buffer: ArrayBuffer;
}

export interface Awe32InventoryStatus {
  hasRom: boolean;
  romName: string | null;
  banks: Omit<StoredAwe32Bank, 'buffer'>[];
  bankChain: Awe32BankChainEntry[];
  activeBankId: string | null;
  overlayBankId: string | null;
  driverVariant: Awe32DriverVariant;
  ramKb: Awe32RamKb;
  isReady: boolean;
}

interface ExtractedCandidate {
  fileName: string;
  buffer: ArrayBuffer;
}

function generateEntryUid(): string {
  return `chain_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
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

/**
 * Locates the "AIL3MDI" header inside 1994 raw (32 KB) or 1995 MZ-wrapped (37 KB+)
 * Miles Sound System .MDI drivers and returns a buffer starting at "AIL3MDI".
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

function readStoredBankChain(validBankIds: Set<string>, fallbackBanks: Omit<StoredAwe32Bank, 'buffer'>[]): Awe32BankChainEntry[] {
  let parsed: Awe32BankChainEntry[] | null = null;
  try {
    const raw = localStorage.getItem(BANK_CHAIN_KEY);
    if (raw) {
      const arr = JSON.parse(raw);
      if (Array.isArray(arr)) {
        parsed = arr
          .filter((item): item is Awe32BankChainEntry =>
            item &&
            typeof item.bankId === 'string' &&
            validBankIds.has(item.bankId)
          )
          .map(item => ({
            uid: typeof item.uid === 'string' && item.uid ? item.uid : generateEntryUid(),
            bankId: item.bankId,
            midiBank: typeof item.midiBank === 'number' ? item.midiBank : -1,
            ...(typeof item.samplesInRomOverride === 'boolean'
              ? { samplesInRomOverride: item.samplesInRomOverride }
              : {})
          }));
      }
    }
  } catch {
    parsed = null;
  }

  // One-time migration from legacy 2-slot keys (ACTIVE_BANK_KEY / OVERLAY_BANK_KEY)
  if (!parsed) {
    parsed = [];
    const legacyBase = localStorage.getItem(ACTIVE_BANK_KEY);
    const legacyOverlay = localStorage.getItem(OVERLAY_BANK_KEY);

    if (legacyBase && validBankIds.has(legacyBase)) {
      parsed.push({ uid: generateEntryUid(), bankId: legacyBase, midiBank: -1 });
    } else if (fallbackBanks.length > 0) {
      const mdiBank = fallbackBanks.find(b => b.driverVariant === 1);
      const initial = mdiBank ?? fallbackBanks[0];
      parsed.push({ uid: generateEntryUid(), bankId: initial.id, midiBank: -1 });
    }

    if (legacyOverlay && legacyOverlay !== legacyBase && validBankIds.has(legacyOverlay)) {
      parsed.push({ uid: generateEntryUid(), bankId: legacyOverlay, midiBank: -1 });
    }

    if (parsed.length > 0) {
      localStorage.setItem(BANK_CHAIN_KEY, JSON.stringify(parsed));
    }
  }

  if (parsed.length === 0 && fallbackBanks.length > 0) {
    const mdiBank = fallbackBanks.find(b => b.driverVariant === 1);
    const initial = mdiBank ?? fallbackBanks[0];
    parsed = [{ uid: generateEntryUid(), bankId: initial.id, midiBank: -1 }];
    localStorage.setItem(BANK_CHAIN_KEY, JSON.stringify(parsed));
  }

  return parsed;
}

export const awe32Storage = {
  getDriverVariant(): Awe32DriverVariant {
    const raw = Number(localStorage.getItem(DRIVER_VARIANT_KEY));
    if (raw === 1 || raw === 2) return raw;
    return 0;
  },

  setDriverVariant(variant: Awe32DriverVariant): void {
    localStorage.setItem(DRIVER_VARIANT_KEY, String(variant));
  },

  getRamKb(): Awe32RamKb {
    const raw = Number(localStorage.getItem(RAM_KB_KEY));
    if (raw === 512 || raw === 2048 || raw === 8192 || raw === 28672) {
      return raw;
    }
    return 8192;
  },

  setRamKb(ramKb: Awe32RamKb): void {
    localStorage.setItem(RAM_KB_KEY, String(ramKb));
  },

  setBankChain(entries: Awe32BankChainEntry[]): void {
    localStorage.setItem(BANK_CHAIN_KEY, JSON.stringify(entries));
    if (entries.length > 0) {
      localStorage.setItem(ACTIVE_BANK_KEY, entries[0].bankId);
      if (entries.length > 1) {
        localStorage.setItem(OVERLAY_BANK_KEY, entries[1].bankId);
      } else {
        localStorage.removeItem(OVERLAY_BANK_KEY);
      }
    } else {
      localStorage.removeItem(ACTIVE_BANK_KEY);
      localStorage.removeItem(OVERLAY_BANK_KEY);
    }
  },

  async setBaseBankInChain(bankId: string): Promise<Awe32BankChainEntry[]> {
    const status = await this.getInventoryStatus();
    const targetBank = status.banks.find(b => b.id === bankId);
    if (!targetBank) return status.bankChain;

    const existingFirst = status.bankChain[0];
    const updatedFirst: Awe32BankChainEntry = {
      uid: existingFirst?.uid ?? generateEntryUid(),
      bankId,
      midiBank: existingFirst?.midiBank ?? -1
    };

    const nextChain: Awe32BankChainEntry[] = [
      updatedFirst,
      ...status.bankChain.slice(1)
    ];
    this.setBankChain(nextChain);

    // Automatically switch to DOS driver family when selecting a Miles .MDI driver bank
    if (targetBank.driverVariant === 1) {
      this.setDriverVariant(1);
    }

    return nextChain;
  },

  async addBankToChain(bankId: string, midiBank = -1): Promise<Awe32BankChainEntry[]> {
    const status = await this.getInventoryStatus();
    const targetBank = status.banks.find(b => b.id === bankId);
    if (!targetBank) return status.bankChain;

    const nextChain: Awe32BankChainEntry[] = [
      ...status.bankChain,
      {
        uid: generateEntryUid(),
        bankId,
        midiBank
      }
    ];
    this.setBankChain(nextChain);

    // Automatically switch to DOS driver family when adding a Miles .MDI driver bank
    if (targetBank.driverVariant === 1) {
      this.setDriverVariant(1);
    }

    return nextChain;
  },

  async removeBankFromChain(uid: string): Promise<Awe32BankChainEntry[]> {
    const status = await this.getInventoryStatus();
    const nextChain = status.bankChain.filter(item => item.uid !== uid);
    this.setBankChain(nextChain);
    return nextChain;
  },

  async moveBankInChain(uid: string, direction: 'up' | 'down'): Promise<Awe32BankChainEntry[]> {
    const status = await this.getInventoryStatus();
    const chain = [...status.bankChain];
    const idx = chain.findIndex(item => item.uid === uid);
    if (idx === -1) return chain;

    const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
    if (swapIdx < 0 || swapIdx >= chain.length) return chain;

    const tmp = chain[idx];
    chain[idx] = chain[swapIdx];
    chain[swapIdx] = tmp;

    this.setBankChain(chain);
    return chain;
  },

  async setChainEntryMidiBank(uid: string, midiBank: number): Promise<Awe32BankChainEntry[]> {
    const status = await this.getInventoryStatus();
    const clamped = midiBank < 0 ? -1 : Math.max(1, Math.min(127, Math.round(midiBank)));
    const nextChain = status.bankChain.map(item =>
      item.uid === uid ? { ...item, midiBank: clamped } : item
    );
    this.setBankChain(nextChain);
    return nextChain;
  },

  async setChainEntryRomMode(uid: string, samplesInRomOverride: boolean | undefined): Promise<Awe32BankChainEntry[]> {
    const status = await this.getInventoryStatus();
    const nextChain = status.bankChain.map(item => {
      if (item.uid !== uid) return item;
      const updated: Awe32BankChainEntry = {
        uid: item.uid,
        bankId: item.bankId,
        midiBank: item.midiBank
      };
      if (typeof samplesInRomOverride === 'boolean') {
        updated.samplesInRomOverride = samplesInRomOverride;
      }
      return updated;
    });
    this.setBankChain(nextChain);
    return nextChain;
  },

  async deleteStoredBank(bankId: string): Promise<Awe32InventoryStatus> {
    const db = await openAwe32Database();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_FILES, 'readwrite');
      tx.objectStore(STORE_FILES).delete(bankId);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error ?? new Error('Failed to delete SoundFont bank from IndexedDB.'));
      };
    });

    const status = await this.getInventoryStatus();
    const filteredChain = status.bankChain.filter(item => item.bankId !== bankId);
    this.setBankChain(filteredChain);
    return this.getInventoryStatus();
  },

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

        const validIds = new Set(banks.map(b => b.id));
        const bankChain = readStoredBankChain(validIds, banks);

        const activeBankId = bankChain[0]?.bankId ?? null;
        const overlayBankId = bankChain[1]?.bankId ?? null;

        resolve({
          hasRom: Boolean(rom),
          romName: rom ? rom.name : null,
          banks,
          bankChain,
          activeBankId,
          overlayBankId,
          driverVariant: this.getDriverVariant(),
          ramKb: this.getRamKb(),
          isReady: Boolean(rom) && bankChain.length > 0
        });
      };

      req.onerror = () => {
        db.close();
        reject(req.error ?? new Error('Failed to read AWE32 IndexedDB inventory.'));
      };
    });
  },

  async getActiveChainBuffers(): Promise<{
    romBuffer: ArrayBuffer;
    chain: ResolvedAwe32ChainItem[];
    driverVariant: Awe32DriverVariant;
    ramKb: Awe32RamKb;
  } | null> {
    const status = await this.getInventoryStatus();
    if (!status.isReady || status.bankChain.length === 0) return null;

    const db = await openAwe32Database();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_FILES, 'readonly');
      const store = tx.objectStore(STORE_FILES);
      const req = store.getAll();

      req.onsuccess = () => {
        db.close();
        const records = (req.result as Array<StoredAwe32Bank & { id: string; buffer: ArrayBuffer }>) ?? [];
        const romRec = records.find(r => r.id === 'ROM_1MB');
        if (!romRec?.buffer) {
          resolve(null);
          return;
        }

        const byId = new Map<string, StoredAwe32Bank>();
        for (const r of records) {
          if (r.id.startsWith('BANK_') && r.buffer) {
            byId.set(r.id, r);
          }
        }

        const resolvedChain: ResolvedAwe32ChainItem[] = [];
        for (const entry of status.bankChain) {
          const bankRec = byId.get(entry.bankId);
          if (!bankRec) continue;

          resolvedChain.push({
            uid: entry.uid,
            bankId: bankRec.id,
            name: bankRec.name,
            size: bankRec.size,
            samplesInRom: typeof entry.samplesInRomOverride === 'boolean'
              ? entry.samplesInRomOverride
              : bankRec.samplesInRom,
            driverVariant: bankRec.driverVariant,
            midiBank: entry.midiBank,
            buffer: bankRec.buffer
          });
        }

        if (resolvedChain.length === 0) {
          resolve(null);
          return;
        }

        resolve({
          romBuffer: romRec.buffer,
          chain: resolvedChain,
          driverVariant: status.driverVariant,
          ramKb: status.ramKb
        });
      };

      req.onerror = () => {
        db.close();
        reject(req.error ?? new Error('Failed to load AWE32 bank chain buffers from IndexedDB.'));
      };
    });
  },

  // Backward-compatible wrapper for legacy callers
  async getActiveBuffers(): Promise<{
    romBuffer: ArrayBuffer;
    bank: StoredAwe32Bank;
    overlayBank: StoredAwe32Bank | null;
  } | null> {
    const active = await this.getActiveChainBuffers();
    if (!active || active.chain.length === 0) return null;

    const first = active.chain[0];
    const second = active.chain[1] ?? null;

    return {
      romBuffer: active.romBuffer,
      bank: {
        id: first.bankId,
        name: first.name,
        size: first.size,
        samplesInRom: first.samplesInRom,
        driverVariant: first.driverVariant,
        buffer: first.buffer
      },
      overlayBank: second
        ? {
          id: second.bankId,
          name: second.name,
          size: second.size,
          samplesInRom: second.samplesInRom,
          driverVariant: second.driverVariant,
          buffer: second.buffer
        }
        : null
    };
  },

  // Backward-compatible wrapper for legacy callers
  setActiveBank(bankId: string): void {
    this.setBankChain([{ uid: generateEntryUid(), bankId, midiBank: -1 }]);
  },

  // Backward-compatible wrapper for legacy callers
  setOverlayBank(bankId: string | null): void {
    const baseId = localStorage.getItem(ACTIVE_BANK_KEY);
    if (!baseId) return;
    if (!bankId || bankId === baseId) {
      this.setBankChain([{ uid: generateEntryUid(), bankId: baseId, midiBank: -1 }]);
    } else {
      this.setBankChain([
        { uid: generateEntryUid(), bankId: baseId, midiBank: -1 },
        { uid: generateEntryUid(), bankId, midiBank: -1 }
      ]);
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

    // Only assign an initial Base Bank if the active chain is completely empty (first-time setup).
    // Otherwise, store all newly imported SoundFonts in IndexedDB without altering the active chain.
    if (importedBanks.length > 0 && existingStatus.bankChain.length === 0) {
      const initialBank = importedBanks.find(b => b.isDriverMdi) ?? importedBanks[0];
      this.setBankChain([
        {
          uid: generateEntryUid(),
          bankId: initialBank.id,
          midiBank: -1
        }
      ]);

      if (initialBank.isDriverMdi) {
        this.setDriverVariant(1);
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
    localStorage.removeItem(BANK_CHAIN_KEY);
    localStorage.removeItem(DRIVER_VARIANT_KEY);
    localStorage.removeItem(RAM_KB_KEY);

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