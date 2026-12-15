// public/awe32/awe32-worklet-processor.js
import createAWE32Module from '/awe32/awe32emu.js';

const SEEK_SAFE_CCS = new Set([
    1,   // Modulation
    7,   // Channel Volume
    10,  // Pan
    11,  // Expression
    71,  // Resonance / Timbre
    72,  // Release Time
    73,  // Attack Time
    74,  // Brightness / Cutoff
    91,  // Reverb Send
    93,  // Chorus Send
    110, // Miles Channel Lock
    111, // Miles Channel Protect
    112, // Miles Voice Protect
    113, // Miles Timbre Protect
    115  // Miles Indirect Controller Prefix
]);

class AWE32WorkletProcessor extends AudioWorkletProcessor {
    constructor() {
        super();

        this.module = null;
        this.isReady = false;
        this.isPlaying = false;
        this.hasLoadedOnce = false;
        this.emuSampleRate = 44100;

        // Sequencer state
        this.events = [];
        this.eventIndex = 0;
        this.renderedFrames = 0;
        this.durationSeconds = 0;
        this.loopSingleTrack = false;
        this.hasNotifiedEnded = false;

        // 16-Channel Mixer state
        this.channelMask = 0xffff;
        this.userChannelVol = new Uint8Array(16).fill(100);
        this.trackChannelVol = new Uint8Array(16).fill(100);
        this.userPanOffset = new Int16Array(16).fill(0);
        this.trackPan = new Uint8Array(16).fill(64);
        this.channelPrograms = new Uint8Array(16).fill(0);
        this.channelPeaks = new Float32Array(16).fill(0);
        this.activeChannels = new Uint8Array(16).fill(0);

        // UI clock sync throttle (~20 Hz)
        this.framesSinceLastClockSync = 0;

        this.port.onmessage = (event) => {
            void this.handleMessage(event.data);
        };
    }

    writeCString(str) {
        const len = this.module.lengthBytesUTF8(str) + 1;
        const ptr = this.module._malloc(len);
        this.module.stringToUTF8(str, ptr, len);
        return ptr;
    }

    getLastError() {
        if (!this.module || typeof this.module._awe32_get_last_error !== 'function') {
            return 'Unknown AWE32 error';
        }
        const ptr = this.module._awe32_get_last_error();
        return ptr ? this.module.UTF8ToString(ptr) : 'Unknown AWE32 error';
    }

    getDramTelemetry() {
        if (!this.module) {
            return { dramUsedBytes: 0, dramTotalBytes: 0 };
        }
        const dramUsedBytes = typeof this.module._awe32_get_dram_used_bytes === 'function'
            ? (this.module._awe32_get_dram_used_bytes() >>> 0)
            : 0;
        const dramTotalBytes = typeof this.module._awe32_get_dram_total_bytes === 'function'
            ? (this.module._awe32_get_dram_total_bytes() >>> 0)
            : 0;
        return { dramUsedBytes, dramTotalBytes };
    }

    hardResetSynth() {
        if (!this.isReady || !this.module) return;
        if (typeof this.module._awe32_reset === 'function') {
            this.module._awe32_reset();
        } else {
            this.module._awe32_panic();
        }
        this.resetControllers();
    }

    async handleMessage(msg) {
        if (!msg || !msg.type) return;

        try {
            switch (msg.type) {
                case 'INIT': {
                    const {
                        wasmBinary,
                        romBuffer,
                        bankChain = [],
                        driverVariant = 0,
                        ramKb = 8192,
                        reverbPreset = 4,
                        chorusPreset = 2,
                        eqBass = 7,
                        eqTreble = 7
                    } = msg;

                    this.emuSampleRate = sampleRate;
                    this.isReady = false;
                    this.hasLoadedOnce = false;

                    if (!this.module) {
                        this.module = await createAWE32Module({
                            wasmBinary,
                            locateFile: (path) => (path.endsWith('.wasm') ? '/awe32/awe32emu.wasm' : path),
                            printErr: () => { }
                        });
                    }

                    this.module.FS.writeFile('/awe32.raw', new Uint8Array(romBuffer));

                    if (this.module._awe32_init(this.emuSampleRate, driverVariant, ramKb) !== 1) {
                        throw new Error('Failed to initialize AWE32 core.');
                    }

                    const romPtr = this.writeCString('/awe32.raw');
                    try {
                        if (this.module._awe32_load_rom(romPtr) !== 1) {
                            throw new Error(`ROM load failed: ${this.getLastError()}`);
                        }
                    } finally {
                        this.module._free(romPtr);
                    }

                    for (let i = 0; i < bankChain.length; i++) {
                        const entry = bankChain[i];
                        const safeExt = (entry.fileName && entry.fileName.includes('.'))
                            ? entry.fileName.substring(entry.fileName.lastIndexOf('.'))
                            : '.sbk';
                        const virtualBankPath = `/bank_${i}${safeExt}`;
                        this.module.FS.writeFile(virtualBankPath, new Uint8Array(entry.buffer));

                        const bankPtr = this.writeCString(virtualBankPath);
                        const samplesInRom = entry.samplesInRom ? 1 : 0;
                        const midiBank = typeof entry.midiBank === 'number' ? entry.midiBank : -1;

                        try {
                            const ok = i === 0
                                ? this.module._awe32_load_bank(bankPtr, samplesInRom, midiBank)
                                : this.module._awe32_add_bank(bankPtr, samplesInRom, midiBank);

                            if (ok !== 1) {
                                throw new Error(`Bank "${entry.fileName}" load failed: ${this.getLastError()}`);
                            }
                        } finally {
                            this.module._free(bankPtr);
                        }
                    }

                    this.module._awe32_power_on();
                    this.module._awe32_set_reverb_preset(reverbPreset);
                    this.module._awe32_set_chorus_preset(chorusPreset);

                    if (typeof this.module._awe32_set_equalizer_levels === 'function') {
                        this.module._awe32_set_equalizer_levels(eqBass, eqTreble);
                    } else {
                        this.module._awe32_set_equalizer(1);
                    }

                    this.isReady = true;
                    const telemetry = this.getDramTelemetry();
                    this.port.postMessage({
                        type: 'READY',
                        dramUsedBytes: telemetry.dramUsedBytes,
                        dramTotalBytes: telemetry.dramTotalBytes
                    });
                    break;
                }

                case 'SET_DRIVER': {
                    if (!this.isReady || !this.module) break;
                    if (typeof this.module._awe32_set_driver === 'function') {
                        if (this.module._awe32_set_driver(msg.driverVariant) !== 1) {
                            throw new Error(`Driver switch failed: ${this.getLastError()}`);
                        }
                        this.resetControllers();
                        if (this.events.length > 0) {
                            this.restoreMidiStateUpToIndex(this.eventIndex);
                        }
                    }
                    const telemetry = this.getDramTelemetry();
                    this.port.postMessage({
                        type: 'HARDWARE_STATE',
                        requestId: msg.requestId,
                        dramUsedBytes: telemetry.dramUsedBytes,
                        dramTotalBytes: telemetry.dramTotalBytes
                    });
                    break;
                }

                case 'SET_RAM_KB': {
                    if (!this.isReady || !this.module) break;
                    if (typeof this.module._awe32_set_ram_kb === 'function') {
                        if (this.module._awe32_set_ram_kb(msg.ramKb) !== 1) {
                            throw new Error(`DRAM resize failed: ${this.getLastError()}`);
                        }
                        this.resetControllers();
                        if (this.events.length > 0) {
                            this.restoreMidiStateUpToIndex(this.eventIndex);
                        }
                    }
                    const telemetry = this.getDramTelemetry();
                    this.port.postMessage({
                        type: 'HARDWARE_STATE',
                        requestId: msg.requestId,
                        dramUsedBytes: telemetry.dramUsedBytes,
                        dramTotalBytes: telemetry.dramTotalBytes
                    });
                    break;
                }

                case 'EXPORT_SF2': {
                    const {
                        requestId,
                        bankName = 'WadNexus AWE32 Export',
                        bakeRom = true,
                        awe32Modulators = true
                    } = msg;

                    if (!this.isReady || !this.module || typeof this.module._awe32_export_sf2 !== 'function') {
                        this.port.postMessage({
                            type: 'SF2_EXPORTED',
                            requestId,
                            error: 'AWE32 SF2 exporter is not available in WASM bridge.'
                        });
                        break;
                    }

                    const namePtr = this.writeCString(bankName);
                    const outSizePtr = this.module._malloc(4);
                    this.module.HEAPU32[outSizePtr >> 2] = 0;

                    try {
                        const sf2Ptr = this.module._awe32_export_sf2(
                            namePtr,
                            bakeRom ? 1 : 0,
                            awe32Modulators ? 1 : 0,
                            outSizePtr
                        );
                        const sf2Size = this.module.HEAPU32[outSizePtr >> 2];

                        if (!sf2Ptr || sf2Size === 0) {
                            this.port.postMessage({
                                type: 'SF2_EXPORTED',
                                requestId,
                                error: this.getLastError()
                            });
                        } else {
                            const sf2Copy = this.module.HEAPU8.slice(sf2Ptr, sf2Ptr + sf2Size);
                            this.port.postMessage(
                                {
                                    type: 'SF2_EXPORTED',
                                    requestId,
                                    sf2Buffer: sf2Copy.buffer
                                },
                                [sf2Copy.buffer]
                            );
                        }
                    } finally {
                        this.module._free(namePtr);
                        this.module._free(outSizePtr);
                    }
                    break;
                }

                case 'CONVERT_XMI': {
                    const { requestId, xmiBuffer } = msg;
                    if (!this.isReady || !this.module || typeof this.module._awe32_xmi_to_smf !== 'function') {
                        this.port.postMessage({
                            type: 'XMI_CONVERTED',
                            requestId,
                            error: 'AWE32 XMI parser is not initialized in WASM bridge.'
                        });
                        break;
                    }

                    const virtualXmiPath = '/track_input.xmi';
                    this.module.FS.writeFile(virtualXmiPath, new Uint8Array(xmiBuffer));

                    const xmiPtr = this.writeCString(virtualXmiPath);
                    const outSizePtr = this.module._malloc(4);
                    this.module.HEAPU32[outSizePtr >> 2] = 0;

                    try {
                        const smfPtr = this.module._awe32_xmi_to_smf(xmiPtr, outSizePtr);
                        const smfSize = this.module.HEAPU32[outSizePtr >> 2];

                        if (!smfPtr || smfSize === 0) {
                            this.port.postMessage({
                                type: 'XMI_CONVERTED',
                                requestId,
                                error: this.getLastError()
                            });
                        } else {
                            const smfCopy = this.module.HEAPU8.slice(smfPtr, smfPtr + smfSize);
                            this.port.postMessage(
                                {
                                    type: 'XMI_CONVERTED',
                                    requestId,
                                    smfBuffer: smfCopy.buffer
                                },
                                [smfCopy.buffer]
                            );
                        }
                    } finally {
                        this.module._free(xmiPtr);
                        this.module._free(outSizePtr);
                        try {
                            this.module.FS.unlink(virtualXmiPath);
                        } catch {
                            // Ignore cleanup error
                        }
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

                    this.activeChannels.fill(0);
                    for (let i = 0; i < this.events.length; i++) {
                        const raw = this.events[i].raw;
                        if (raw && raw.length > 0 && raw[0] < 0xf0) {
                            const type = raw[0] & 0xf0;
                            const ch = raw[0] & 0x0f;
                            if (type === 0x90 && (raw[2] ?? 0) > 0) {
                                this.activeChannels[ch] = 1;
                            }
                        }
                    }

                    if (this.isReady && this.module) {
                        if (this.hasLoadedOnce) {
                            this.hardResetSynth();
                        } else {
                            this.resetControllers();
                            this.hasLoadedOnce = true;
                        }
                    }
                    break;
                }

                case 'PLAY': {
                    this.isPlaying = true;
                    break;
                }

                case 'PAUSE': {
                    this.isPlaying = false;
                    this.channelPeaks.fill(0);
                    if (this.isReady && this.module) {
                        this.module._awe32_panic();
                    }
                    break;
                }

                case 'STOP': {
                    this.isPlaying = false;
                    this.events = [];
                    this.eventIndex = 0;
                    this.renderedFrames = 0;
                    this.durationSeconds = 0;
                    this.hasNotifiedEnded = false;
                    this.activeChannels.fill(0);
                    this.hardResetSynth();
                    break;
                }

                case 'SET_LOOP': {
                    this.loopSingleTrack = Boolean(msg.loopSingleTrack);
                    break;
                }

                case 'SET_EFFECTS': {
                    if (!this.isReady || !this.module) break;
                    if (typeof msg.reverbPreset === 'number') {
                        this.module._awe32_set_reverb_preset(msg.reverbPreset);
                    }
                    if (typeof msg.chorusPreset === 'number') {
                        this.module._awe32_set_chorus_preset(msg.chorusPreset);
                    }
                    if (
                        typeof msg.eqBass === 'number' &&
                        typeof msg.eqTreble === 'number' &&
                        typeof this.module._awe32_set_equalizer_levels === 'function'
                    ) {
                        this.module._awe32_set_equalizer_levels(msg.eqBass, msg.eqTreble);
                    } else if (typeof msg.equalizer === 'boolean') {
                        this.module._awe32_set_equalizer(msg.equalizer ? 1 : 0);
                    }
                    break;
                }

                case 'SET_CHANNEL_MASK': {
                    this.channelMask = (msg.mask ?? 0xffff) & 0xffff;
                    if (this.isReady && this.module) {
                        if (typeof this.module._awe32_set_channel_mask === 'function') {
                            this.module._awe32_set_channel_mask(this.channelMask);
                        }
                        for (let ch = 0; ch < 16; ch++) {
                            if ((this.channelMask & (1 << ch)) === 0) {
                                this.module._awe32_control_change(ch, 123, 0);
                                this.channelPeaks[ch] = 0;
                            }
                        }
                    }
                    break;
                }

                case 'SET_CHANNEL_VOLUME': {
                    const ch = (msg.channel ?? 0) & 0x0f;
                    const vol = Math.max(0, Math.min(127, Math.round(msg.volume ?? 100)));
                    this.userChannelVol[ch] = vol;
                    if (this.isReady && this.module) {
                        const effectiveVol = Math.max(
                            0,
                            Math.min(127, Math.round((this.trackChannelVol[ch] * vol) / 100))
                        );
                        this.module._awe32_control_change(ch, 7, effectiveVol);
                    }
                    break;
                }

                case 'SET_CHANNEL_PAN': {
                    const ch = (msg.channel ?? 0) & 0x0f;
                    if (msg.resetToTrack) {
                        this.userPanOffset[ch] = 0;
                    } else {
                        const targetPan = Math.max(0, Math.min(127, Math.round(msg.pan ?? 64)));
                        this.userPanOffset[ch] = targetPan - this.trackPan[ch];
                    }
                    if (this.isReady && this.module) {
                        const effectivePan = Math.max(
                            0,
                            Math.min(127, this.trackPan[ch] + this.userPanOffset[ch])
                        );
                        this.module._awe32_control_change(ch, 10, effectivePan);
                    }
                    break;
                }

                case 'RESET_CHANNEL_MIXERS': {
                    this.channelMask = 0xffff;
                    this.userChannelVol.fill(100);
                    this.userPanOffset.fill(0);
                    if (this.isReady && this.module) {
                        if (typeof this.module._awe32_set_channel_mask === 'function') {
                            this.module._awe32_set_channel_mask(0xffff);
                        }
                        for (let ch = 0; ch < 16; ch++) {
                            this.module._awe32_control_change(ch, 7, this.trackChannelVol[ch]);
                            this.module._awe32_control_change(ch, 10, this.trackPan[ch]);
                        }
                    }
                    break;
                }

                case 'SEEK': {
                    if (!this.isReady || !this.module || this.events.length === 0) break;
                    const targetSeconds = Math.max(0, Math.min(this.durationSeconds, msg.targetSeconds || 0));

                    this.hardResetSynth();
                    this.hasLoadedOnce = true;

                    let newIdx = 0;
                    while (newIdx < this.events.length && this.events[newIdx].time <= targetSeconds) {
                        newIdx++;
                    }

                    this.restoreMidiStateUpToIndex(newIdx);

                    this.eventIndex = newIdx;
                    this.renderedFrames = Math.round(targetSeconds * this.emuSampleRate);
                    this.hasNotifiedEnded = false;
                    break;
                }

                case 'MIDI_BYTES': {
                    if (msg.raw) {
                        this.dispatchMidi(new Uint8Array(msg.raw));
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

    resetControllers() {
        if (!this.module) return;
        this.trackChannelVol.fill(100);
        this.trackPan.fill(64);
        this.channelPrograms.fill(0);
        this.channelPeaks.fill(0);

        if (typeof this.module._awe32_set_channel_mask === 'function') {
            this.module._awe32_set_channel_mask(this.channelMask);
        }

        for (let ch = 0; ch < 16; ch++) {
            const effectiveVol = Math.max(0, Math.min(127, this.userChannelVol[ch]));
            const effectivePan = Math.max(0, Math.min(127, 64 + this.userPanOffset[ch]));

            this.module._awe32_control_change(ch, 121, 0);          // Reset All Controllers
            this.module._awe32_control_change(ch, 64, 0);           // Sustain Off
            this.module._awe32_control_change(ch, 0, 0);            // Bank Select MSB = 0
            this.module._awe32_control_change(ch, 32, 0);           // Bank Select LSB = 0
            this.module._awe32_program_change(ch, 0);               // Program 0
            this.module._awe32_control_change(ch, 7, effectiveVol); // Channel Volume
            this.module._awe32_control_change(ch, 10, effectivePan);// Pan
            this.module._awe32_control_change(ch, 11, 127);         // Expression = 127
            this.module._awe32_control_change(ch, 91, 40);          // Reverb Send = 40
            this.module._awe32_control_change(ch, 93, 0);           // Chorus Send = 0

            // RPN 0,0 -> Pitch Bend Sensitivity = +/- 2 semitones
            this.module._awe32_control_change(ch, 101, 0);
            this.module._awe32_control_change(ch, 100, 0);
            this.module._awe32_control_change(ch, 6, 2);
            this.module._awe32_control_change(ch, 38, 0);
            this.module._awe32_control_change(ch, 101, 127);
            this.module._awe32_control_change(ch, 100, 127);

            this.module._awe32_pitch_bend(ch, 0);
        }
    }

    restoreMidiStateUpToIndex(limitIndex) {
        const bankMsb = new Map();
        const bankLsb = new Map();
        const milesBank = new Map();
        const lastProgram = new Map();
        const lastCC = new Map();
        const lastPitch = new Map();

        const safeLimit = Math.min(limitIndex, this.events.length);
        for (let i = 0; i < safeLimit; i++) {
            const ev = this.events[i];
            const status = ev.raw[0];
            const type = status & 0xf0;
            const ch = status & 0x0f;

            if (type === 0xc0) {
                lastProgram.set(ch, ev.raw);
            } else if (type === 0xb0) {
                const cc = ev.raw[1];
                if (cc === 0) bankMsb.set(ch, ev.raw);
                else if (cc === 32) bankLsb.set(ch, ev.raw);
                else if (cc === 114) milesBank.set(ch, ev.raw);
                else if (SEEK_SAFE_CCS.has(cc)) lastCC.set(`${ch}_${cc}`, ev.raw);
            } else if (type === 0xe0) {
                lastPitch.set(ch, ev.raw);
            }
        }

        bankMsb.forEach((raw) => this.dispatchMidi(raw));
        bankLsb.forEach((raw) => this.dispatchMidi(raw));
        milesBank.forEach((raw) => this.dispatchMidi(raw));
        lastProgram.forEach((raw) => this.dispatchMidi(raw));
        lastCC.forEach((raw) => this.dispatchMidi(raw));
        lastPitch.forEach((raw) => this.dispatchMidi(raw));
    }

    dispatchMidi(data) {
        if (!this.isReady || !this.module || !data || data.length === 0) return;
        const status = data[0];
        if (status >= 0xf0) return;

        const type = status & 0xf0;
        const ch = status & 0x0f;
        const d1 = data[1] ?? 0;
        const d2 = data[2] ?? 0;

        switch (type) {
            case 0x80:
                this.module._awe32_note_off(ch, d1);
                break;
            case 0x90:
                if (d2 === 0) {
                    this.module._awe32_note_off(ch, d1);
                } else {
                    this.activeChannels[ch] = 1;
                    const isAudible = (this.channelMask & (1 << ch)) !== 0;
                    const normVel = Math.max(0.15, Math.min(1, d2 / 127));
                    if (normVel > this.channelPeaks[ch]) {
                        this.channelPeaks[ch] = normVel;
                    }
                    if (isAudible) {
                        this.module._awe32_note_on(ch, d1, d2);
                    }
                }
                break;
            case 0xb0:
                if (d1 === 7) {
                    this.trackChannelVol[ch] = d2;
                    const effectiveVol = Math.max(
                        0,
                        Math.min(127, Math.round((d2 * this.userChannelVol[ch]) / 100))
                    );
                    this.module._awe32_control_change(ch, 7, effectiveVol);
                } else if (d1 === 10) {
                    this.trackPan[ch] = d2;
                    const effectivePan = Math.max(
                        0,
                        Math.min(127, d2 + this.userPanOffset[ch])
                    );
                    this.module._awe32_control_change(ch, 10, effectivePan);
                } else {
                    this.module._awe32_control_change(ch, d1, d2);
                }
                break;
            case 0xc0:
                this.channelPrograms[ch] = d1 & 0x7f;
                this.module._awe32_program_change(ch, d1);
                break;
            case 0xd0:
                this.module._awe32_channel_pressure(ch, d1);
                break;
            case 0xe0: {
                const bend14 = (d1 & 0x7f) | ((d2 & 0x7f) << 7);
                this.module._awe32_pitch_bend(ch, bend14 - 8192);
                break;
            }
            default:
                break;
        }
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

        let framesProcessed = 0;
        while (framesProcessed < frameCount) {
            const currentTimeSec = (this.renderedFrames + framesProcessed) / this.emuSampleRate;

            while (
                this.eventIndex < this.events.length &&
                this.events[this.eventIndex].time <= currentTimeSec
            ) {
                this.dispatchMidi(this.events[this.eventIndex].raw);
                this.eventIndex++;
            }

            if (
                this.loopSingleTrack &&
                this.events.length > 0 &&
                this.eventIndex >= this.events.length &&
                this.durationSeconds > 0 &&
                currentTimeSec >= this.durationSeconds
            ) {
                this.hardResetSynth();
                this.renderedFrames = -framesProcessed;
                this.eventIndex = 0;
                this.hasNotifiedEnded = false;
                continue;
            }

            let framesToRender = frameCount - framesProcessed;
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

            const ptr = this.module._awe32_render_float(framesToRender);
            if (!ptr) break;

            const heapF32 = this.module.HEAPF32;
            const baseIndex = ptr >> 2;
            for (let i = 0; i < framesToRender; i++) {
                outputL[framesProcessed + i] = heapF32[baseIndex + i * 2];
                if (output[1]) outputR[framesProcessed + i] = heapF32[baseIndex + i * 2 + 1];
            }

            framesProcessed += framesToRender;
        }

        for (let i = framesProcessed; i < frameCount; i++) {
            outputL[i] = 0;
            if (output[1]) outputR[i] = 0;
        }

        this.renderedFrames += framesProcessed;

        this.framesSinceLastClockSync += framesProcessed;
        if (this.framesSinceLastClockSync >= Math.round(this.emuSampleRate / 20)) {
            this.framesSinceLastClockSync = 0;
            const effectivePans = new Array(16);
            for (let ch = 0; ch < 16; ch++) {
                effectivePans[ch] = Math.max(0, Math.min(127, this.trackPan[ch] + this.userPanOffset[ch]));
            }
            this.port.postMessage({
                type: 'CLOCK',
                currentTimeSeconds: this.renderedFrames / this.emuSampleRate,
                peaks: Array.from(this.channelPeaks),
                programs: Array.from(this.channelPrograms),
                pans: effectivePans,
                activeChannels: Array.from(this.activeChannels, v => v === 1)
            });
            for (let ch = 0; ch < 16; ch++) {
                this.channelPeaks[ch] *= 0.82;
                if (this.channelPeaks[ch] < 0.01) {
                    this.channelPeaks[ch] = 0;
                }
            }
        }

        if (
            !this.loopSingleTrack &&
            this.events.length > 0 &&
            this.eventIndex >= this.events.length &&
            !this.hasNotifiedEnded &&
            this.renderedFrames / this.emuSampleRate >= this.durationSeconds + 1.5
        ) {
            this.hasNotifiedEnded = true;
            this.hardResetSynth();
            this.port.postMessage({ type: 'ENDED' });
        }

        return true;
    }
}

registerProcessor('awe32-worklet-processor', AWE32WorkletProcessor);