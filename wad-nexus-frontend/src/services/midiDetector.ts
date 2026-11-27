// src/services/midiDetector.ts

export type MidiPlaybackMode =
    | 'NATIVE MT-32 SYSEX'
    | 'GENERAL MIDI (GM)'
    | 'ROLAND GS'
    | 'YAMAHA XG'
    | 'GENERAL MIDI (MAPPED)';

/**
 * Analyzes the MIDI file buffer to identify the target synthesizer standard.
 */
export const detectMidiMode = (buffer: ArrayBuffer): MidiPlaybackMode => {
    const bytes = new Uint8Array(buffer);

    for (let i = 0; i < bytes.length - 5; i++) {
        // 1. Native Roland MT-32 check
        if (
            (bytes[i] === 0xf0 && bytes[i + 1] === 0x41 && bytes[i + 3] === 0x16) ||
            (bytes[i] === 0x41 && bytes[i + 2] === 0x16)
        ) {
            return 'NATIVE MT-32 SYSEX';
        }

        // 2. Roland GS Reset check (Device ID 0x10, Model 0x42)
        if (
            bytes[i] === 0x41 &&
            bytes[i + 2] === 0x42 &&
            bytes[i + 3] === 0x12
        ) {
            return 'ROLAND GS';
        }

        // 3. Yamaha XG System On check (Vendor ID 0x43, Model 0x4C)
        if (
            bytes[i] === 0x43 &&
            bytes[i + 2] === 0x4c
        ) {
            return 'YAMAHA XG';
        }

        // 4. Universal GM System On check (7E 7F 09 01)
        if (
            bytes[i] === 0x7e &&
            bytes[i + 2] === 0x09 &&
            bytes[i + 3] === 0x01
        ) {
            return 'GENERAL MIDI (GM)';
        }
    }

    // Default fallback for standard MIDI files playing via MT-32 emulation map
    return 'GENERAL MIDI (MAPPED)';
};