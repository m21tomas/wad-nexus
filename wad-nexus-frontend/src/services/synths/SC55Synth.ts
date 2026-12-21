// src/services/synths/SC55Synth.ts
import { Midi } from '@tonejs/midi';
import type { SC55Module, SC55ModuleFactory } from '../../types/sc55';
import { sc55RomStorage } from '../storage/SC55RomStorage';
import type { CanonicalRomFilename } from '../storage/SC55RomStorage';
import {
  convertContainerToSmf,
  type ConvertContainerOptions,
  type ConvertedMidiResult
} from '../midiContainerConverter';
import {
  getGlobalSc55PanelState,
  setGlobalKeepPanelState,
  syncGlobalSc55PanelOverrides,
  clearGlobalSc55PanelOverrides,
  type SC55PanelOverrides
} from '../../hooks/useGlobalSc55PanelState';

export type SC55RomSetType = 'mkI' | 'mkII';

interface SC55EngineExports {
  default?: SC55ModuleFactory;
  createSC55Module?: SC55ModuleFactory;
}

interface ScheduledMidiEvent {
  time: number; // seconds from start
  priority: number; // SysEx (0) -> ProgramChange (1) -> CC/PitchBend (2) -> NoteOff (3) -> NoteOn (4)
  raw: Uint8Array;
}

// C++ Romset enum values from backend/rom.h
const ROMSET_ENUM = {
  MK2: 0,
  ST: 1,
  MK1: 2
} as const;

// C++ RomLocation enum values from backend/rom.h
const ROM_LOCATION_ENUM = {
  ROM1: 0,
  ROM2: 1,
  SMROM: 2,
  WAVEROM1: 3,
  WAVEROM2: 4,
  WAVEROM3: 5
} as const;

interface RomFileMapping {
  fileName: CanonicalRomFilename;
  locationIndex: number;
}

export interface SC55LcdBufferInfo {
  ptr: number;
  width: number;
  height: number;
  stridePixels: number;
  heapU8: Uint8Array;
}

/**
 * Hardware front-panel button bit indices from Nuked-SC55 `src/mcu.h`.
 */
export const SC55_BUTTON = {
  POWER: 0,
  INST_L: 3,
  INST_R: 4,
  MUTE: 5,
  ALL: 6,
  MIDI_CH_L: 8,
  MIDI_CH_R: 9,
  CHORUS_L: 10,
  CHORUS_R: 11,
  PAN_L: 12,
  PAN_R: 13,
  PART_R: 14,
  KEY_SHIFT_L: 16,
  KEY_SHIFT_R: 17,
  REVERB_L: 18,
  REVERB_R: 19,
  LEVEL_L: 20,
  LEVEL_R: 21,
  PART_L: 22
} as const;

export type SC55ButtonId = (typeof SC55_BUTTON)[keyof typeof SC55_BUTTON];

interface WorkletOutboundMessage {
  type: 'READY' | 'CLOCK' | 'LCD_FRAME' | 'ENDED' | 'ERROR' | 'PANEL_STATE_SYNC';
  currentTimeSeconds?: number;
  buffer?: ArrayBuffer;
  message?: string;
  overrides?: SC55PanelOverrides;
}

/**
 * Extracts raw SysEx (0xF0..0xF7) and Program Change (0xC0..0xCF) events with exact timestamps
 * directly from Standard MIDI File binary data so mid-song instrument switches and GS SysEx are preserved.
 */
function extractSmfSysExAndProgramEvents(buffer: ArrayBuffer): ScheduledMidiEvent[] {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  const extracted: ScheduledMidiEvent[] = [];

  if (bytes.length < 14) return extracted;
  if (bytes[0] !== 0x4d || bytes[1] !== 0x54 || bytes[2] !== 0x68 || bytes[3] !== 0x64) {
    return extracted;
  }

  const headerLen = view.getUint32(4, false);
  const division = view.getUint16(12, false);
  if ((division & 0x8000) !== 0 || division === 0) {
    return extracted;
  }
  const ticksPerQuarter = division;

  interface RawSmfEvent {
    tick: number;
    order: number;
    kind: 'tempo' | 'sysex' | 'program';
    microsPerQuarter?: number;
    raw?: Uint8Array;
  }

  const rawEvents: RawSmfEvent[] = [];
  let offset = 8 + headerLen;
  let globalOrder = 0;

  const readVarLen = (pos: number, end: number): { value: number; nextPos: number } => {
    let value = 0;
    let cursor = pos;
    while (cursor < end) {
      const b = bytes[cursor++];
      value = (value << 7) | (b & 0x7f);
      if ((b & 0x80) === 0) break;
    }
    return { value, nextPos: cursor };
  };

  while (offset + 8 <= bytes.length) {
    const isMTrk =
      bytes[offset] === 0x4d &&
      bytes[offset + 1] === 0x54 &&
      bytes[offset + 2] === 0x72 &&
      bytes[offset + 3] === 0x6b;

    const chunkLen = view.getUint32(offset + 4, false);
    const chunkStart = offset + 8;
    const chunkEnd = Math.min(bytes.length, chunkStart + chunkLen);
    offset = chunkEnd;

    if (!isMTrk) continue;

    let cursor = chunkStart;
    let tick = 0;
    let runningStatus = 0;

    while (cursor < chunkEnd) {
      const delta = readVarLen(cursor, chunkEnd);
      tick += delta.value;
      cursor = delta.nextPos;
      if (cursor >= chunkEnd) break;

      let status = bytes[cursor];
      if ((status & 0x80) !== 0) {
        cursor++;
        if (status < 0xf0) {
          runningStatus = status;
        }
      } else {
        status = runningStatus;
      }

      if (status === 0xff) {
        if (cursor >= chunkEnd) break;
        const metaType = bytes[cursor++];
        const lenInfo = readVarLen(cursor, chunkEnd);
        cursor = lenInfo.nextPos;
        if (metaType === 0x51 && lenInfo.value === 3 && cursor + 3 <= chunkEnd) {
          const mpq = (bytes[cursor] << 16) | (bytes[cursor + 1] << 8) | bytes[cursor + 2];
          rawEvents.push({ tick, order: globalOrder++, kind: 'tempo', microsPerQuarter: mpq });
        }
        cursor += lenInfo.value;
      } else if (status === 0xf0 || status === 0xf7) {
        const lenInfo = readVarLen(cursor, chunkEnd);
        cursor = lenInfo.nextPos;
        const payloadEnd = Math.min(chunkEnd, cursor + lenInfo.value);
        if (status === 0xf0 && payloadEnd > cursor) {
          const sysex = new Uint8Array(1 + (payloadEnd - cursor));
          sysex[0] = 0xf0;
          sysex.set(bytes.subarray(cursor, payloadEnd), 1);
          rawEvents.push({ tick, order: globalOrder++, kind: 'sysex', raw: sysex });
        }
        cursor = payloadEnd;
      } else {
        const msgType = status & 0xf0;
        if (msgType === 0xc0) {
          if (cursor < chunkEnd) {
            const program = bytes[cursor++];
            rawEvents.push({
              tick,
              order: globalOrder++,
              kind: 'program',
              raw: new Uint8Array([status, program])
            });
          }
        } else if (msgType === 0xd0) {
          cursor += 1;
        } else if (msgType === 0x80 || msgType === 0x90 || msgType === 0xa0 || msgType === 0xb0 || msgType === 0xe0) {
          cursor += 2;
        } else {
          break;
        }
      }
    }
  }

  rawEvents.sort((a, b) => (a.tick !== b.tick ? a.tick - b.tick : a.order - b.order));

  let lastTick = 0;
  let elapsedSeconds = 0;
  let currentMicrosPerQuarter = 500000;

  for (const ev of rawEvents) {
    const deltaTicks = ev.tick - lastTick;
    if (deltaTicks > 0) {
      elapsedSeconds += (deltaTicks / ticksPerQuarter) * (currentMicrosPerQuarter / 1_000_000);
      lastTick = ev.tick;
    }

    if (ev.kind === 'tempo' && ev.microsPerQuarter) {
      currentMicrosPerQuarter = ev.microsPerQuarter;
    } else if (ev.kind === 'sysex' && ev.raw) {
      extracted.push({ time: elapsedSeconds, priority: 0, raw: ev.raw });
    } else if (ev.kind === 'program' && ev.raw) {
      extracted.push({ time: elapsedSeconds, priority: 1, raw: ev.raw });
    }
  }

  return extracted;
}

export class SC55Synth {
  // Main-thread WASM instance used strictly for fast synchronous ROM validation & hashing
  private module: SC55Module | null = null;
  private wasmBinaryCache: ArrayBuffer | null = null;

  // Real-time AudioWorklet + HTML5 <audio> MediaStream pipeline
  private audioCtx: AudioContext | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private limiterNode: DynamicsCompressorNode | null = null;
  private gainNode: GainNode | null = null;
  private mediaStreamDest: MediaStreamAudioDestinationNode | null = null;
  private backgroundAudioEl: HTMLAudioElement | null = null;

  private isInitialized = false;
  private isLoaded = false;
  private isWorkletReady = false;
  private currentRomSet: SC55RomSetType = 'mkI';
  private currentVolume = 0.7;

  // Sequencer state mirrored for UI clock & worklet sync
  private events: ScheduledMidiEvent[] = [];
  private durationSeconds = 0;
  private currentTimeSeconds = 0;
  private onEndedCallback: (() => void) | null = null;
  private loopSingleTrack = false;

  // Latest 741x268 (stride 1024) LCD framebuffer snapshot received from AudioWorklet
  private lcdSnapshotHeap = new Uint8Array(1024 * 268 * 4);
  private hasLcdSnapshot = false;
  private lcdFrameListeners = new Set<() => void>();

  // Pending sequence queued if loadMidiBuffer was called while worklet was initializing
  private pendingSequenceLoad: {
    events: ScheduledMidiEvent[];
    durationSeconds: number;
    loopSingleTrack: boolean;
  } | null = null;

  // Deduplicates concurrent initialize() / loadRoms() calls (prevents React StrictMode double-init race)
  private initPromise: Promise<void> | null = null;
  private activeLoadPromise: Promise<boolean> | null = null;
  private activeLoadRomSet: SC55RomSetType | null = null;

  private visibilityListenerBound = false;

  constructor() {
    this.bindVisibilityListener();
  }

  private bindVisibilityListener(): void {
    if (this.visibilityListenerBound || typeof document === 'undefined') return;
    this.visibilityListenerBound = true;

    document.addEventListener('visibilitychange', () => {
      const visible = document.visibilityState === 'visible';
      this.workletNode?.port.postMessage({ type: 'SET_VISIBLE', visible });
    });
  }

  /**
   * Returns the native hardware DAC sample rate for the active ROM set:
   * 32,000 Hz for original SC-55 (MK1) and 33,075 Hz for SC-55mkII (MK2).
   */
  public getNativeSampleRate(romSet: SC55RomSetType = this.currentRomSet): number {
    return romSet === 'mkII' ? 33075 : 32000;
  }

  public isRomLoaded(): boolean {
    return this.isLoaded;
  }

  public getCurrentRomSet(): SC55RomSetType {
    return this.currentRomSet;
  }

  /**
   * Fetches and caches `/sc55/sc55_engine.wasm` so it can be transferred cleanly into the AudioWorklet.
   */
  private async getWasmBinary(): Promise<ArrayBuffer> {
    if (this.wasmBinaryCache) {
      return this.wasmBinaryCache;
    }
    const response = await fetch('/sc55/sc55_engine.wasm');
    if (!response.ok) {
      throw new Error(`Failed to fetch /sc55/sc55_engine.wasm (${response.status})`);
    }
    this.wasmBinaryCache = await response.arrayBuffer();
    return this.wasmBinaryCache;
  }

  private getRomMappings(romSet: SC55RomSetType): RomFileMapping[] {
    return romSet === 'mkII'
      ? [
        { fileName: 'rom1.bin', locationIndex: ROM_LOCATION_ENUM.ROM1 },
        { fileName: 'rom2.bin', locationIndex: ROM_LOCATION_ENUM.ROM2 },
        { fileName: 'rom_sm.bin', locationIndex: ROM_LOCATION_ENUM.SMROM },
        { fileName: 'waverom1.bin', locationIndex: ROM_LOCATION_ENUM.WAVEROM1 },
        { fileName: 'waverom2.bin', locationIndex: ROM_LOCATION_ENUM.WAVEROM2 }
      ]
      : [
        { fileName: 'sc55_rom1.bin', locationIndex: ROM_LOCATION_ENUM.ROM1 },
        { fileName: 'sc55_rom2.bin', locationIndex: ROM_LOCATION_ENUM.ROM2 },
        { fileName: 'sc55_waverom1.bin', locationIndex: ROM_LOCATION_ENUM.WAVEROM1 },
        { fileName: 'sc55_waverom2.bin', locationIndex: ROM_LOCATION_ENUM.WAVEROM2 },
        { fileName: 'sc55_waverom3.bin', locationIndex: ROM_LOCATION_ENUM.WAVEROM3 }
      ];
  }

  /**
   * Tests candidate byte buffers per ROM slot against C++ SHA-256 revision matching
   * and returns the exact valid 5-file set (filtering out mismatched revisions like SC-155 vs SC-55).
   */
  public async selectValidRomSet(
    romSet: SC55RomSetType,
    candidates: Map<CanonicalRomFilename, ArrayBuffer[]>
  ): Promise<Map<CanonicalRomFilename, ArrayBuffer> | null> {
    if (!this.isInitialized || !this.module) {
      await this.initialize();
      if (!this.module) return null;
    }

    const romFiles = this.getRomMappings(romSet);
    const lists = romFiles.map(rf => candidates.get(rf.fileName) ?? []);
    if (lists.some(list => list.length === 0)) {
      return null;
    }

    const romsetValue = romSet === 'mkII' ? ROMSET_ENUM.MK2 : ROMSET_ENUM.MK1;
    const current = new Array<ArrayBuffer>(romFiles.length);

    const tryCombination = (idx: number): Map<CanonicalRomFilename, ArrayBuffer> | null => {
      if (idx === romFiles.length) {
        for (let i = 0; i < romFiles.length; i++) {
          const bytes = new Uint8Array(current[i]);
          const ptr = this.module!._malloc(bytes.length);
          if (!ptr) return null;
          try {
            this.module!.HEAPU8.set(bytes, ptr);
            if (this.module!._sc55_load_rom_data(romFiles[i].locationIndex, ptr, bytes.length) !== 1) {
              return null;
            }
          } finally {
            this.module!._free(ptr);
          }
        }

        if (this.module!._sc55_finalize_roms(romsetValue) === 1) {
          this.isLoaded = true;
          this.currentRomSet = romSet;
          const verified = new Map<CanonicalRomFilename, ArrayBuffer>();
          for (let i = 0; i < romFiles.length; i++) {
            verified.set(romFiles[i].fileName, current[i]);
          }
          return verified;
        }
        return null;
      }

      for (const buf of lists[idx]) {
        current[idx] = buf;
        const found = tryCombination(idx + 1);
        if (found) return found;
      }
      return null;
    };

    return tryCombination(0);
  }

  public isReadyForSet(romSet: SC55RomSetType): boolean {
    return this.isInitialized && this.isLoaded && this.isWorkletReady && this.currentRomSet === romSet;
  }

  public setOnEnded(callback: (() => void) | null): void {
    this.onEndedCallback = callback;
  }

  public setLoopSingleTrack(enabled: boolean): void {
    this.loopSingleTrack = enabled;
    this.workletNode?.port.postMessage({
      type: 'SET_LOOP',
      loopSingleTrack: enabled
    });
  }

  /**
   * Returns a read-only pointer (0-based in the synced snapshot buffer) and geometry metadata
   * for the emulated 741x268 LCD buffer so `SC55LcdDisplay.tsx` renders identically.
   */
  public getLcdBufferInfo(): SC55LcdBufferInfo | null {
    if (!this.isInitialized || !this.isLoaded || !this.hasLcdSnapshot) {
      return null;
    }

    return {
      ptr: 0,
      width: 741,
      height: 268,
      stridePixels: 1024,
      heapU8: this.lcdSnapshotHeap
    };
  }

  public subscribeLcdFrame = (listener: () => void): (() => void) => {
    this.lcdFrameListeners.add(listener);
    return () => {
      this.lcdFrameListeners.delete(listener);
    };
  };

  public pressButton(buttonId: SC55ButtonId): void {
    if (!this.isInitialized || !this.isLoaded) return;
    this.workletNode?.port.postMessage({ type: 'PRESS_BUTTON', buttonId });
  }

  public releaseButton(buttonId: SC55ButtonId): void {
    if (!this.isInitialized || !this.isLoaded) return;
    this.workletNode?.port.postMessage({ type: 'RELEASE_BUTTON', buttonId });
  }

  public stepIdleIfStopped(stereoFrames = 1536): void {
    if (!this.isInitialized || !this.isLoaded) return;
    this.workletNode?.port.postMessage({ type: 'STEP_IDLE', frames: stereoFrames });
  }

  public syncPanelStateToWorklet(): void {
    if (!this.workletNode || !this.isWorkletReady) return;
    const saved = getGlobalSc55PanelState();
    this.workletNode.port.postMessage({
      type: 'SET_PANEL_STATE',
      keepPanelState: saved.keepPanelState,
      overrides: saved.overrides
    });
  }

  public setKeepPanelState(enabled: boolean): void {
    const updated = setGlobalKeepPanelState(enabled);
    this.workletNode?.port.postMessage({
      type: 'SET_PANEL_STATE',
      keepPanelState: updated.keepPanelState,
      overrides: updated.overrides
    });
  }

  public resetSavedPanelState(): void {
    const updated = clearGlobalSc55PanelOverrides();
    this.workletNode?.port.postMessage({
      type: 'SET_PANEL_STATE',
      keepPanelState: updated.keepPanelState,
      overrides: updated.overrides,
      reset: true
    });
  }

  public getCurrentTimeSeconds(): number {
    return Math.max(0, this.currentTimeSeconds);
  }

  public clearSequence(): void {
    this.events = [];
    this.durationSeconds = 0;
    this.currentTimeSeconds = 0;
    this.pendingSequenceLoad = null;
    this.workletNode?.port.postMessage({ type: 'STOP' });
  }

  public setVolume(volume: number): void {
    this.currentVolume = Math.max(0, Math.min(1, volume));
    if (this.gainNode) {
      this.gainNode.gain.value = this.currentVolume;
    }
  }

  public getOutputNode(): AudioNode | null {
    return this.gainNode;
  }

  /**
   * Initializes the main-thread validation WASM core and caches the raw `.wasm` binary.
   */
  public async initialize(): Promise<void> {
    if (this.isInitialized && this.module) return;
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      try {
        const wasmBinary = await this.getWasmBinary();
        const engineUrl = `${window.location.origin}/sc55/sc55_engine.js`;
        const moduleExports = (await import(/* @vite-ignore */ engineUrl)) as SC55EngineExports;
        const createModule = moduleExports.default ?? moduleExports.createSC55Module;

        if (!createModule) {
          throw new Error('createSC55Module factory export was not found in sc55_engine.js.');
        }

        this.module = await createModule({
          wasmBinary: wasmBinary.slice(0),
          locateFile: (path: string) => {
            if (path.endsWith('.wasm')) {
              return '/sc55/sc55_engine.wasm';
            }
            return path;
          },
          printErr: (text: string) => {
            if (!text.startsWith('[Debug]')) {
              console.warn('[SC-55]', text);
            }
          }
        });

        const success = this.module._sc55_init_emulator() === 1;
        if (!success) {
          throw new Error('Failed to initialize Nuked-SC55 emulator core.');
        }

        this.isInitialized = true;
      } catch (error) {
        console.error('Error initializing SC55Synth:', error);
        throw error;
      } finally {
        this.initPromise = null;
      }
    })();

    return this.initPromise;
  }

  async identifyRomBuffer(buffer: ArrayBuffer): Promise<number> {
    if (!this.isInitialized || !this.module) {
      await this.initialize();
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
      return this.module._sc55_identify_rom_buffer(ptr, bytes.length);
    } finally {
      this.module._free(ptr);
    }
  }

  /**
   * Validates the ROM set from IndexedDB and initializes/reloads the AudioWorklet emulator core.
   * Deduplicates concurrent calls for the same ROM set (e.g., React StrictMode double-effects).
   */
  public async loadRoms(romSet: SC55RomSetType = 'mkI'): Promise<boolean> {
    if (!this.isInitialized || !this.module) {
      throw new Error('SC55Synth must be initialized before loading ROMs.');
    }

    if (this.activeLoadPromise && this.activeLoadRomSet === romSet) {
      return this.activeLoadPromise;
    }

    const runLoad = async (): Promise<boolean> => {
      const targetRate = this.getNativeSampleRate(romSet);
      if (this.audioCtx && this.audioCtx.sampleRate !== targetRate) {
        this.teardownAudioPipeline();
      }

      const cachedBuffers = await sc55RomStorage.getRomSetBuffers(romSet);
      if (!cachedBuffers) {
        this.isLoaded = false;
        this.currentRomSet = romSet;
        return false;
      }

      const romFiles = this.getRomMappings(romSet);
      for (const { fileName } of romFiles) {
        if (!cachedBuffers[fileName]) {
          this.isLoaded = false;
          this.currentRomSet = romSet;
          return false;
        }
      }

      this.isLoaded = true;
      this.currentRomSet = romSet;
      this.hasLcdSnapshot = false;

      await this.ensureWorkletPipeline(romSet, cachedBuffers);
      return true;
    };

    this.activeLoadRomSet = romSet;
    const promise = runLoad().finally(() => {
      if (this.activeLoadPromise === promise) {
        this.activeLoadPromise = null;
        this.activeLoadRomSet = null;
      }
    });

    this.activeLoadPromise = promise;
    return promise;
  }

  /**
   * Creates the AudioContext, AudioWorkletNode, DynamicsCompressor, GainNode, and
   * HTML5 <audio> MediaStream bridge so mobile OS keeps the process alive with screen locked.
   */
  private async ensureWorkletPipeline(
    romSet: SC55RomSetType,
    cachedBuffers: Record<string, ArrayBuffer>
  ): Promise<void> {
    const emuSampleRate = this.getNativeSampleRate(romSet);

    if (!this.audioCtx || !this.workletNode) {
      this.teardownAudioPipeline();

      const AudioContextClass =
        window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;

      // Use native device sample rate so OS never resamples or stretches pitch
      const ctx = new AudioContextClass({
        sampleRate: emuSampleRate,
        latencyHint: 'playback'
      });

      await ctx.audioWorklet.addModule('/sc55/sc55-worklet-processor.js');

      const node = new AudioWorkletNode(ctx, 'sc55-worklet-processor', {
        numberOfInputs: 0,
        numberOfOutputs: 1,
        outputChannelCount: [2]
      });

      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = -1.0;
      limiter.knee.value = 6.0;
      limiter.ratio.value = 12.0;
      limiter.attack.value = 0.002;
      limiter.release.value = 0.05;

      const gain = ctx.createGain();
      gain.gain.value = this.currentVolume;

      // Direct real-time connection to hardware audio output (zero MediaStream jitter/speedup)
      node.connect(limiter);
      limiter.connect(gain);
      gain.connect(ctx.destination);

      // Silent MediaStream keep-alive <audio> element so Android OS grants Foreground Media Service
      if (typeof ctx.createMediaStreamDestination === 'function') {
        try {
          const silentOsc = ctx.createOscillator();
          const silentGain = ctx.createGain();
          silentGain.gain.value = 0.00001;
          const streamDest = ctx.createMediaStreamDestination();
          silentOsc.connect(silentGain);
          silentGain.connect(streamDest);
          silentOsc.start();

          const audioEl = document.createElement('audio');
          audioEl.setAttribute('playsinline', '');
          audioEl.preload = 'none';
          audioEl.srcObject = streamDest.stream;

          this.mediaStreamDest = streamDest;
          this.backgroundAudioEl = audioEl;
        } catch {
          // Optional mobile keep-alive
        }
      }

      this.audioCtx = ctx;
      this.workletNode = node;
      this.limiterNode = limiter;
      this.gainNode = gain;
    }

    const node = this.workletNode;
    if (!node) return;

    this.isWorkletReady = false;

    const wasmBinary = (await this.getWasmBinary()).slice(0);
    const romFiles = this.getRomMappings(romSet);
    const romBuffers = romFiles.map(rf => ({
      locationIndex: rf.locationIndex,
      buffer: cachedBuffers[rf.fileName].slice(0)
    }));

    const transferList: Transferable[] = [wasmBinary, ...romBuffers.map(r => r.buffer)];

    await new Promise<void>((resolve, reject) => {
      node.port.onmessage = (event: MessageEvent<WorkletOutboundMessage>) => {
        const msg = event.data;
        if (!msg) return;

        if (msg.type === 'READY') {
          this.isWorkletReady = true;
          this.syncPanelStateToWorklet();
          node.port.postMessage({
            type: 'SET_VISIBLE',
            visible: typeof document === 'undefined' ? true : document.visibilityState === 'visible'
          });
          resolve();
        } else if (msg.type === 'PANEL_STATE_SYNC' && msg.overrides) {
          syncGlobalSc55PanelOverrides(msg.overrides);
        } else if (msg.type === 'CLOCK' && typeof msg.currentTimeSeconds === 'number') {
          this.currentTimeSeconds = msg.currentTimeSeconds;
        } else if (msg.type === 'LCD_FRAME' && msg.buffer) {
          this.lcdSnapshotHeap = new Uint8Array(msg.buffer);
          this.hasLcdSnapshot = true;
          this.lcdFrameListeners.forEach(listener => listener());
        } else if (msg.type === 'ENDED') {
          if (this.onEndedCallback) {
            this.onEndedCallback();
          }
        } else if (msg.type === 'ERROR') {
          console.error('[SC-55 Worklet Error]', msg.message);
          if (!this.isWorkletReady) {
            reject(new Error(msg.message || 'AudioWorklet initialization failed.'));
          }
        }
      };

      node.port.postMessage(
        {
          type: 'INIT',
          wasmBinary,
          romSet,
          romBuffers
        },
        transferList
      );
    });

    if (this.pendingSequenceLoad && this.workletNode) {
      const pending = this.pendingSequenceLoad;
      this.pendingSequenceLoad = null;
      this.workletNode.port.postMessage({
        type: 'LOAD_SEQUENCE',
        events: pending.events,
        durationSeconds: pending.durationSeconds,
        loopSingleTrack: pending.loopSingleTrack
      });
    }
  }

  /**
   * Parses a Standard MIDI File buffer into a sample-accurate event timeline
   * and uploads it directly to the AudioWorklet sequencer.
   */
  public loadMidiBuffer(
    arrayBuffer: ArrayBuffer,
    fallbackTitle = 'UNTITLED.MID',
    options: ConvertContainerOptions = {}
  ): { duration: number; title: string; containerInfo: ConvertedMidiResult } {
    if (!this.isInitialized || !this.isLoaded) {
      throw new Error('SC55Synth must be initialized and ROMs loaded before loading MIDI.');
    }

    const converted = convertContainerToSmf(arrayBuffer, options);
    const smfBuffer = converted.smfBuffer;

    const midi = new Midi(smfBuffer);
    const scheduled: ScheduledMidiEvent[] = [];

    let smfMetaEvents: ScheduledMidiEvent[] = [];
    try {
      smfMetaEvents = extractSmfSysExAndProgramEvents(smfBuffer);
      scheduled.push(...smfMetaEvents);
    } catch (err) {
      console.warn('[SC-55] SMF SysEx/Program parser fallback:', err);
    }

    const hasSmfPrograms = smfMetaEvents.some(ev => ev.priority === 1);

    midi.tracks.forEach(track => {
      const channel = track.channel & 0x0f;

      if (!hasSmfPrograms && track.instrument && track.instrument.number !== undefined) {
        scheduled.push({
          time: 0,
          priority: 1,
          raw: new Uint8Array([0xc0 | channel, track.instrument.number & 0x7f])
        });
      }

      if (track.controlChanges) {
        Object.values(track.controlChanges).forEach(ccList => {
          ccList.forEach(c => {
            scheduled.push({
              time: c.time,
              priority: 2,
              raw: new Uint8Array([
                0xb0 | channel,
                c.number & 0x7f,
                Math.max(0, Math.min(127, Math.round(c.value * 127)))
              ])
            });
          });
        });
      }

      if (track.pitchBends) {
        track.pitchBends.forEach(pb => {
          const bend14 = Math.max(0, Math.min(16383, Math.round((pb.value + 1) * 8191.5)));
          scheduled.push({
            time: pb.time,
            priority: 2,
            raw: new Uint8Array([0xe0 | channel, bend14 & 0x7f, (bend14 >> 7) & 0x7f])
          });
        });
      }

      track.notes.forEach(note => {
        const velocity = Math.max(1, Math.min(127, Math.round(note.velocity * 127)));
        scheduled.push({
          time: note.time,
          priority: 4,
          raw: new Uint8Array([0x90 | channel, note.midi & 0x7f, velocity])
        });
        scheduled.push({
          time: note.time + note.duration,
          priority: 3,
          raw: new Uint8Array([0x80 | channel, note.midi & 0x7f, 0])
        });
      });
    });

    scheduled.sort((a, b) => (a.time !== b.time ? a.time - b.time : a.priority - b.priority));

    this.events = scheduled;
    this.durationSeconds = midi.duration;
    this.currentTimeSeconds = 0;

    if (this.workletNode && this.isWorkletReady) {
      this.workletNode.port.postMessage({
        type: 'LOAD_SEQUENCE',
        events: scheduled,
        durationSeconds: midi.duration,
        loopSingleTrack: this.loopSingleTrack
      });
    } else {
      this.pendingSequenceLoad = {
        events: scheduled,
        durationSeconds: midi.duration,
        loopSingleTrack: this.loopSingleTrack
      };
    }

    return {
      duration: midi.duration * 1000,
      title: midi.name || converted.sequenceTitle || converted.title || fallbackTitle,
      containerInfo: converted
    };
  }

  public seek(targetSeconds: number, forceReset = false): void {
    if (!this.isInitialized || !this.isLoaded || this.events.length === 0) return;

    const clampedTarget = Math.max(0, Math.min(this.durationSeconds, targetSeconds));
    this.currentTimeSeconds = clampedTarget;
    this.workletNode?.port.postMessage({
      type: 'SEEK',
      targetSeconds: clampedTarget,
      forceReset
    });
  }

  /**
   * Starts real-time AudioWorklet playback and activates the HTML5 <audio> MediaStream element.
   */
  public startAudio(): void {
    if (!this.isInitialized || !this.isLoaded || !this.audioCtx || !this.workletNode) {
      throw new Error('SC55Synth must be initialized and ROMs loaded before starting audio.');
    }

    if (this.audioCtx.state === 'suspended') {
      void this.audioCtx.resume();
    }

    if (this.backgroundAudioEl && this.backgroundAudioEl.paused) {
      void this.backgroundAudioEl.play().catch(err => {
        console.warn('[SC-55] Background <audio> play fallback:', err);
        if (this.gainNode && this.audioCtx) {
          try {
            this.gainNode.disconnect();
            this.gainNode.connect(this.audioCtx.destination);
          } catch {
            // Ignore reconnect errors
          }
        }
      });
    }

    this.workletNode.port.postMessage({ type: 'PLAY' });
  }

  /**
   * Pauses AudioWorklet rendering while keeping the loaded ROMs & AudioContext alive for instant resume.
   */
  public stopAudio(): void {
    this.workletNode?.port.postMessage({ type: 'PAUSE' });
    if (this.backgroundAudioEl && !this.backgroundAudioEl.paused) {
      this.backgroundAudioEl.pause();
    }
  }

  private teardownAudioPipeline(): void {
    if (this.backgroundAudioEl) {
      try {
        this.backgroundAudioEl.pause();
        this.backgroundAudioEl.srcObject = null;
      } catch {
        // Ignore
      }
      this.backgroundAudioEl = null;
    }
    if (this.mediaStreamDest) {
      try {
        this.mediaStreamDest.disconnect();
      } catch {
        // Ignore
      }
      this.mediaStreamDest = null;
    }
    if (this.workletNode) {
      try {
        this.workletNode.disconnect();
      } catch {
        // Ignore
      }
      this.workletNode = null;
    }
    if (this.limiterNode) {
      try {
        this.limiterNode.disconnect();
      } catch {
        // Ignore
      }
      this.limiterNode = null;
    }
    if (this.gainNode) {
      try {
        this.gainNode.disconnect();
      } catch {
        // Ignore
      }
      this.gainNode = null;
    }
    if (this.audioCtx) {
      void this.audioCtx.close();
      this.audioCtx = null;
    }
    this.isWorkletReady = false;
  }

  public sendMidiMessage(data: Uint8Array): void {
    if (!this.isInitialized || !this.isLoaded || data.length === 0) return;
    this.workletNode?.port.postMessage({
      type: 'MIDI_BYTES',
      raw: data
    });
  }

  public sendMidiByte(byte: number): void {
    if (!this.isInitialized || !this.isLoaded) return;
    this.workletNode?.port.postMessage({
      type: 'MIDI_BYTES',
      raw: new Uint8Array([byte & 0xff])
    });
  }

  public systemReset(resetType = 1): void {
    if (!this.isInitialized || !this.isLoaded) return;
    this.workletNode?.port.postMessage({
      type: 'SYSTEM_RESET',
      resetType
    });
  }

  /**
   * Stops active sequence playback on component unmount while keeping the AudioWorklet
   * and loaded ROMs alive so React StrictMode remounts do not destroy an initializing worklet.
   */
  public destroy(): void {
    this.stopAudio();
    this.clearSequence();
  }
}

export const sc55Synth = new SC55Synth();
(window as unknown as { sc55Synth: SC55Synth }).sc55Synth = sc55Synth;