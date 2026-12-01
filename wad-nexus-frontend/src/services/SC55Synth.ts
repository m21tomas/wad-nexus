// src/services/SC55Synth.ts
import { Midi } from '@tonejs/midi';
import type { SC55Module, SC55ModuleFactory } from '../types/sc55';
import { sc55RomStorage } from './SC55RomStorage';
import type { CanonicalRomFilename } from './SC55RomStorage';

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

const MIDI_SCRATCH_BUFFER_SIZE = 512;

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
  private module: SC55Module | null = null;
  private audioCtx: AudioContext | null = null;
  private scriptNode: ScriptProcessorNode | null = null;
  private limiterNode: DynamicsCompressorNode | null = null;
  private gainNode: GainNode | null = null;
  private wasmAudioPtr = 0;
  private wasmMidiPtr = 0;
  private isInitialized = false;
  private isLoaded = false;
  private currentRomSet: SC55RomSetType = 'mkI';
  private currentVolume = 0.7;

  // Sample-accurate MIDI sequencer state
  private events: ScheduledMidiEvent[] = [];
  private eventIndex = 0;
  private renderedFrames = 0;
  private durationSeconds = 0;
  private onEndedCallback: (() => void) | null = null;
  private hasNotifiedEnded = false;
  private loopSingleTrack = false;

  // Optional raw WAV debug capture state
  private captureChunks: Float32Array[] = [];
  private captureFramesRemaining = 0;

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

  /**
   * Returns the currently loaded ROM set identifier.
   */
  public getCurrentRomSet(): SC55RomSetType {
    return this.currentRomSet;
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

    const romFiles: RomFileMapping[] = romSet === 'mkII'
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

  /**
   * Returns true if WASM is initialized and the requested ROM set is already loaded in memory.
   */
  public isReadyForSet(romSet: SC55RomSetType): boolean {
    return this.isInitialized && this.isLoaded && this.currentRomSet === romSet;
  }

  /**
   * Registers a callback invoked when the loaded MIDI sequence finishes playing.
   */
  public setOnEnded(callback: (() => void) | null): void {
    this.onEndedCallback = callback;
  }

  /**
   * Enables or disables sample-accurate seamless single-track looping without audio gaps.
   */
  public setLoopSingleTrack(enabled: boolean): void {
    this.loopSingleTrack = enabled;
  }

  /**
   * Returns a read-only pointer and geometry metadata for the emulated 741x268 LCD buffer.
   */
  public getLcdBufferInfo(): SC55LcdBufferInfo | null {
    if (!this.isInitialized || !this.isLoaded || !this.module) {
      return null;
    }

    const mod = this.module as SC55Module & {
      _sc55_get_lcd_pixel_buffer?: () => number;
    };

    if (typeof mod._sc55_get_lcd_pixel_buffer !== 'function') {
      return null;
    }

    const ptr = mod._sc55_get_lcd_pixel_buffer();
    if (!ptr) {
      return null;
    }

    return {
      ptr,
      width: 741,
      height: 268,
      stridePixels: 1024,
      heapU8: mod.HEAPU8
    };
  }

  /**
   * Presses a hardware front-panel button bit in `mcu.button_pressed`.
   */
  public pressButton(buttonId: SC55ButtonId): void {
    if (!this.isInitialized || !this.isLoaded || !this.module) return;
    this.module._sc55_press_button(buttonId);
    this.stepIdleIfStopped(1536);
  }

  /**
   * Releases a hardware front-panel button bit in `mcu.button_pressed`.
   */
  public releaseButton(buttonId: SC55ButtonId): void {
    if (!this.isInitialized || !this.isLoaded || !this.module) return;
    this.module._sc55_release_button(buttonId);
    this.stepIdleIfStopped(1024);
  }

  /**
   * Advances emulated MCU cycles briefly when audio playback is stopped/paused
   * so front-panel button presses are scanned and reflected on the LCD immediately.
   */
  public stepIdleIfStopped(stereoFrames = 1024): void {
    if (!this.isInitialized || !this.isLoaded || !this.module || this.audioCtx) return;

    const byteSize = stereoFrames * 2 * Float32Array.BYTES_PER_ELEMENT;
    const scratchPtr = this.module._malloc(byteSize);
    if (!scratchPtr) return;

    try {
      this.module._sc55_render_samples(scratchPtr, stereoFrames);
    } finally {
      this.module._free(scratchPtr);
    }
  }

  /**
   * Returns current playback position in seconds derived directly from the hardware sample clock.
   */
  public getCurrentTimeSeconds(): number {
    const sampleRate = this.getNativeSampleRate();
    return Math.max(0, this.renderedFrames / sampleRate);
  }

  /**
   * Clears the currently loaded MIDI sequence and resets playback counters.
   */
  public clearSequence(): void {
    this.events = [];
    this.eventIndex = 0;
    this.renderedFrames = 0;
    this.durationSeconds = 0;
    this.hasNotifiedEnded = false;
  }

  /**
   * Sets the output volume (0.0 to 1.0).
   */
  public setVolume(volume: number): void {
    this.currentVolume = Math.max(0, Math.min(1, volume));
    if (this.gainNode) {
      this.gainNode.gain.value = this.currentVolume;
    }
  }

  /**
   * Initializes the WebAssembly module and emulator core.
   */
  public async initialize(): Promise<void> {
    if (this.isInitialized && this.module) return;

    try {
      const engineUrl = `${window.location.origin}/sc55/sc55_engine.js`;
      const moduleExports = (await import(/* @vite-ignore */ engineUrl)) as SC55EngineExports;
      const createModule = moduleExports.default ?? moduleExports.createSC55Module;

      if (!createModule) {
        throw new Error('createSC55Module factory export was not found in sc55_engine.js.');
      }

      this.module = await createModule({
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

      if (!this.wasmMidiPtr) {
        this.wasmMidiPtr = this.module._malloc(MIDI_SCRATCH_BUFFER_SIZE);
      }

      this.isInitialized = true;
    } catch (error) {
      console.error('Error initializing SC55Synth:', error);
      throw error;
    }
  }

  /**
   * Identifies the type of ROM buffer provided.
   */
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
   * Loads the required ROM files for either v1.21 (MK1) or mkII (MK2) into the emulator
   * strictly from browser IndexedDB storage.
   */
  public async loadRoms(romSet: SC55RomSetType = 'mkI'): Promise<boolean> {
    if (!this.isInitialized || !this.module) {
      throw new Error('SC55Synth must be initialized before loading ROMs.');
    }

    const targetRate = this.getNativeSampleRate(romSet);
    if (this.audioCtx && this.audioCtx.sampleRate !== targetRate) {
      this.stopAudio();
    }

    const cachedBuffers = await sc55RomStorage.getRomSetBuffers(romSet);
    if (!cachedBuffers) {
      this.isLoaded = false;
      this.currentRomSet = romSet;
      return false;
    }

    if (this.isLoaded) {
      this.module._sc55_destroy();
      if (this.module._sc55_init_emulator() !== 1) {
        this.isLoaded = false;
        throw new Error('Failed to re-initialize Nuked-SC55 core for ROM switch.');
      }
    }

    this.isLoaded = false;
    this.currentRomSet = romSet;

    const romFiles: RomFileMapping[] = romSet === 'mkII'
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

    const romsetValue = romSet === 'mkII' ? ROMSET_ENUM.MK2 : ROMSET_ENUM.MK1;

    for (const { fileName, locationIndex } of romFiles) {
      const arrayBuffer = cachedBuffers[fileName];
      if (!arrayBuffer) {
        return false;
      }

      const uint8Array = new Uint8Array(arrayBuffer);
      const dataPtr = this.module._malloc(uint8Array.length);
      if (!dataPtr) {
        throw new Error(`Failed to allocate memory in WASM for ROM: ${fileName}`);
      }

      try {
        this.module.HEAPU8.set(uint8Array, dataPtr);

        const loaded = this.module._sc55_load_rom_data(locationIndex, dataPtr, uint8Array.length) === 1;
        if (!loaded) {
          throw new Error(`Emulator rejected ROM file (invalid size/hash): ${fileName}`);
        }
      } finally {
        this.module._free(dataPtr);
      }
    }

    const finalized = this.module._sc55_finalize_roms(romsetValue) === 1;
    if (!finalized) {
      throw new Error('Failed to finalize ROMs in Nuked-SC55 emulator (ROM hash mismatch).');
    }

    this.isLoaded = true;
    return true;
  }

  /**
   * Parses a Standard MIDI File buffer into a sample-accurate event timeline
   * and executes a GS Reset on the synthesizer before playback starts.
   */
  public loadMidiBuffer(
    arrayBuffer: ArrayBuffer,
    fallbackTitle = 'UNTITLED.MID'
  ): { duration: number; title: string } {
    if (!this.isInitialized || !this.module || !this.isLoaded) {
      throw new Error('SC55Synth must be initialized and ROMs loaded before loading MIDI.');
    }

    const midi = new Midi(arrayBuffer);
    const scheduled: ScheduledMidiEvent[] = [];

    let smfMetaEvents: ScheduledMidiEvent[] = [];
    try {
      smfMetaEvents = extractSmfSysExAndProgramEvents(arrayBuffer);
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
    this.eventIndex = 0;
    this.renderedFrames = 0;
    this.durationSeconds = midi.duration;
    this.hasNotifiedEnded = false;

    this.systemReset(1);

    return {
      duration: midi.duration * 1000,
      title: midi.name || fallbackTitle
    };
  }

  /**
   * Seeks to a specific position in seconds, restoring active SysEx, Program Changes, and CCs.
   */
  public seek(targetSeconds: number): void {
    if (!this.isInitialized || !this.module || !this.isLoaded || this.events.length === 0) return;

    const clampedTarget = Math.max(0, Math.min(this.durationSeconds, targetSeconds));
    this.systemReset(1);

    const lastProgramChanges = new Map<number, Uint8Array>();
    const lastCC = new Map<string, Uint8Array>();
    const lastPitchBend = new Map<number, Uint8Array>();

    let newIdx = 0;
    while (newIdx < this.events.length && this.events[newIdx].time <= clampedTarget) {
      const ev = this.events[newIdx];
      const status = ev.raw[0];

      if (status === 0xf0) {
        this.sendMidiMessage(ev.raw);
      } else {
        const msgType = status & 0xf0;
        const channel = status & 0x0f;
        if (msgType === 0xc0) {
          lastProgramChanges.set(channel, ev.raw);
        } else if (msgType === 0xb0) {
          lastCC.set(`${channel}_${ev.raw[1]}`, ev.raw);
        } else if (msgType === 0xe0) {
          lastPitchBend.set(channel, ev.raw);
        }
      }
      newIdx++;
    }

    lastProgramChanges.forEach(raw => this.sendMidiMessage(raw));
    lastCC.forEach(raw => this.sendMidiMessage(raw));
    lastPitchBend.forEach(raw => this.sendMidiMessage(raw));

    this.eventIndex = newIdx;
    this.renderedFrames = Math.round(clampedTarget * this.getNativeSampleRate());
    this.hasNotifiedEnded = false;
  }

  /**
   * Starts Web Audio playback and initializes the sample-accurate audio rendering loop.
   */
  public startAudio(): void {
    if (!this.isInitialized || !this.isLoaded || !this.module) {
      throw new Error('SC55Synth must be initialized and ROMs loaded before starting audio.');
    }

    const emuSampleRate = this.getNativeSampleRate();

    if (this.audioCtx) {
      if (this.audioCtx.sampleRate === emuSampleRate) {
        if (this.audioCtx.state === 'suspended') {
          void this.audioCtx.resume();
        }
        return;
      }
      this.stopAudio();
    }

    const AudioContextClass =
      window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;

    this.audioCtx = new AudioContextClass({
      sampleRate: emuSampleRate,
      latencyHint: 'playback'
    });

    if (this.audioCtx.state === 'suspended') {
      void this.audioCtx.resume();
    }

    // 8192 samples (~256 ms @ 32 kHz) provides ample headroom on mobile devices when screen locks
    const bufferSize = 8192;
    this.scriptNode = this.audioCtx.createScriptProcessor(bufferSize, 0, 2);

    this.limiterNode = this.audioCtx.createDynamicsCompressor();
    this.limiterNode.threshold.value = -1.0;
    this.limiterNode.knee.value = 6.0;
    this.limiterNode.ratio.value = 12.0;
    this.limiterNode.attack.value = 0.002;
    this.limiterNode.release.value = 0.05;

    this.gainNode = this.audioCtx.createGain();
    this.gainNode.gain.value = this.currentVolume;

    const maxNativeFrames = Math.ceil(bufferSize * (33075 / Math.min(32000, this.audioCtx.sampleRate))) + 256;
    const maxFloats = maxNativeFrames * 2;

    if (!this.wasmAudioPtr) {
      this.wasmAudioPtr = this.module._malloc(maxFloats * Float32Array.BYTES_PER_ELEMENT);
      if (!this.wasmAudioPtr) {
        throw new Error('Failed to allocate WASM audio buffer memory.');
      }
    }

    const wasmPtr = this.wasmAudioPtr;

    this.scriptNode.onaudioprocess = (e: AudioProcessingEvent) => {
      if (!this.module || !this.audioCtx) return;

      const outputL = e.outputBuffer.getChannelData(0);
      const outputR = e.outputBuffer.getChannelData(1);
      const frameCount = outputL.length;

      const nativeFramesNeeded = Math.round(frameCount * (emuSampleRate / this.audioCtx.sampleRate));
      let framesProcessed = 0;

      while (framesProcessed < nativeFramesNeeded) {
        const currentTimeSec = (this.renderedFrames + framesProcessed) / emuSampleRate;

        while (
          this.eventIndex < this.events.length &&
          this.events[this.eventIndex].time <= currentTimeSec
        ) {
          this.sendMidiMessage(this.events[this.eventIndex].raw);
          this.eventIndex++;
        }

        // Seamless zero-gap continuous loop when single-track repeat is active
        if (
          this.loopSingleTrack &&
          this.events.length > 0 &&
          this.eventIndex >= this.events.length &&
          this.durationSeconds > 0 &&
          currentTimeSec >= this.durationSeconds
        ) {
          for (let ch = 0; ch < 16; ch++) {
            this.sendMidiMessage(new Uint8Array([0xb0 | ch, 123, 0]));
          }
          this.renderedFrames = -framesProcessed;
          this.eventIndex = 0;
          this.hasNotifiedEnded = false;
          continue;
        }

        let framesToRender = nativeFramesNeeded - framesProcessed;
        if (this.eventIndex < this.events.length) {
          const nextEventFrame = Math.ceil(this.events[this.eventIndex].time * emuSampleRate);
          const framesUntilNext = Math.max(1, nextEventFrame - (this.renderedFrames + framesProcessed));
          if (framesUntilNext < framesToRender) {
            framesToRender = framesUntilNext;
          }
        } else if (this.loopSingleTrack && this.durationSeconds > 0) {
          const endFrame = Math.ceil(this.durationSeconds * emuSampleRate);
          const framesUntilEnd = Math.max(1, endFrame - (this.renderedFrames + framesProcessed));
          if (framesUntilEnd < framesToRender) {
            framesToRender = framesUntilEnd;
          }
        }

        const byteOffset = framesProcessed * 2 * Float32Array.BYTES_PER_ELEMENT;
        const rendered = this.module._sc55_render_samples(wasmPtr + byteOffset, framesToRender);
        if (rendered <= 0) {
          break;
        }
        framesProcessed += rendered;
      }

      this.renderedFrames += framesProcessed;

      if (framesProcessed <= 0) {
        outputL.fill(0);
        outputR.fill(0);
        return;
      }

      const heapF32 = this.module.HEAPF32;
      const baseIndex = wasmPtr / Float32Array.BYTES_PER_ELEMENT;

      if (this.captureFramesRemaining > 0) {
        const framesToCopy = Math.min(framesProcessed, this.captureFramesRemaining);
        const slice = new Float32Array(framesToCopy * 2);
        slice.set(heapF32.subarray(baseIndex, baseIndex + framesToCopy * 2));
        this.captureChunks.push(slice);
        this.captureFramesRemaining -= framesToCopy;

        if (this.captureFramesRemaining === 0) {
          this.exportCapturedWav(emuSampleRate);
        }
      }

      if (framesProcessed === frameCount) {
        for (let i = 0; i < frameCount; i++) {
          outputL[i] = heapF32[baseIndex + i * 2];
          outputR[i] = heapF32[baseIndex + i * 2 + 1];
        }
      } else {
        const step = (framesProcessed - 1) / Math.max(1, frameCount - 1);
        for (let i = 0; i < frameCount; i++) {
          const srcPos = i * step;
          const idx0 = Math.floor(srcPos);
          const idx1 = Math.min(idx0 + 1, framesProcessed - 1);
          const frac = srcPos - idx0;

          const l0 = heapF32[baseIndex + idx0 * 2];
          const l1 = heapF32[baseIndex + idx1 * 2];
          const r0 = heapF32[baseIndex + idx0 * 2 + 1];
          const r1 = heapF32[baseIndex + idx1 * 2 + 1];

          outputL[i] = l0 + (l1 - l0) * frac;
          outputR[i] = r0 + (r1 - r0) * frac;
        }
      }

      // Allow 1.5s of reverb/cymbal decay tail after the final MIDI event before signaling completion
      if (
        !this.loopSingleTrack &&
        this.events.length > 0 &&
        this.eventIndex >= this.events.length &&
        !this.hasNotifiedEnded &&
        this.renderedFrames / emuSampleRate >= this.durationSeconds + 1.5
      ) {
        this.hasNotifiedEnded = true;
        if (this.onEndedCallback) {
          this.onEndedCallback();
        }
      }
    };

    this.scriptNode.connect(this.limiterNode);
    this.limiterNode.connect(this.gainNode);
    this.gainNode.connect(this.audioCtx.destination);
  }

  /**
   * Stops audio playback and closes the Web Audio context.
   */
  public stopAudio(): void {
    if (this.scriptNode) {
      this.scriptNode.disconnect();
      this.scriptNode = null;
    }
    if (this.limiterNode) {
      this.limiterNode.disconnect();
      this.limiterNode = null;
    }
    if (this.gainNode) {
      this.gainNode.disconnect();
      this.gainNode = null;
    }
    if (this.audioCtx) {
      void this.audioCtx.close();
      this.audioCtx = null;
    }
  }

  /**
   * Sends raw MIDI message bytes to the emulator using a pre-allocated scratch buffer
   * to avoid heap allocations inside the real-time audio loop.
   */
  public sendMidiMessage(data: Uint8Array): void {
    if (!this.isInitialized || !this.module || !this.isLoaded || data.length === 0) return;

    if (this.wasmMidiPtr && data.length <= MIDI_SCRATCH_BUFFER_SIZE) {
      this.module.HEAPU8.set(data, this.wasmMidiPtr);
      this.module._sc55_send_midi_bytes(this.wasmMidiPtr, data.length);
      return;
    }

    const ptr = this.module._malloc(data.length);
    if (!ptr) return;

    try {
      this.module.HEAPU8.set(data, ptr);
      this.module._sc55_send_midi_bytes(ptr, data.length);
    } finally {
      this.module._free(ptr);
    }
  }

  /**
   * Sends a single MIDI byte.
   */
  public sendMidiByte(byte: number): void {
    if (!this.isInitialized || !this.module || !this.isLoaded) return;
    this.module._sc55_send_midi_byte(byte);
  }

  /**
   * Triggers a system reset on the emulator core (1 = GS Reset, 2 = GM Reset).
   */
  public systemReset(resetType = 1): void {
    if (!this.isInitialized || !this.module || !this.isLoaded) return;
    this.module._sc55_system_reset(resetType);
  }

  public startWavCapture(seconds = 5): void {
    if (!this.isLoaded) {
      console.warn('[SC-55] First play the MIDI file.');
      return;
    }
    const sampleRate = this.getNativeSampleRate();
    this.captureChunks = [];
    this.captureFramesRemaining = Math.round(sampleRate * seconds);
    console.log(`[SC-55] Recording ${seconds} sec. of RAW WASM audio at ${sampleRate} Hz...`);
  }

  private exportCapturedWav(sampleRate: number): void {
    let totalFloats = 0;
    for (const chunk of this.captureChunks) totalFloats += chunk.length;

    const dataSize = totalFloats * 2;
    const buffer = new ArrayBuffer(44 + dataSize);
    const view = new DataView(buffer);
    const writeStr = (off: number, s: string) => {
      for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
    };

    writeStr(0, 'RIFF');
    view.setUint32(4, 36 + dataSize, true);
    writeStr(8, 'WAVE');
    writeStr(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 2, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 4, true);
    view.setUint16(32, 4, true);
    view.setUint16(34, 16, true);
    writeStr(36, 'data');
    view.setUint32(40, dataSize, true);

    let offset = 44;
    for (const chunk of this.captureChunks) {
      for (let i = 0; i < chunk.length; i++) {
        const clamped = Math.max(-1, Math.min(1, chunk[i]));
        view.setInt16(offset, Math.round(clamped * 32767), true);
        offset += 2;
      }
    }
    this.captureChunks = [];

    const url = URL.createObjectURL(new Blob([buffer], { type: 'audio/wav' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `sc55_raw_${this.currentRomSet}_${sampleRate}Hz.wav`;
    a.click();
    URL.revokeObjectURL(url);
    console.log('[SC-55] File downloaded!');
  }

  /**
   * Cleans up resources, memory, and destroys the emulator instance.
   */
  public destroy(): void {
    this.stopAudio();
    this.clearSequence();
    if (this.module) {
      if (this.wasmAudioPtr) {
        try {
          this.module._free(this.wasmAudioPtr);
        } catch {
          // Ignore memory free errors during teardown
        }
        this.wasmAudioPtr = 0;
      }
      if (this.wasmMidiPtr) {
        try {
          this.module._free(this.wasmMidiPtr);
        } catch {
          // Ignore memory free errors during teardown
        }
        this.wasmMidiPtr = 0;
      }
      try {
        this.module._sc55_destroy();
      } catch (e) {
        console.error('Error during SC55 destroy:', e);
      }
      this.module = null;
    }
    this.isInitialized = false;
    this.isLoaded = false;
  }
}

export const sc55Synth = new SC55Synth();
(window as unknown as { sc55Synth: SC55Synth }).sc55Synth = sc55Synth;