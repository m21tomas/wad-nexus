export interface MT32Module extends EmscriptenModule {
    cwrap: typeof cwrap;
    ccall: typeof ccall;
    
    HEAPU8: Uint8Array;
    HEAPF32: Float32Array;

    _malloc(size: number): number;
    _free(ptr: number): void;

    // mt32_wasm_bridge.cpp exported C functions
    _mt32_identify_rom_buffer(dataPtr: number, len: number): number;
    _mt32_init(sampleRate: number): number;
    _mt32_load_roms(ctrlPtr: number, ctrlLen: number, pcmPtr: number, pcmLen: number): number;
    _mt32_send_midi(msg: number): void;
    _mt32_send_sysex(dataPtr: number, len: number): void;
    _mt32_render_audio(outLPtr: number, outRPtr: number, frames: number): void;

    onRuntimeInitialized?: () => void;
}

declare global {
    interface Window {
        Module?: Partial<MT32Module>;
        mt32Module?: Partial<MT32Module>;
    }
}