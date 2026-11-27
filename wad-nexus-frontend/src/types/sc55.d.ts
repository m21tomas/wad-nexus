// src/types/sc55.d.ts

export interface SC55Module {
  // Emscripten memory heaps and allocators
  HEAPU8: Uint8Array;
  HEAPF32: Float32Array;
  HEAPU32: Uint32Array;
  _malloc(size: number): number;
  _free(ptr: number): number;

  // Exported C functions from sc55_bridge.cpp (with Emscripten underscore prefix)
  _sc55_init_emulator(): number;
  _sc55_load_rom_data(location_index: number, data_ptr: number, size: number): number;
  _sc55_identify_rom_buffer(data_ptr: number, size: number): number;
  _sc55_finalize_roms(romset_type_val: number): number;
  _sc55_send_midi_bytes(data_ptr: number, size: number): void;
  _sc55_send_midi_byte(byte: number): void;
  _sc55_system_reset(reset_type: number): void;
  _sc55_render_samples(output_ptr: number, stereo_frames: number): number;
  _sc55_get_lcd_pixel_buffer(): number;
  _sc55_press_button(button_id: number): void;
  _sc55_release_button(button_id: number): void;
  _sc55_destroy(): void;
}

export type SC55ModuleFactory = (moduleOverrides?: Record<string, unknown>) => Promise<SC55Module>;