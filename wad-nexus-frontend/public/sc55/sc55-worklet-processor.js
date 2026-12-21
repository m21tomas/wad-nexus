// public/sc55/sc55-worklet-processor.js
import createSC55Module from '/sc55/sc55_engine.js';

const MIDI_SCRATCH_BUFFER_SIZE = 512;

const BTN = {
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
};

function createEmptyOverrides() {
    return {
        inst: new Array(16).fill(false),
        level: new Array(16).fill(false),
        pan: new Array(16).fill(false),
        reverb: new Array(16).fill(false),
        chorus: new Array(16).fill(false),
        levelAll: false,
        panAll: false,
        reverbAll: false,
        chorusAll: false,
        hasManualChanges: false
    };
}

function isGmOrGsResetSysEx(data) {
    if (!data || data.length < 6 || data[0] !== 0xf0) return false;
    // Universal Non-RealTime GM System On: F0 7E 7F 09 01 F7
    if (data[1] === 0x7e && data[3] === 0x09 && data[4] === 0x01) {
        return true;
    }
    // Roland GS Reset: F0 41 <dev> 42 12 40 00 7F 00 41 F7
    if (
        data.length >= 10 &&
        data[1] === 0x41 &&
        data[3] === 0x42 &&
        data[4] === 0x12 &&
        data[5] === 0x40 &&
        data[6] === 0x00 &&
        data[7] === 0x7f
    ) {
        return true;
    }
    return false;
}

class SC55WorkletProcessor extends AudioWorkletProcessor {
    constructor() {
        super();

        this.module = null;
        this.isReady = false;
        this.isPlaying = false;
        this.stopDecayFramesRemaining = 0;
        this.isPageVisible = true;
        this.emuSampleRate = 32000;

        this.wasmAudioPtr = 0;
        this.wasmAudioMaxFrames = 0;
        this.wasmMidiPtr = 0;
        this.wasmLcdDataPtr = 0;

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

        // Front-panel protection state (hardware state lives directly inside Nuked-SC55 MCU RAM)
        this.keepPanelState = false;
        this.panelOverrides = createEmptyOverrides();
        this.activeButtonHold = null;
        this.trackedPart = 0;
        this.trackedAllMode = false;
        this.partCursorUncertain = false;

        // LCD throttle counter (~20 Hz updates only when page is visible)
        this.framesSinceLastLcdSync = 0;

        this.port.onmessage = (event) => {
            void this.handleMessage(event.data);
        };
    }

    resetPanelCursorTracking() {
        this.trackedPart = 0;
        this.trackedAllMode = false;
        this.partCursorUncertain = false;
    }

    readLcdChannelInfo() {
        if (
            !this.isReady ||
            !this.module ||
            !this.wasmLcdDataPtr ||
            typeof this.module._sc55_get_lcd_data !== 'function'
        ) {
            return null;
        }

        const len = this.module._sc55_get_lcd_data(this.wasmLcdDataPtr, 80);
        if (len < 58) return null;

        const data = this.module.HEAPU8.subarray(this.wasmLcdDataPtr, this.wasmLcdDataPtr + len);
        const readSlice = (start, count) => {
            let s = '';
            for (let i = 0; i < count; i++) {
                const code = data[start + i];
                s += code >= 0x20 && code <= 0x7e ? String.fromCharCode(code) : ' ';
            }
            return s.trim();
        };

        const partText = readSlice(0, 3);
        const midiChText = readSlice(55, 3);

        const partUpper = partText.toUpperCase();
        const isAll = partUpper === 'ALL' || partUpper === 'AL';

        const parseChannel = (txt) => {
            if (!/^\d{1,2}$/.test(txt)) return -1;
            const n = parseInt(txt, 10);
            return n >= 1 && n <= 16 ? n - 1 : -1;
        };

        const part = parseChannel(partText);
        const midiCh = parseChannel(midiChText);
        const isMidiOff = midiChText.toUpperCase() === 'OFF';

        // Prefer real MIDI CH (in case PART is remapped); fall back to PART if MIDI CH is non-numeric
        return {
            partText,
            midiChText,
            part,
            midiCh,
            targetCh: isMidiOff ? -1 : (midiCh >= 0 ? midiCh : part),
            isAll
        };
    }

    silenceAllChannels() {
        if (!this.isReady || !this.module) return;
        for (let ch = 0; ch < 16; ch++) {
            this.sendMidiBytes(new Uint8Array([0xb0 | ch, 64, 0]));  // Hold1 / Sustain Off
            this.sendMidiBytes(new Uint8Array([0xb0 | ch, 66, 0]));  // Sostenuto Off
            this.sendMidiBytes(new Uint8Array([0xb0 | ch, 67, 0]));  // Soft Pedal Off
            this.sendMidiBytes(new Uint8Array([0xb0 | ch, 123, 0])); // All Notes Off
            this.sendMidiBytes(new Uint8Array([0xb0 | ch, 120, 0])); // All Sound Off
            this.sendMidiBytes(new Uint8Array([0xb0 | ch, 121, 0])); // Reset All Controllers
            this.sendMidiBytes(new Uint8Array([0xe0 | ch, 0x00, 0x40])); // Pitch Bend Center
        }
        // Drain 31,250 baud serial MIDI UART (~336 bytes = ~3,500 frames @ 32 kHz)
        this.stepIdleFrames(4096);
    }

    recordButtonEffect(buttonId, holdFrames) {
        const isHeldRepeat = holdFrames > Math.round(this.emuSampleRate * 0.25);

        if (buttonId === BTN.ALL) {
            this.trackedAllMode = !this.trackedAllMode;
            this.panelOverrides.hasManualChanges = true;
            return;
        }

        if (buttonId === BTN.PART_L || buttonId === BTN.PART_R) {
            const lcdInfo = this.readLcdChannelInfo();
            if (lcdInfo) {
                this.trackedAllMode = lcdInfo.isAll;
                if (lcdInfo.part >= 0) {
                    this.trackedPart = lcdInfo.part;
                    this.partCursorUncertain = false;
                }
            } else if (this.trackedAllMode) {
                this.trackedAllMode = false;
            } else if (isHeldRepeat) {
                this.partCursorUncertain = true;
            } else {
                this.trackedPart =
                    buttonId === BTN.PART_L
                        ? (this.trackedPart + 15) % 16
                        : (this.trackedPart + 1) % 16;
            }
            this.panelOverrides.hasManualChanges = true;
            return;
        }

        const lcdInfo = this.readLcdChannelInfo();
        let ch = this.trackedPart;
        let affectAll = this.trackedAllMode || isHeldRepeat || this.partCursorUncertain;

        if (lcdInfo) {
            if (lcdInfo.part >= 0) {
                this.trackedPart = lcdInfo.part;
                this.partCursorUncertain = false;
            }
            if (lcdInfo.isAll) {
                this.trackedAllMode = true;
                affectAll = true;
            } else if (lcdInfo.targetCh >= 0) {
                ch = lcdInfo.targetCh;
                // Keep manual ALL toggle active if LCD still displays a numeric PART
                affectAll = this.trackedAllMode;
            } else if (lcdInfo.midiChText.toUpperCase() === 'OFF') {
                this.panelOverrides.hasManualChanges = true;
                return;
            }
        }

        if (buttonId === BTN.INST_L || buttonId === BTN.INST_R) {
            if (affectAll) this.panelOverrides.inst.fill(true);
            else this.panelOverrides.inst[ch] = true;
        } else if (buttonId === BTN.LEVEL_L || buttonId === BTN.LEVEL_R) {
            if (affectAll) this.panelOverrides.levelAll = true;
            else this.panelOverrides.level[ch] = true;
        } else if (buttonId === BTN.PAN_L || buttonId === BTN.PAN_R) {
            if (affectAll) this.panelOverrides.panAll = true;
            else this.panelOverrides.pan[ch] = true;
        } else if (buttonId === BTN.REVERB_L || buttonId === BTN.REVERB_R) {
            if (affectAll) this.panelOverrides.reverbAll = true;
            else this.panelOverrides.reverb[ch] = true;
        } else if (buttonId === BTN.CHORUS_L || buttonId === BTN.CHORUS_R) {
            if (affectAll) this.panelOverrides.chorusAll = true;
            else this.panelOverrides.chorus[ch] = true;
        }

        if (buttonId !== BTN.POWER) {
            this.panelOverrides.hasManualChanges = true;
        }
    }

    shouldFilterTrackMidiEvent(raw) {
        if (!this.keepPanelState || !raw || raw.length === 0) return false;
        const status = raw[0];

        if (status === 0xf0) {
            return isGmOrGsResetSysEx(raw);
        }
        if (status > 0xf0 || raw.length < 2) return false;

        const msgType = status & 0xf0;
        const ch = status & 0x0f;

        if (msgType === 0xc0) {
            return Boolean(this.panelOverrides.inst[ch]);
        }

        if (msgType === 0xb0 && raw.length >= 3) {
            const cc = raw[1];
            if ((cc === 0 || cc === 32) && this.panelOverrides.inst[ch]) return true;
            if (cc === 7 && (this.panelOverrides.levelAll || this.panelOverrides.level[ch])) return true;
            if (cc === 10 && (this.panelOverrides.panAll || this.panelOverrides.pan[ch])) return true;
            if (cc === 91 && (this.panelOverrides.reverbAll || this.panelOverrides.reverb[ch])) return true;
            if (cc === 93 && (this.panelOverrides.chorusAll || this.panelOverrides.chorus[ch])) return true;
        }

        return false;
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
                        this.wasmLcdDataPtr = this.module._malloc(80);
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
                    this.resetPanelCursorTracking();
                    this.stepIdleFrames(this.emuSampleRate);
                    this.sendLcdSnapshot(true);
                    this.port.postMessage({ type: 'READY' });
                    break;
                }

                case 'SET_PANEL_STATE': {
                    const nextKeep = Boolean(msg.keepPanelState);
                    this.keepPanelState = nextKeep;

                    if (!nextKeep || msg.reset) {
                        this.panelOverrides = createEmptyOverrides();
                        this.activeButtonHold = null;
                        // if (msg.reset) {
                        //     this.resetPanelCursorTracking();
                        // }
                        break;
                    }

                    if (msg.overrides && msg.overrides.hasManualChanges) {
                        this.panelOverrides = {
                            ...createEmptyOverrides(),
                            ...msg.overrides
                        };
                    } else if (this.panelOverrides.hasManualChanges) {
                        this.port.postMessage({
                            type: 'PANEL_STATE_SYNC',
                            overrides: this.panelOverrides
                        });
                    }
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
                        if (this.keepPanelState) {
                            this.silenceAllChannels();
                        } else {
                            this.panelOverrides = createEmptyOverrides();
                            // this.resetPanelCursorTracking();
                            this.module._sc55_system_reset(1);
                        }
                        this.sendLcdSnapshot(true);
                    }
                    break;
                }

                case 'PLAY': {
                    this.isPlaying = true;
                    this.stopDecayFramesRemaining = 0;
                    break;
                }

                case 'PAUSE': {
                    this.isPlaying = false;
                    this.stopDecayFramesRemaining = 0;
                    this.sendLcdSnapshot(true);
                    break;
                }

                case 'STOP': {
                    this.isPlaying = false;
                    this.events = [];
                    this.eventIndex = 0;
                    this.renderedFrames = 0;
                    this.durationSeconds = 0;
                    this.hasNotifiedEnded = false;

                    if (this.isReady && this.module) {
                        if (this.keepPanelState) {
                            this.silenceAllChannels();
                        } else {
                            this.panelOverrides = createEmptyOverrides();
                            // this.resetPanelCursorTracking();
                            this.module._sc55_system_reset(1);
                        }
                        this.stopDecayFramesRemaining = Math.round(this.emuSampleRate * 3.5);
                        this.framesSinceLastLcdSync = 0;
                        this.sendLcdSnapshot(true);
                    }
                    break;
                }

                case 'SET_LOOP': {
                    this.loopSingleTrack = Boolean(msg.loopSingleTrack);
                    break;
                }

                case 'SEEK': {
                    if (!this.isReady || !this.module || this.events.length === 0) break;
                    const targetSeconds = Math.max(0, Math.min(this.durationSeconds, msg.targetSeconds || 0));

                    if (this.keepPanelState && !msg.forceReset) {
                        this.silenceAllChannels();
                    } else {
                        this.panelOverrides = createEmptyOverrides();
                        // this.resetPanelCursorTracking();
                        this.module._sc55_system_reset(1);
                    }

                    const lastProgram = new Map();
                    const lastCC = new Map();
                    const lastPitch = new Map();

                    let newIdx = 0;
                    while (newIdx < this.events.length && this.events[newIdx].time <= targetSeconds) {
                        const ev = this.events[newIdx];
                        if (!this.shouldFilterTrackMidiEvent(ev.raw)) {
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
                        }
                        newIdx++;
                    }

                    lastProgram.forEach((raw) => this.sendMidiBytes(raw));
                    lastCC.forEach((raw) => this.sendMidiBytes(raw));
                    lastPitch.forEach((raw) => this.sendMidiBytes(raw));

                    this.eventIndex = newIdx;
                    this.renderedFrames = Math.round(targetSeconds * this.emuSampleRate);
                    this.hasNotifiedEnded = false;
                    this.sendLcdSnapshot(true);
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
                        this.panelOverrides = createEmptyOverrides();
                        // this.resetPanelCursorTracking();
                        this.module._sc55_system_reset(msg.resetType ?? 1);
                        this.sendLcdSnapshot(true);
                    }
                    break;
                }

                case 'STEP_IDLE': {
                    if (this.isReady && this.module && !this.isPlaying) {
                        const frames = Math.max(256, Math.min(8192, msg.frames || 1536));
                        this.stepIdleFrames(frames);
                        this.sendLcdSnapshot();
                    }
                    break;
                }

                case 'PRESS_BUTTON': {
                    if (this.isReady && this.module) {
                        this.module._sc55_press_button(msg.buttonId);
                        if (msg.buttonId !== BTN.POWER) {
                            this.activeButtonHold = { buttonId: msg.buttonId, frames: 0 };
                        }
                        if (!this.isPlaying) {
                            this.stepIdleFrames(1536);
                            this.sendLcdSnapshot(true);
                        }
                    }
                    break;
                }

                case 'RELEASE_BUTTON': {
                    if (this.isReady && this.module) {
                        this.module._sc55_release_button(msg.buttonId);
                        if (!this.isPlaying) {
                            this.stepIdleFrames(1024);
                            this.sendLcdSnapshot(true);
                        }
                        if (
                            this.activeButtonHold &&
                            this.activeButtonHold.buttonId === msg.buttonId
                        ) {
                            const holdFrames = Math.max(1536, this.activeButtonHold.frames);
                            this.activeButtonHold = null;
                            this.recordButtonEffect(msg.buttonId, holdFrames);
                            if (this.keepPanelState) {
                                this.port.postMessage({
                                    type: 'PANEL_STATE_SYNC',
                                    overrides: this.panelOverrides
                                });
                            }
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
            if (this.activeButtonHold) {
                this.activeButtonHold.frames += stereoFrames;
            }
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
                const raw = this.events[this.eventIndex].raw;
                if (!this.shouldFilterTrackMidiEvent(raw)) {
                    this.sendMidiBytes(raw);
                }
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
            if (this.activeButtonHold) {
                this.activeButtonHold.frames += rendered;
            }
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

        if (!this.isReady || !this.module) {
            outputL.fill(0);
            if (output[1]) outputR.fill(0);
            return true;
        }

        if (!this.isPlaying) {
            outputL.fill(0);
            if (output[1]) outputR.fill(0);

            if (this.stopDecayFramesRemaining > 0) {
                const emuFrames = Math.max(1, Math.round(frameCount * (this.emuSampleRate / sampleRate)));
                const stepFrames = Math.min(emuFrames, this.stopDecayFramesRemaining);
                this.stepIdleFrames(stepFrames);
                this.stopDecayFramesRemaining -= stepFrames;

                this.framesSinceLastLcdSync += stepFrames;
                if (
                    this.stopDecayFramesRemaining === 0 ||
                    this.framesSinceLastLcdSync >= Math.round(this.emuSampleRate / 20)
                ) {
                    this.framesSinceLastLcdSync = 0;
                    this.sendLcdSnapshot(this.stopDecayFramesRemaining === 0);
                }
            }
            return true;
        }

        const outRate = sampleRate;
        let framesProcessed = 0;

        if (outRate === this.emuSampleRate) {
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
            const ratio = this.emuSampleRate / outRate;
            const totalPhase = this.resamplePhase + frameCount * ratio;
            const nativeFramesNeeded = Math.floor(totalPhase);

            framesProcessed = nativeFramesNeeded > 0 ? this.renderNativeChunk(nativeFramesNeeded) : 0;
            const heapF32 = this.module.HEAPF32;
            const baseIndex = this.wasmAudioPtr / Float32Array.BYTES_PER_ELEMENT;
            const alpha = 0.68;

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