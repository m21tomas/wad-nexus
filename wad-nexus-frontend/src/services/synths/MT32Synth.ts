/**
 * @file MT32Synth.ts
 * @brief WebAssembly bridge and Web Audio synthesizer wrapper for Munt (Roland MT-32 / CM-32L).
 */
// src/services/synths/MT32Synth.ts
import type { MT32Module } from '../../types/mt32emu';
import {
  mt32RomStorage,
  MT32_REQUIRED_ROMS,
  type MT32RomSetType
} from '../storage/MT32RomStorage';

export type { MT32RomSetType };

export class MT32Synth {
  private module: MT32Module | null = null;
  private ctx: AudioContext | null = null;
  private node: ScriptProcessorNode | null = null;
  private isWasmReady = false;
  private isRomsLoaded = false;
  private currentRomSet: MT32RomSetType | null = null;
  private currentTimeSeconds = 0;
  private sampleRate = 44100;

  private leftBufferPtr = 0;
  private rightBufferPtr = 0;
  private bufferSize = 4096;

  /**
   * Returns true if WASM is initialized and the requested ROM set is already loaded in memory.
   */
  public isReadyForSet(romSet: MT32RomSetType): boolean {
    return this.isWasmReady && this.isRomsLoaded && this.currentRomSet === romSet;
  }

  /**
   * Updates the tracked playback position in seconds for sub-second engine switching.
   */
  public setCurrentTimeSeconds(seconds: number): void {
    this.currentTimeSeconds = Math.max(0, seconds);
  }

  /**
   * Returns the tracked playback position in seconds.
   */
  public getCurrentTimeSeconds(): number {
    return this.currentTimeSeconds;
  }

  /**
   * Loads `/mt32/mt32emu.js` and allocates stereo PCM render buffers in WASM heap.
   */
  public async initialize(sampleRate = 44100): Promise<void> {
    this.sampleRate = sampleRate;
    if (this.isWasmReady && this.module) return;

    if (!window.mt32Module) {
      await new Promise<void>((resolve, reject) => {
        const existing = document.querySelector('script[src="/mt32/mt32emu.js"]');
        if (existing) {
          resolve();
          return;
        }
        const script = document.createElement('script');
        script.src = '/mt32/mt32emu.js';
        script.async = true;
        script.onload = () => resolve();
        script.onerror = () => reject(new Error('Failed to load /mt32/mt32emu.js'));
        document.body.appendChild(script);
      });
    }

    this.module = await new Promise<MT32Module>((resolve) => {
      if (typeof window.mt32Module?._mt32_init === 'function') {
        resolve(window.mt32Module as MT32Module);
        return;
      }
      if (typeof window.Module?._mt32_init === 'function') {
        window.mt32Module = window.Module as MT32Module;
        resolve(window.mt32Module as MT32Module);
        return;
      }
      window.Module = window.Module || {};
      window.Module.onRuntimeInitialized = () => {
        window.mt32Module = window.Module as MT32Module;
        resolve(window.mt32Module as MT32Module);
      };
    });

    if (!this.module) {
      throw new Error('MT-32 WASM module failed to initialize.');
    }

    if (!this.leftBufferPtr) {
      this.leftBufferPtr = this.module._malloc(this.bufferSize * 4);
    }
    if (!this.rightBufferPtr) {
      this.rightBufferPtr = this.module._malloc(this.bufferSize * 4);
    }

    this.isWasmReady = true;
  }

  /**
   * Passes an arbitrary file buffer to Munt's SHA-1 ROM database.
   * Returns `slot * 100 + priority` (e.g., 110 for MT-32 v1.07, 310 for CM-32L v1.02),
   * or `0` if unrecognized.
   */
  public async identifyRomBuffer(buffer: ArrayBuffer): Promise<number> {
    if (!this.isWasmReady || !this.module) {
      await this.initialize(this.sampleRate);
      if (!this.module) {
        return 0;
      }
    }

    const bytes = new Uint8Array(buffer);
    if (bytes.length === 0) return 0;

    const ptr = this.module._malloc(bytes.length);
    if (!ptr) return 0;

    try {
      this.module.HEAPU8.set(bytes, ptr);
      return this.module._mt32_identify_rom_buffer(ptr, bytes.length);
    } finally {
      this.module._free(ptr);
    }
  }

  /**
   * Loads the selected ROM set (`mt32` or `cm32l`) from browser IndexedDB or `/mt32/`.
   * Returns `true` if ROMs were loaded and verified by Munt, or `false` if missing.
   */
  public async loadRoms(romSet: MT32RomSetType = 'mt32'): Promise<boolean> {
    if (!this.isWasmReady || !this.module) {
      throw new Error('MT32Synth must be initialized before loading ROMs.');
    }

    this.isRomsLoaded = false;
    this.currentRomSet = null;
    let ctrlRom: ArrayBuffer | undefined;
    let pcmRom: ArrayBuffer | undefined;

    const cached = await mt32RomStorage.getRomSetBuffers(romSet);
    if (cached) {
      ctrlRom = cached.control;
      pcmRom = cached.pcm;
    } else {
      const [ctrlFile, pcmFile] = MT32_REQUIRED_ROMS[romSet];
      const [ctrlRes, pcmRes] = await Promise.all([
        fetch(`/mt32/${ctrlFile}`),
        fetch(`/mt32/${pcmFile}`)
      ]);

      const ctrlType = ctrlRes.headers.get('content-type') ?? '';
      const pcmType = pcmRes.headers.get('content-type') ?? '';

      if (
        !ctrlRes.ok ||
        !pcmRes.ok ||
        ctrlType.includes('text/html') ||
        pcmType.includes('text/html')
      ) {
        return false;
      }

      ctrlRom = await ctrlRes.arrayBuffer();
      pcmRom = await pcmRes.arrayBuffer();
    }

    const ctrlArray = new Uint8Array(ctrlRom);
    const pcmArray = new Uint8Array(pcmRom);

    const ctrlPtr = this.module._malloc(ctrlArray.length);
    const pcmPtr = this.module._malloc(pcmArray.length);

    if (!ctrlPtr || !pcmPtr) {
      if (ctrlPtr) this.module._free(ctrlPtr);
      if (pcmPtr) this.module._free(pcmPtr);
      throw new Error('Failed to allocate WASM heap memory for MT-32 ROMs.');
    }

    try {
      this.module.HEAPU8.set(ctrlArray, ctrlPtr);
      this.module.HEAPU8.set(pcmArray, pcmPtr);

      const initRes = this.module._mt32_init(this.sampleRate);
      if (initRes === 0) {
        throw new Error('MT-32 context creation failed in WASM bridge.');
      }

      const loadRes = this.module._mt32_load_roms(
        ctrlPtr,
        ctrlArray.length,
        pcmPtr,
        pcmArray.length
      );

      if (loadRes === 0) {
        throw new Error('Munt rejected ROM files (invalid ROM checksum or corrupted dump).');
      }
    } finally {
      this.module._free(ctrlPtr);
      this.module._free(pcmPtr);
    }

    this.isRomsLoaded = true;
    this.currentRomSet = romSet;
    return true;
  }

  /**
   * Marks cached ROM state as unloaded (used when clearing ROMs from IndexedDB).
   */
  public resetLoadedState(): void {
    this.isRomsLoaded = false;
    this.currentRomSet = null;
    this.currentTimeSeconds = 0;
  }

  public connectAudio(audioCtx: AudioContext, destination: AudioNode): void {
    if (!this.node || this.ctx !== audioCtx) {
      if (this.node) {
        try {
          this.node.disconnect();
        } catch {
          // Ignore disconnect errors
        }
      }
      this.ctx = audioCtx;
      this.node = this.ctx.createScriptProcessor(this.bufferSize, 0, 2);
      this.node.onaudioprocess = (e) => this.processAudio(e);
    }
    this.node.connect(destination);
  }

  private processAudio(e: AudioProcessingEvent): void {
    if (!this.module || !this.isWasmReady || !this.isRomsLoaded) return;

    const leftOut = e.outputBuffer.getChannelData(0);
    const rightOut = e.outputBuffer.getChannelData(1);
    const frames = e.outputBuffer.length;

    this.module._mt32_render_audio(this.leftBufferPtr, this.rightBufferPtr, frames);

    const leftOffset = this.leftBufferPtr >> 2;
    const rightOffset = this.rightBufferPtr >> 2;

    leftOut.set(this.module.HEAPF32.subarray(leftOffset, leftOffset + frames));
    rightOut.set(this.module.HEAPF32.subarray(rightOffset, rightOffset + frames));
  }

  public sendMidiShort(status: number, data1: number, data2: number): void {
    if (!this.module || !this.isRomsLoaded) return;
    const packed = status | (data1 << 8) | (data2 << 16);
    this.module._mt32_send_midi(packed);
  }

  public sendSysEx(data: Uint8Array): void {
    if (!this.module || !this.isRomsLoaded) return;
    const ptr = this.module._malloc(data.length);
    if (!ptr) return;
    try {
      this.module.HEAPU8.set(data, ptr);
      this.module._mt32_send_sysex(ptr, data.length);
    } finally {
      this.module._free(ptr);
    }
  }

  public disconnect(): void {
    if (this.node) {
      try {
        this.node.disconnect();
      } catch {
        // Ignore disconnect errors
      }
    }
  }
}

export const mt32Synth = new MT32Synth();