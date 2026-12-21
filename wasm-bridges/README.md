# WadNexus WebAssembly Bridges

This directory contains the C/C++ WebAssembly bridge sources, patches, and build scripts used to compile the custom WASM synthesizer modules shipped in `wad-nexus-frontend/public/`.

## Directory Structure

```text
wasm-bridges/
├── README.md
├── sc55/
│   ├── sc55_bridge.cpp
│   └── cmakelists-wasm.patch
├── mt32/
│   ├── mt32/                  # libmt32emu v2.8.0 snapshot (from dosbox-x src/libs/mt32)
│   ├── mt32_wasm_bridge.cpp
│   ├── config.h
│   ├── sources.rsp
│   └── build.ps1
└── awe32/
    ├── AWE32Emu_wasm_bridge_v4.cpp
    └── build.ps1
```

## Build Toolchain

- **Emscripten:** `5.0.2` (`dc80f645ee70178c11666de0c3860d9e064d50e4`) — verified active environment used for the SC-55 rebuild; activate via `emsdk_env.ps1` (Windows) or `source emsdk_env.sh` (Linux/macOS) before building.
- **CMake:** `3.23+` and **Ninja** (required for `sc55`).

> Note: No copyrighted firmware ROMs, driver banks, or SoundFonts are included here or required at compile time.

---

## 1. Roland SC-55 (`sc55/`)

- **Upstream Repository:** https://github.com/jcmoyer/Nuked-SC55 (original project: https://github.com/nukeykt/Nuked-SC55)
- **Upstream Commit:** `66d12727cc43000d38094aaf2f76dc30cc93f448`
- **License:** GPL-2.0-or-later
- **Outputs:** `wad-nexus-frontend/public/sc55/sc55_engine.js`, `sc55_engine.wasm`

### Build Steps

1. Clone `jcmoyer/Nuked-SC55` and check out commit `66d12727cc43000d38094aaf2f76dc30cc93f448`.
2. Copy `wasm-bridges/sc55/sc55_bridge.cpp` into `src/sc55_bridge.cpp`.
3. Apply `CMakeLists.txt` patch from the repository root:
   ```powershell
   git apply <path-to-WadNexus>/wasm-bridges/sc55/cmakelists-wasm.patch
   ```
4. With Emscripten activated and `ninja` available on `PATH`, configure and build only the WASM target:
   ```powershell
   emcmake cmake -B build -DCMAKE_BUILD_TYPE=Release -G Ninja
   cmake --build build --target nuked-sc55-wasm --config Release -j
   ```
5. Copy `build/sc55_engine.js` and `build/sc55_engine.wasm` into `wad-nexus-frontend/public/sc55/`.

*(The patch adds the `nuked-sc55-wasm` target and exports `_malloc`, `_free`, `_sc55_init_emulator`, `_sc55_load_rom_data`, `_sc55_identify_rom_buffer`, `_sc55_finalize_roms`, `_sc55_send_midi_bytes`, `_sc55_send_midi_byte`, `_sc55_system_reset`, `_sc55_render_samples`, `_sc55_get_lcd_pixel_buffer`, `_sc55_get_lcd_data`, `_sc55_press_button`, `_sc55_release_button`, and `_sc55_destroy`.)*

---

## 2. Roland MT-32 / CM-32L (`mt32/`)

- **Original Upstream:** https://github.com/munt/munt (`libmt32emu` v2.8.0)
- **Snapshot Source:** Copied from https://github.com/joncampbell123/dosbox-x (`src/libs/mt32`, pre-2.8.6 snapshot). Because upstream `dosbox-x` has since updated `mt32emu` to a newer version, the exact `2.8.0` source tree used for this build is vendored verbatim in `wasm-bridges/mt32/mt32/` (including `sha1/license.txt`).
- **License:** LGPL-2.1 (see upstream and embedded license notices)
- **Outputs:** `wad-nexus-frontend/public/mt32/mt32emu.js`, `mt32emu.wasm`

### Build Steps

1. Activate Emscripten (`emsdk_env.ps1`).
2. From `wasm-bridges/mt32/`, run:
   ```powershell
   .\build.ps1
   ```
3. Copy the generated `mt32emu.js` and `mt32emu.wasm` into `wad-nexus-frontend/public/mt32/` (and remove the temporary copies from `wasm-bridges/mt32/` before committing).

*(`sources.rsp` lists the compiled translation units, and `config.h` is intentionally empty. Bridge exports marked with `EMSCRIPTEN_KEEPALIVE` include `_mt32_identify_rom_buffer`, `_mt32_init`, `_mt32_load_roms`, `_mt32_send_midi`, `_mt32_send_sysex`, `_mt32_render_audio`, and `_mt32_free`, alongside `_malloc` and `_free`.)*

---

## 3. Sound Blaster AWE32 (`awe32/`)

- **Upstream Repository:** https://github.com/turican0/AWE32Emu (incorporating 86Box `snd_emu8k.c` under `-DAWE32EMU_WITH_86BOX`)
- **Upstream Commit:** `01e49de653a0db830820994fe5b01d4ca7426657`
- **No upstream patches required** — only `AWE32Emu_wasm_bridge_v4.cpp` is added.
- **Outputs:** `wad-nexus-frontend/public/awe32/awe32emu.js`, `awe32emu.wasm`

### Build Steps

1. Clone `turican0/AWE32Emu` and check out commit `01e49de653a0db830820994fe5b01d4ca7426657`.
2. Copy `wasm-bridges/awe32/AWE32Emu_wasm_bridge_v4.cpp` into `AWE32Emu/src/`.
3. With Emscripten activated, run `wasm-bridges/awe32/build.ps1` from the root of the `AWE32Emu` checkout (it compiles `snd_emu8k.c` with `emcc` and links the C++ sources + bridge with `em++`).
4. Copy the generated `awe32emu.js` and `awe32emu.wasm` into `wad-nexus-frontend/public/awe32/`.

---

## Other Audio Engines (No Custom Bridge)

- **`libADLMIDI` (OPL3):** Installed via npm (`libadlmidi-js`).
- **`AdPlug` / `webAdPlug`:** Uses prebuilt WebAssembly/JS files (`adplug.wasm`, `backend_adplug.js`, `scriptprocessor_player.js`) from Jürgen Wothke (`https://www.wothke.ch/webAdPlug/`, source at `https://bitbucket.org/wothke/adplug/src/master/`).

## Maintenance Rule

Whenever a bridge or its build configuration is modified and rebuilt, commit the updated bridge source/patch/build script together with the regenerated `.js` and `.wasm` files in the same commit. Update upstream commit hashes or the Emscripten version above if changed.