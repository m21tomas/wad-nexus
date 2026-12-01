// public/sc55/sc55-worklet-processor.js
import createSC55Module from '/sc55/sc55_engine.js';

const MIDI_SCRATCH_BUFFER_SIZE = 512;

class SC55WorkletProcessor extends AudioWorkletProcessor {
    constructor() {
        super();

        this.module = null;
        this.isReady = false;
        this.isPlaying = false;
        this.isPageVisible = true;
        this.emuSampleRate = 32000;

        this.wasmAudioPtr = 0;
        this.wasmAudioMaxFrames = 0;
        this.wasmMidiPtr = 0;

        // Continuous resampler state (used only when hardware sampleRate != emuSampleRate)
        this.resamplePhase = 0;
        this.lastSampleL = 0;
        this.lastSampleR = 0;
        this.lpStateL = 0;
        this.lpStateR = 0;

        // Sequencer state
        this.events = [];
        this.eventIndex = 0;
        this.renderedFrames = 0;
        this.durationSeconds = 0;
        this.loopSingleTrack = false;
        this.hasNotifiedEnded = false;

        // LCD throttle counter (~20 Hz updates only when page is visible)
        this.framesSinceLastLcdSync = 0;

        this.port.onmessage = (event) => {
            void this.handleMessage(event.data);
        };
    }

    async handleMessage(msg) {
        if (!msg || !msg.type) return;

        try {
            switch (msg.type) {
                case 'INIT': {
                    const { wasmBinary, romSet, romBuffers } = msg;
                    this.emuSampleRate = romSet === 'mkII' ? 33075 : 32000;
                    this.resamplePhase = 0;
                    this.lastSampleL = 0;
                    this.lastSampleR = 0;
                    this.lpStateL = 0;
                    this.lpStateR = 0;

                    if (!this.module) {
                        this.module = await createSC55Module({
                            wasmBinary,
                            locateFile: (path) => (path.endsWith('.wasm') ? '/sc55/sc55_engine.wasm' : path),
                            printErr: () => { }
                        });
                    } else if (this.isReady) {
                        this.module._sc55_destroy();
                    }

                    if (this.module._sc55_init_emulator() !== 1) {
                        throw new Error('Failed to initialize Nuked-SC55 core inside AudioWorklet.');
                    }

                    if (!this.wasmMidiPtr) {
                        this.wasmMidiPtr = this.module._malloc(MIDI_SCRATCH_BUFFER_SIZE);
                    }

                    for (const item of romBuffers) {
                        const bytes = new Uint8Array(item.buffer);
                        const ptr = this.module._malloc(bytes.length);
                        if (!ptr) throw new Error('Out of WASM memory loading ROM in AudioWorklet.');
                        try {
                            this.module.HEAPU8.set(bytes, ptr);
                            if (this.module._sc55_load_rom_data(item.locationIndex, ptr, bytes.length) !== 1) {
                                throw new Error(`Worklet rejected ROM at location ${item.locationIndex}`);
                            }
                        } finally {
                            this.module._free(ptr);
                        }
                    }

                    const romsetValue = romSet === 'mkII' ? 0 : 2;
                    if (this.module._sc55_finalize_roms(romsetValue) !== 1) {
                        throw new Error('Failed to finalize ROMs inside AudioWorklet.');
                    }

                    this.isReady = true;
                    // Run 1 second of cold-boot MCU cycles so the LCD displays its full startup screen immediately
                    this.stepIdleFrames(this.emuSampleRate);
                    this.sendLcdSnapshot(true);
                    this.port.postMessage({ type: 'READY' });
                    break;
                }

                case 'SET_VISIBLE': {
                    this.isPageVisible = Boolean(msg.visible);
                    if (this.isPageVisible) {
                        this.sendLcdSnapshot(true);
                    }
                    break;
                }

                case 'LOAD_SEQUENCE': {
                    this.events = msg.events || [];
                    this.eventIndex = 0;
                    this.renderedFrames = 0;
                    this.durationSeconds = msg.durationSeconds || 0;
                    this.loopSingleTrack = Boolean(msg.loopSingleTrack);
                    this.hasNotifiedEnded = false;

                    if (this.isReady && this.module) {
                        this.module._sc55_system_reset(1);
                        this.sendLcdSnapshot();
                    }
                    break;
                }

                case 'PLAY': {
                    this.isPlaying = true;
                    break;
                }

                case 'PAUSE': {
                    this.isPlaying = false;
                    this.sendLcdSnapshot();
                    break;
                }

                case 'STOP': {
                    this.isPlaying = false;
                    this.events = [];
                    this.eventIndex = 0;
                    this.renderedFrames = 0;
                    this.durationSeconds = 0;
                    this.hasNotifiedEnded = false;
                    break;
                }

                case 'SET_LOOP': {
                    this.loopSingleTrack = Boolean(msg.loopSingleTrack);
                    break;
                }

                case 'SEEK': {
                    if (!this.isReady || !this.module || this.events.length === 0) break;
                    const targetSeconds = Math.max(0, Math.min(this.durationSeconds, msg.targetSeconds || 0));
                    this.module._sc55_system_reset(1);

                    const lastProgram = new Map();
                    const lastCC = new Map();
                    const lastPitch = new Map();

                    let newIdx = 0;
                    while (newIdx < this.events.length && this.events[newIdx].time <= targetSeconds) {
                        const ev = this.events[newIdx];
                        const status = ev.raw[0];
                        if (status === 0xf0) {
                            this.sendMidiBytes(ev.raw);
                        } else {
                            const type = status & 0xf0;
                            const ch = status & 0x0f;
                            if (type === 0xc0) lastProgram.set(ch, ev.raw);
                            else if (type === 0xb0) lastCC.set(`${ch}_${ev.raw[1]}`, ev.raw);
                            else if (type === 0xe0) lastPitch.set(ch, ev.raw);
                        }
                        newIdx++;
                    }

                    lastProgram.forEach((raw) => this.sendMidiBytes(raw));
                    lastCC.forEach((raw) => this.sendMidiBytes(raw));
                    lastPitch.forEach((raw) => this.sendMidiBytes(raw));

                    this.eventIndex = newIdx;
                    this.renderedFrames = Math.round(targetSeconds * this.emuSampleRate);
                    this.hasNotifiedEnded = false;
                    this.sendLcdSnapshot();
                    break;
                }

                case 'MIDI_BYTES': {
                    if (msg.raw) {
                        this.sendMidiBytes(new Uint8Array(msg.raw));
                    }
                    break;
                }

                case 'SYSTEM_RESET': {
                    if (this.isReady && this.module) {
                        this.module._sc55_system_reset(msg.resetType ?? 1);
                        this.sendLcdSnapshot();
                    }
                    break;
                }

                case 'PRESS_BUTTON': {
                    if (this.isReady && this.module) {
                        this.module._sc55_press_button(msg.buttonId);
                        if (!this.isPlaying) {
                            this.stepIdleFrames(1536);
                            this.sendLcdSnapshot();
                        }
                    }
                    break;
                }

                case 'RELEASE_BUTTON': {
                    if (this.isReady && this.module) {
                        this.module._sc55_release_button(msg.buttonId);
                        if (!this.isPlaying) {
                            this.stepIdleFrames(1024);
                            this.sendLcdSnapshot();
                        }
                    }
                    break;
                }

                default:
                    break;
            }
        } catch (err) {
            this.port.postMessage({
                type: 'ERROR',
                message: err instanceof Error ? err.message : String(err)
            });
        }
    }

    sendMidiBytes(data) {
        if (!this.isReady || !this.module || !data || data.length === 0) return;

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

    stepIdleFrames(stereoFrames) {
        if (!this.isReady || !this.module) return;
        this.ensureAudioBuffer(stereoFrames);
        if (this.wasmAudioPtr) {
            this.module._sc55_render_samples(this.wasmAudioPtr, stereoFrames);
        }
    }

    ensureAudioBuffer(neededFrames) {
        if (!this.module) return;
        if (neededFrames <= this.wasmAudioMaxFrames && this.wasmAudioPtr) return;

        if (this.wasmAudioPtr) {
            this.module._free(this.wasmAudioPtr);
            this.wasmAudioPtr = 0;
        }

        const allocFrames = Math.max(neededFrames, 1024);
        const bytes = allocFrames * 2 * Float32Array.BYTES_PER_ELEMENT;
        this.wasmAudioPtr = this.module._malloc(bytes);
        this.wasmAudioMaxFrames = this.wasmAudioPtr ? allocFrames : 0;
    }

    sendLcdSnapshot(force = false) {
        if (!force && !this.isPageVisible) return;
        if (!this.isReady || !this.module || typeof this.module._sc55_get_lcd_pixel_buffer !== 'function') {
            return;
        }
        const ptr = this.module._sc55_get_lcd_pixel_buffer();
        if (!ptr) return;

        // 1024 stride * 268 height * 4 bytes per Uint32 pixel (BGR888)
        const totalBytes = 1024 * 268 * 4;
        const copy = new Uint8Array(totalBytes);
        copy.set(this.module.HEAPU8.subarray(ptr, ptr + totalBytes));

        this.port.postMessage({ type: 'LCD_FRAME', buffer: copy.buffer }, [copy.buffer]);
    }

    renderNativeChunk(nativeFrames) {
        this.ensureAudioBuffer(nativeFrames + 16);
        if (!this.wasmAudioPtr) return 0;

        let framesProcessed = 0;
        while (framesProcessed < nativeFrames) {
            const currentTimeSec = (this.renderedFrames + framesProcessed) / this.emuSampleRate;

            while (
                this.eventIndex < this.events.length &&
                this.events[this.eventIndex].time <= currentTimeSec
            ) {
                this.sendMidiBytes(this.events[this.eventIndex].raw);
                this.eventIndex++;
            }

            if (
                this.loopSingleTrack &&
                this.events.length > 0 &&
                this.eventIndex >= this.events.length &&
                this.durationSeconds > 0 &&
                currentTimeSec >= this.durationSeconds
            ) {
                for (let ch = 0; ch < 16; ch++) {
                    this.sendMidiBytes(new Uint8Array([0xb0 | ch, 123, 0]));
                }
                this.renderedFrames = -framesProcessed;
                this.eventIndex = 0;
                this.hasNotifiedEnded = false;
                continue;
            }

            let framesToRender = nativeFrames - framesProcessed;
            if (this.eventIndex < this.events.length) {
                const nextEventFrame = Math.ceil(this.events[this.eventIndex].time * this.emuSampleRate);
                const framesUntilNext = Math.max(1, nextEventFrame - (this.renderedFrames + framesProcessed));
                if (framesUntilNext < framesToRender) {
                    framesToRender = framesUntilNext;
                }
            } else if (this.loopSingleTrack && this.durationSeconds > 0) {
                const endFrame = Math.ceil(this.durationSeconds * this.emuSampleRate);
                const framesUntilEnd = Math.max(1, endFrame - (this.renderedFrames + framesProcessed));
                if (framesUntilEnd < framesToRender) {
                    framesToRender = framesUntilEnd;
                }
            }

            const byteOffset = framesProcessed * 2 * Float32Array.BYTES_PER_ELEMENT;
            const rendered = this.module._sc55_render_samples(this.wasmAudioPtr + byteOffset, framesToRender);
            if (rendered <= 0) break;
            framesProcessed += rendered;
        }

        this.renderedFrames += framesProcessed;
        return framesProcessed;
    }

    process(_inputs, outputs) {
        const output = outputs[0];
        if (!output || output.length === 0) return true;

        const outputL = output[0];
        const outputR = output[1] || output[0];
        const frameCount = outputL.length;

        if (!this.isReady || !this.module || !this.isPlaying) {
            outputL.fill(0);
            if (output[1]) outputR.fill(0);
            return true;
        }

        const outRate = sampleRate;
        let framesProcessed = 0;

        if (outRate === this.emuSampleRate) {
            // Bit-exact 1:1 native DAC rate path (zero resampling artifacts, browser uses native sinc filter)
            framesProcessed = this.renderNativeChunk(frameCount);
            if (framesProcessed <= 0) {
                outputL.fill(0);
                if (output[1]) outputR.fill(0);
                return true;
            }
            const heapF32 = this.module.HEAPF32;
            const baseIndex = this.wasmAudioPtr / Float32Array.BYTES_PER_ELEMENT;
            for (let i = 0; i < framesProcessed; i++) {
                outputL[i] = heapF32[baseIndex + i * 2];
                if (output[1]) outputR[i] = heapF32[baseIndex + i * 2 + 1];
            }
            for (let i = framesProcessed; i < frameCount; i++) {
                outputL[i] = 0;
                if (output[1]) outputR[i] = 0;
            }
        } else {
            // Continuous-phase fractional resampler + gentle anti-aliasing low-pass filter
            const ratio = this.emuSampleRate / outRate;
            const totalPhase = this.resamplePhase + frameCount * ratio;
            const nativeFramesNeeded = Math.floor(totalPhase);

            framesProcessed = nativeFramesNeeded > 0 ? this.renderNativeChunk(nativeFramesNeeded) : 0;
            const heapF32 = this.module.HEAPF32;
            const baseIndex = this.wasmAudioPtr / Float32Array.BYTES_PER_ELEMENT;
            const alpha = 0.68; // ~15.5 kHz gentle low-pass cutoff to eliminate imaging hiss

            let phase = this.resamplePhase;
            for (let i = 0; i < frameCount; i++) {
                const idx = Math.floor(phase);
                const frac = phase - idx;

                let s0L, s0R, s1L, s1R;
                if (idx === 0) {
                    s0L = this.lastSampleL;
                    s0R = this.lastSampleR;
                    s1L = framesProcessed > 0 ? heapF32[baseIndex] : this.lastSampleL;
                    s1R = framesProcessed > 0 ? heapF32[baseIndex + 1] : this.lastSampleR;
                } else if (idx <= framesProcessed) {
                    const p0 = baseIndex + (idx - 1) * 2;
                    s0L = heapF32[p0];
                    s0R = heapF32[p0 + 1];
                    if (idx < framesProcessed) {
                        const p1 = baseIndex + idx * 2;
                        s1L = heapF32[p1];
                        s1R = heapF32[p1 + 1];
                    } else {
                        s1L = s0L;
                        s1R = s0R;
                    }
                } else {
                    s0L = s1L = this.lastSampleL;
                    s0R = s1R = this.lastSampleR;
                }

                const rawL = s0L + (s1L - s0L) * frac;
                const rawR = s0R + (s1R - s0R) * frac;

                this.lpStateL += alpha * (rawL - this.lpStateL);
                this.lpStateR += alpha * (rawR - this.lpStateR);

                outputL[i] = this.lpStateL;
                if (output[1]) outputR[i] = this.lpStateR;

                phase += ratio;
            }

            if (framesProcessed > 0) {
                const lastIdx = baseIndex + (framesProcessed - 1) * 2;
                this.lastSampleL = heapF32[lastIdx];
                this.lastSampleR = heapF32[lastIdx + 1];
            }
            this.resamplePhase = phase - framesProcessed;
        }

        // Sync time & LCD screen back to main thread ~20 times per second (LCD only when visible)
        this.framesSinceLastLcdSync += framesProcessed;
        if (this.framesSinceLastLcdSync >= Math.round(this.emuSampleRate / 20)) {
            this.framesSinceLastLcdSync = 0;
            this.port.postMessage({
                type: 'CLOCK',
                currentTimeSeconds: this.renderedFrames / this.emuSampleRate
            });
            this.sendLcdSnapshot();
        }

        // Signal track completion after 1.5s reverb decay tail
        if (
            !this.loopSingleTrack &&
            this.events.length > 0 &&
            this.eventIndex >= this.events.length &&
            !this.hasNotifiedEnded &&
            this.renderedFrames / this.emuSampleRate >= this.durationSeconds + 1.5
        ) {
            this.hasNotifiedEnded = true;
            this.port.postMessage({ type: 'ENDED' });
        }

        return true;
    }
}

registerProcessor('sc55-worklet-processor', SC55WorkletProcessor);