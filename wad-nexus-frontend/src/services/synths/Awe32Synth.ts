// src/services/synths/Awe32Synth.ts
import { awe32Storage, type StoredAwe32Bank } from '../storage/Awe32Storage';
import { unwrapRiffMidi } from '../metadataParser';

interface ScheduledMidiEvent {
  time: number; // seconds from start
  priority: number; // BankSelect (1) -> ProgramChange (2) -> CC/PitchBend (3) -> NoteOff (4) -> NoteOn (5)
  order: number;
  raw: Uint8Array;
}

interface WorkletOutboundMessage {
  type: 'READY' | 'CLOCK' | 'ENDED' | 'ERROR' | 'XMI_CONVERTED';
  currentTimeSeconds?: number;
  message?: string;
  requestId?: number;
  smfBuffer?: ArrayBuffer;
  error?: string;
}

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

function isXmiBuffer(buffer: ArrayBuffer): boolean {
  if (buffer.byteLength < 12) return false;
  const view = new DataView(buffer);
  const magic = view.getUint32(0, false);
  const formType = view.getUint32(8, false);
  return (
    magic === 0x464f524d && // "FORM"
    (formType === 0x58444952 || formType === 0x584d4944) // "XDIR" or "XMID"
  );
}

/**
 * Lossless binary SMF (Format 0 / Format 1) event timeline parser.
 * Guarantees Bank Select (CC 0 / CC 32 / Miles CC 114) fires strictly BEFORE Program Change
 * and preserves overlapping XMIDI notes without DAW note-merging losses.
 */
function parseSmfTimeline(buffer: ArrayBuffer): {
  events: ScheduledMidiEvent[];
  durationSeconds: number;
  title: string;
} {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);

  if (
    bytes.length < 14 ||
    bytes[0] !== 0x4d ||
    bytes[1] !== 0x54 ||
    bytes[2] !== 0x68 ||
    bytes[3] !== 0x64
  ) {
    throw new Error('Invalid Standard MIDI File (missing MThd header).');
  }

  const headerLen = view.getUint32(4, false);
  const division = view.getUint16(12, false);
  const isSmpte = (division & 0x8000) !== 0;

  let smpteSecondsPerTick = 0;
  let ticksPerQuarter = 120;

  if (isSmpte) {
    const rawFps = (division >> 8) & 0xff;
    const signedFps = rawFps >= 128 ? 256 - rawFps : rawFps;
    const fps = signedFps === 29 ? 29.97 : Math.max(1, signedFps);
    const ticksPerFrame = Math.max(1, division & 0xff);
    smpteSecondsPerTick = 1 / (fps * ticksPerFrame);
  } else {
    ticksPerQuarter = Math.max(1, division);
  }

  interface RawSmfItem {
    tick: number;
    priority: number;
    order: number;
    kind: 'tempo' | 'midi';
    microsPerQuarter?: number;
    raw?: Uint8Array;
  }

  const rawItems: RawSmfItem[] = [];
  let offset = 8 + headerLen;
  let globalOrder = 0;
  let extractedTitle = '';
  const textDecoder = new TextDecoder('windows-1252');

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

  let trackIndex = 0;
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
        } else if (status === 0xf0 || status === 0xf7 || status === 0xff) {
          runningStatus = 0;
        }
      } else {
        if (runningStatus === 0) break;
        status = runningStatus;
      }

      if (status === 0xff) {
        if (cursor >= chunkEnd) break;
        const metaType = bytes[cursor++];
        const lenInfo = readVarLen(cursor, chunkEnd);
        cursor = lenInfo.nextPos;
        const dataEnd = Math.min(chunkEnd, cursor + lenInfo.value);

        if (metaType === 0x51 && lenInfo.value === 3 && cursor + 3 <= chunkEnd) {
          const mpq = (bytes[cursor] << 16) | (bytes[cursor + 1] << 8) | bytes[cursor + 2];
          if (mpq > 0) {
            rawItems.push({
              tick,
              priority: 0,
              order: globalOrder++,
              kind: 'tempo',
              microsPerQuarter: mpq
            });
          }
        } else if (metaType === 0x03 && trackIndex === 0 && !extractedTitle && dataEnd > cursor) {
          extractedTitle = textDecoder
            .decode(bytes.subarray(cursor, dataEnd))
            .replace(/\0/g, '')
            .trim();
        }

        cursor = dataEnd;
      } else if (status === 0xf0 || status === 0xf7) {
        const lenInfo = readVarLen(cursor, chunkEnd);
        cursor = Math.min(chunkEnd, lenInfo.nextPos + lenInfo.value);
      } else {
        const msgType = status & 0xf0;
        if (msgType === 0xc0) {
          if (cursor >= chunkEnd) break;
          const prog = bytes[cursor++] & 0x7f;
          rawItems.push({
            tick,
            priority: 2, // Program Change runs AFTER Bank Select (priority 1)
            order: globalOrder++,
            kind: 'midi',
            raw: new Uint8Array([status, prog])
          });
        } else if (msgType === 0xd0) {
          if (cursor >= chunkEnd) break;
          const pressure = bytes[cursor++] & 0x7f;
          rawItems.push({
            tick,
            priority: 3,
            order: globalOrder++,
            kind: 'midi',
            raw: new Uint8Array([status, pressure])
          });
        } else if (msgType === 0x80 || msgType === 0x90 || msgType === 0xa0 || msgType === 0xb0 || msgType === 0xe0) {
          if (cursor + 1 >= chunkEnd) break;
          const d1 = bytes[cursor++] & 0x7f;
          const d2 = bytes[cursor++] & 0x7f;

          let priority = 3;
          if (msgType === 0xb0 && (d1 === 0 || d1 === 32 || d1 === 114)) {
            priority = 1; // Bank Select (GM CC 0/32 & Miles AIL3 CC 114) strictly BEFORE Program Change
          } else if (msgType === 0x80 || (msgType === 0x90 && d2 === 0)) {
            priority = 4; // Note Off
          } else if (msgType === 0x90) {
            priority = 5; // Note On
          }

          rawItems.push({
            tick,
            priority,
            order: globalOrder++,
            kind: 'midi',
            raw: new Uint8Array([status, d1, d2])
          });
        } else {
          break;
        }
      }
    }

    trackIndex++;
  }

  rawItems.sort((a, b) => {
    if (a.tick !== b.tick) return a.tick - b.tick;
    if (a.priority !== b.priority) return a.priority - b.priority;
    return a.order - b.order;
  });

  const events: ScheduledMidiEvent[] = [];
  let lastTick = 0;
  let elapsedSeconds = 0;
  let currentMicrosPerQuarter = 500000; // Default 120 BPM

  for (const item of rawItems) {
    const deltaTicks = item.tick - lastTick;
    if (deltaTicks > 0) {
      if (isSmpte) {
        elapsedSeconds += deltaTicks * smpteSecondsPerTick;
      } else {
        elapsedSeconds += (deltaTicks / ticksPerQuarter) * (currentMicrosPerQuarter / 1_000_000);
      }
      lastTick = item.tick;
    }

    if (item.kind === 'tempo' && item.microsPerQuarter) {
      currentMicrosPerQuarter = item.microsPerQuarter;
    } else if (item.kind === 'midi' && item.raw) {
      events.push({
        time: elapsedSeconds,
        priority: item.priority,
        order: item.order,
        raw: item.raw
      });
    }
  }

  return {
    events,
    durationSeconds: elapsedSeconds,
    title: extractedTitle
  };
}

export class Awe32Synth {
  private wasmBinaryCache: ArrayBuffer | null = null;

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
  private overlayBankMeta: Omit<StoredAwe32Bank, 'buffer'> | null = null;
  private currentVolume = 0.7;

  private reverbPreset = 4; // Hall 2
  private chorusPreset = 2; // Chorus 3
  private equalizerEnabled = true;

  private events: ScheduledMidiEvent[] = [];
  private durationSeconds = 0;
  private currentTimeSeconds = 0;
  private onEndedCallback: (() => void) | null = null;
  private loopSingleTrack = false;

  private xmiRequestSeq = 0;
  private pendingXmiRequests = new Map<
    number,
    { resolve: (buf: ArrayBuffer) => void; reject: (err: Error) => void }
  >();

  private pendingSequenceLoad: {
    events: ScheduledMidiEvent[];
    durationSeconds: number;
    loopSingleTrack: boolean;
  } | null = null;

  private initPromise: Promise<void> | null = null;
  private activeLoadPromise: Promise<boolean> | null = null;

  public isRomAndBankLoaded(): boolean {
    return this.isLoaded && this.isWorkletReady;
  }

  public getActiveBankMeta(): Omit<StoredAwe32Bank, 'buffer'> | null {
    return this.activeBankMeta;
  }

  public getOverlayBankMeta(): Omit<StoredAwe32Bank, 'buffer'> | null {
    return this.overlayBankMeta;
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
        this.overlayBankMeta = null;
        return false;
      }

      const nextOverlayId = activeData.overlayBank?.id ?? null;
      const curOverlayId = this.overlayBankMeta?.id ?? null;

      if (
        !forceReload &&
        this.isLoaded &&
        this.isWorkletReady &&
        this.activeBankMeta?.id === activeData.bank.id &&
        curOverlayId === nextOverlayId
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

      this.overlayBankMeta = activeData.overlayBank
        ? {
            id: activeData.overlayBank.id,
            name: activeData.overlayBank.name,
            size: activeData.overlayBank.size,
            samplesInRom: activeData.overlayBank.samplesInRom,
            driverVariant: activeData.overlayBank.driverVariant
          }
        : null;

      await this.ensureWorkletPipeline(
        activeData.romBuffer,
        activeData.bank,
        activeData.overlayBank
      );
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
    bank: StoredAwe32Bank,
    overlayBank: StoredAwe32Bank | null
  ): Promise<void> {
    if (!this.audioCtx || !this.workletNode) {
      this.teardownAudioPipeline();

      const AudioContextClass =
        window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;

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
    const overlayCopy = overlayBank ? overlayBank.buffer.slice(0) : null;

    const needsDram = !bank.samplesInRom || Boolean(overlayBank && !overlayBank.samplesInRom);
    const ramKb = needsDram ? 28672 : 2048;

    const transferList: Transferable[] = [wasmBinary, romCopy, bankCopy];
    if (overlayCopy) {
      transferList.push(overlayCopy);
    }

    await new Promise<void>((resolve, reject) => {
      node.port.onmessage = (event: MessageEvent<WorkletOutboundMessage>) => {
        const msg = event.data;
        if (!msg) return;

        if (msg.type === 'READY') {
          this.isWorkletReady = true;
          resolve();
        } else if (msg.type === 'XMI_CONVERTED' && typeof msg.requestId === 'number') {
          const pending = this.pendingXmiRequests.get(msg.requestId);
          if (pending) {
            this.pendingXmiRequests.delete(msg.requestId);
            if (msg.smfBuffer) {
              pending.resolve(msg.smfBuffer);
            } else {
              pending.reject(new Error(msg.error || 'Failed to parse XMI in WASM bridge.'));
            }
          }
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
          overlayBankBuffer: overlayCopy,
          overlayBankFileName: overlayBank?.name ?? null,
          overlaySamplesInRom: overlayBank?.samplesInRom ?? false,
          driverVariant: bank.driverVariant,
          ramKb,
          reverbPreset: this.reverbPreset,
          chorusPreset: this.chorusPreset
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

  private convertXmiViaWorklet(xmiBuffer: ArrayBuffer): Promise<ArrayBuffer> {
    if (!this.workletNode || !this.isWorkletReady) {
      return Promise.reject(new Error('AWE32 AudioWorklet is not ready to convert XMI.'));
    }

    const requestId = ++this.xmiRequestSeq;
    const copy = xmiBuffer.slice(0);

    return new Promise<ArrayBuffer>((resolve, reject) => {
      this.pendingXmiRequests.set(requestId, { resolve, reject });
      this.workletNode!.port.postMessage(
        {
          type: 'CONVERT_XMI',
          requestId,
          xmiBuffer: copy
        },
        [copy]
      );
    });
  }

  /**
   * Parses SMF (.mid), RIFF (.rmi), or Miles XMIDI (.xmi via C++ WASM bridge)
   * into a lossless, sample-accurate event timeline and uploads it to the AudioWorklet sequencer.
   */
  public async loadMidiBuffer(
    arrayBuffer: ArrayBuffer,
    fallbackTitle = 'UNTITLED.MID'
  ): Promise<{ duration: number; title: string; isXmi: boolean }> {
    if (!this.isInitialized || !this.isLoaded) {
      throw new Error('Awe32Synth must be initialized and ROM/Bank loaded before loading MIDI.');
    }

    const isXmi = isXmiBuffer(arrayBuffer);
    const smfBuffer = isXmi
      ? await this.convertXmiViaWorklet(arrayBuffer)
      : unwrapRiffMidi(arrayBuffer);

    const parsed = parseSmfTimeline(smfBuffer);

    this.events = parsed.events;
    this.durationSeconds = parsed.durationSeconds;
    this.currentTimeSeconds = 0;

    if (this.workletNode && this.isWorkletReady) {
      this.workletNode.port.postMessage({
        type: 'LOAD_SEQUENCE',
        events: parsed.events,
        durationSeconds: parsed.durationSeconds,
        loopSingleTrack: this.loopSingleTrack
      });
    } else {
      this.pendingSequenceLoad = {
        events: parsed.events,
        durationSeconds: parsed.durationSeconds,
        loopSingleTrack: this.loopSingleTrack
      };
    }

    return {
      duration: parsed.durationSeconds * 1000,
      title: parsed.title || fallbackTitle,
      isXmi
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