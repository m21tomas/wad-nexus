// src/services/Awe32Synth.ts
import { Midi } from '@tonejs/midi';
import { awe32Storage, type StoredAwe32Bank } from './Awe32Storage';

interface ScheduledMidiEvent {
  time: number; // seconds from start
  priority: number; // ProgramChange (1) -> CC/PitchBend (2) -> NoteOff (3) -> NoteOn (4)
  raw: Uint8Array;
}

interface WorkletOutboundMessage {
  type: 'READY' | 'CLOCK' | 'ENDED' | 'ERROR';
  currentTimeSeconds?: number;
  message?: string;
}

/**
 * Official Creative Labs EMU8000 Reverb presets (indices 0..7 from Awe32InitArrays.h).
 */
export const AWE32_REVERB_PRESETS = [
  { id: 0, label: 'Room 1' },
  { id: 1, label: 'Room 2' },
  { id: 2, label: 'Room 3' },
  { id: 3, label: 'Hall 1' },
  { id: 4, label: 'Hall 2' },
  { id: 5, label: 'Plate' },
  { id: 6, label: 'Delay' },
  { id: 7, label: 'Panning Delay' }
] as const;

/**
 * Official Creative Labs EMU8000 Chorus presets (indices 0..7 from Awe32InitArrays.h).
 */
export const AWE32_CHORUS_PRESETS = [
  { id: 0, label: 'Chorus 1' },
  { id: 1, label: 'Chorus 2' },
  { id: 2, label: 'Chorus 3' },
  { id: 3, label: 'Chorus 4' },
  { id: 4, label: 'Feedback' },
  { id: 5, label: 'Flanger' },
  { id: 6, label: 'Short Delay' },
  { id: 7, label: 'Short Delay (FB)' }
] as const;

/**
 * Extracts raw Program Change (0xC0..0xCF) events with exact timestamps directly from SMF binary data
 * so mid-song instrument changes are never lost or flattened to t=0.
 */
function extractSmfProgramEvents(buffer: ArrayBuffer): ScheduledMidiEvent[] {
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
    kind: 'tempo' | 'program';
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
        cursor = lenInfo.nextPos + lenInfo.value;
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
    } else if (ev.kind === 'program' && ev.raw) {
      extracted.push({ time: elapsedSeconds, priority: 1, raw: ev.raw });
    }
  }

  return extracted;
}

export class Awe32Synth {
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
  private activeBankMeta: Omit<StoredAwe32Bank, 'buffer'> | null = null;
  private currentVolume = 0.7;

  // EMU8000 DSP effect parameters
  private reverbPreset = 4; // Hall 2
  private chorusPreset = 2; // Chorus 3
  private equalizerEnabled = true;

  // Sequencer state mirrored for UI clock & worklet sync
  private events: ScheduledMidiEvent[] = [];
  private durationSeconds = 0;
  private currentTimeSeconds = 0;
  private onEndedCallback: (() => void) | null = null;
  private loopSingleTrack = false;

  // Pending sequence queued if loadMidiBuffer was called while worklet was initializing
  private pendingSequenceLoad: {
    events: ScheduledMidiEvent[];
    durationSeconds: number;
    loopSingleTrack: boolean;
  } | null = null;

  // Deduplicates concurrent initialize() / loadRoms() calls (prevents React StrictMode double-init race)
  private initPromise: Promise<void> | null = null;
  private activeLoadPromise: Promise<boolean> | null = null;

  public isRomAndBankLoaded(): boolean {
    return this.isLoaded && this.isWorkletReady;
  }

  public getActiveBankMeta(): Omit<StoredAwe32Bank, 'buffer'> | null {
    return this.activeBankMeta;
  }

  public getSampleRate(): number {
    return this.audioCtx?.sampleRate ?? 44100;
  }

  public getReverbPreset(): number {
    return this.reverbPreset;
  }

  public getChorusPreset(): number {
    return this.chorusPreset;
  }

  public isEqualizerEnabled(): boolean {
    return this.equalizerEnabled;
  }

  public setEffects(options: {
    reverbPreset?: number;
    chorusPreset?: number;
    equalizer?: boolean;
  }): void {
    if (typeof options.reverbPreset === 'number') {
      this.reverbPreset = Math.max(0, Math.min(7, options.reverbPreset));
    }
    if (typeof options.chorusPreset === 'number') {
      this.chorusPreset = Math.max(0, Math.min(7, options.chorusPreset));
    }
    if (typeof options.equalizer === 'boolean') {
      this.equalizerEnabled = options.equalizer;
    }

    this.workletNode?.port.postMessage({
      type: 'SET_EFFECTS',
      reverbPreset: this.reverbPreset,
      chorusPreset: this.chorusPreset,
      equalizer: this.equalizerEnabled
    });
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
   * Fetches and caches `/awe32/awe32emu.wasm` so it can be transferred cleanly into the AudioWorklet.
   */
  private async getWasmBinary(): Promise<ArrayBuffer> {
    if (this.wasmBinaryCache) {
      return this.wasmBinaryCache;
    }
    const response = await fetch('/awe32/awe32emu.wasm');
    if (!response.ok) {
      throw new Error(`Failed to fetch /awe32/awe32emu.wasm (${response.status})`);
    }
    this.wasmBinaryCache = await response.arrayBuffer();
    return this.wasmBinaryCache;
  }

  /**
   * Pre-fetches and caches the `.wasm` binary.
   */
  public async initialize(): Promise<void> {
    if (this.isInitialized && this.wasmBinaryCache) return;
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      try {
        await this.getWasmBinary();
        this.isInitialized = true;
      } catch (error) {
        console.error('Error initializing Awe32Synth:', error);
        throw error;
      } finally {
        this.initPromise = null;
      }
    })();

    return this.initPromise;
  }

  /**
   * Loads `awe32.raw` and the active SoundFont / MDI bank from IndexedDB into the AudioWorklet.
   */
  public async loadRomsAndBank(forceReload = false): Promise<boolean> {
    if (!this.isInitialized) {
      await this.initialize();
    }

    if (this.activeLoadPromise) {
      return this.activeLoadPromise;
    }

    const runLoad = async (): Promise<boolean> => {
      const activeData = await awe32Storage.getActiveBuffers();
      if (!activeData) {
        this.isLoaded = false;
        this.activeBankMeta = null;
        return false;
      }

      if (
        !forceReload &&
        this.isLoaded &&
        this.isWorkletReady &&
        this.activeBankMeta?.id === activeData.bank.id
      ) {
        return true;
      }

      this.activeBankMeta = {
        id: activeData.bank.id,
        name: activeData.bank.name,
        size: activeData.bank.size,
        samplesInRom: activeData.bank.samplesInRom,
        driverVariant: activeData.bank.driverVariant
      };

      await this.ensureWorkletPipeline(activeData.romBuffer, activeData.bank);
      this.isLoaded = true;
      return true;
    };

    const promise = runLoad().finally(() => {
      if (this.activeLoadPromise === promise) {
        this.activeLoadPromise = null;
      }
    });

    this.activeLoadPromise = promise;
    return promise;
  }

  private async ensureWorkletPipeline(
    romBuffer: ArrayBuffer,
    bank: StoredAwe32Bank
  ): Promise<void> {
    if (!this.audioCtx || !this.workletNode) {
      this.teardownAudioPipeline();

      const AudioContextClass =
        window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;

      // Native 44,100 Hz hardware rate of the EMU8000 DAC
      const ctx = new AudioContextClass({
        sampleRate: 44100,
        latencyHint: 'playback'
      });

      await ctx.audioWorklet.addModule('/awe32/awe32-worklet-processor.js');

      const node = new AudioWorkletNode(ctx, 'awe32-worklet-processor', {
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
    const romCopy = romBuffer.slice(0);
    const bankCopy = bank.buffer.slice(0);

    // Allocate 32 MB onboard DRAM when loading external SF2/SBK with custom samples, or 2 MB when using 1 MB Wave ROM
    const ramKb = bank.samplesInRom ? 2048 : 28672;

    await new Promise<void>((resolve, reject) => {
      node.port.onmessage = (event: MessageEvent<WorkletOutboundMessage>) => {
        const msg = event.data;
        if (!msg) return;

        if (msg.type === 'READY') {
          this.isWorkletReady = true;
          resolve();
        } else if (msg.type === 'CLOCK' && typeof msg.currentTimeSeconds === 'number') {
          this.currentTimeSeconds = msg.currentTimeSeconds;
        } else if (msg.type === 'ENDED') {
          if (this.onEndedCallback) {
            this.onEndedCallback();
          }
        } else if (msg.type === 'ERROR') {
          console.error('[AWE32 Worklet Error]', msg.message);
          if (!this.isWorkletReady) {
            reject(new Error(msg.message || 'AWE32 AudioWorklet initialization failed.'));
          }
        }
      };

      node.port.postMessage(
        {
          type: 'INIT',
          wasmBinary,
          romBuffer: romCopy,
          bankBuffer: bankCopy,
          bankFileName: bank.name,
          samplesInRom: bank.samplesInRom,
          driverVariant: bank.driverVariant,
          ramKb,
          reverbPreset: this.reverbPreset,
          chorusPreset: this.chorusPreset
        },
        [wasmBinary, romCopy, bankCopy]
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
    fallbackTitle = 'UNTITLED.MID'
  ): { duration: number; title: string } {
    if (!this.isInitialized || !this.isLoaded) {
      throw new Error('Awe32Synth must be initialized and ROM/Bank loaded before loading MIDI.');
    }

    const midi = new Midi(arrayBuffer);
    const scheduled: ScheduledMidiEvent[] = [];

    let smfPrograms: ScheduledMidiEvent[] = [];
    try {
      smfPrograms = extractSmfProgramEvents(arrayBuffer);
      scheduled.push(...smfPrograms);
    } catch (err) {
      console.warn('[AWE32] SMF Program parser fallback:', err);
    }

    const hasSmfPrograms = smfPrograms.length > 0;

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
      title: midi.name || fallbackTitle
    };
  }

  public seek(targetSeconds: number): void {
    if (!this.isInitialized || !this.isLoaded || this.events.length === 0) return;

    const clampedTarget = Math.max(0, Math.min(this.durationSeconds, targetSeconds));
    this.currentTimeSeconds = clampedTarget;
    this.workletNode?.port.postMessage({
      type: 'SEEK',
      targetSeconds: clampedTarget
    });
  }

  public startAudio(): void {
    if (!this.isInitialized || !this.isLoaded || !this.audioCtx || !this.workletNode) {
      throw new Error('Awe32Synth must be initialized and ROM/Bank loaded before starting audio.');
    }

    if (this.audioCtx.state === 'suspended') {
      void this.audioCtx.resume();
    }

    if (this.backgroundAudioEl && this.backgroundAudioEl.paused) {
      void this.backgroundAudioEl.play().catch(err => {
        console.warn('[AWE32] Background <audio> play fallback:', err);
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

  public stopAudio(): void {
    this.workletNode?.port.postMessage({ type: 'PAUSE' });
    if (this.backgroundAudioEl && !this.backgroundAudioEl.paused) {
      this.backgroundAudioEl.pause();
    }
  }

  public sendMidiMessage(data: Uint8Array): void {
    if (!this.isInitialized || !this.isLoaded || data.length === 0) return;
    this.workletNode?.port.postMessage({
      type: 'MIDI_BYTES',
      raw: data
    });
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

  public destroy(): void {
    this.stopAudio();
    this.clearSequence();
  }
}

export const awe32Synth = new Awe32Synth();
(window as unknown as { awe32Synth: Awe32Synth }).awe32Synth = awe32Synth;