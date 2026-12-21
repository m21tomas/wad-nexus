# Third-Party Licenses & Attributions

**WadNexus** incorporates and builds upon several open-source retro audio synthesis engines. All third-party components remain under their respective original licenses and copyrights.

---

## 1. Nuked-SC55 (Roland SC-55 Series Emulator)
- **Authors:** Alexey Khokholov (nukeykt), JC Moyer (library fork)
- **License:** GNU General Public License v2.0 or later (GPL-2.0-or-later)
- **Upstream Repositories:**
  - https://github.com/nukeykt/Nuked-SC55
  - https://github.com/jcmoyer/Nuked-SC55
- **WASM Build & Source Note:** Compiled to WebAssembly (`sc55_engine.wasm`) via Emscripten from `jcmoyer/Nuked-SC55` (commit `66d12727cc43000d38094aaf2f76dc30cc93f448`) with C/C++ wrapper bindings for `AudioWorklet` sample rendering and LCD readout. Bridge source, `CMakeLists.txt` patch, and build instructions are provided in [`wasm-bridges/sc55/`](wasm-bridges/README.md#1-roland-sc-55-sc55).

## 2. Munt (`mt32emu` — Roland MT-32 / CM-32L Emulator)
- **Author:** Sergii Pylypenko (sergm) & Munt Contributors
- **License:** GNU Lesser General Public License v2.1 (LGPL-2.1)
- **Upstream Repositories:**
  - https://github.com/munt/munt
  - https://github.com/joncampbell123/dosbox-x (`src/libs/mt32`)
- **WASM Build & Source Note:** Compiled to WebAssembly (`mt32emu.wasm`) via Emscripten using `libmt32emu` v2.8.0 sourced from `joncampbell123/dosbox-x` (`src/libs/mt32`). The exact `mt32emu` v2.8.0 source snapshot, C++ bridge, and build script are included in [`wasm-bridges/mt32/`](wasm-bridges/README.md#2-roland-mt-32--cm-32l-mt32).

## 3. AWE32Emu & 86Box EMU8000 Core (Sound Blaster AWE32 Emulator)
- **Authors:** Tomáš Veselý (`turican0`), 86Box Contributors (`snd_emu8k.c`)
- **License:** GNU General Public License v2.0 or later (GPL-2.0-or-later) for the included 86Box EMU8000 synthesis core (driver-layer license upstream marked as TBD; compiled derivative binary distributed under GPL-3.0 terms alongside WadNexus)
- **Upstream Repositories:**
  - https://github.com/turican0/AWE32Emu
  - https://github.com/86Box/86Box
- **WASM Build & Source Note:** Compiled to WebAssembly (`awe32emu.wasm`) via Emscripten from `turican0/AWE32Emu` (commit `01e49de653a0db830820994fe5b01d4ca7426657`, including the 86Box `snd_emu8k.c` EMU8000 core) with C++ bridge bindings for real-time `AudioWorklet` rendering, DSP effect control, and SoundFont/driver bank loading. Bridge source and build script are provided in [`wasm-bridges/awe32/`](wasm-bridges/README.md#3-sound-blaster-awe32-awe32).

## 4. libADLMIDI (OPL3 FM Synthesizer)
- **Author:** Vitaly Novichkov (Wohlstand) & Contributors
- **License:** GNU General Public License v3.0 (GPL-3.0)
- **JS/WASM Package:** `libadlmidi-js`
- **Upstream Repository:** https://github.com/Wohlstand/libADLMIDI

## 5. AdPlug & webAdPlug (AdLib / OPL2 / OPL3 Sound Player Library)
- **Upstream Authors:** Simon Peter, Riven the Mage, and AdPlug Contributors
- **WebAssembly / WebAudio Port Author:** Jürgen Wothke (`webAdPlug`)
- **License:** GNU Lesser General Public License v2.1 (LGPL-2.1)
- **Upstream Repositories & Port:**
  - https://github.com/adplug/adplug
  - https://bitbucket.org/wothke/adplug/src/master/
  - https://www.wothke.ch/webAdPlug/
- **WASM Build & Source Note:** Uses the Emscripten WebAssembly build and JavaScript WebAudio adapter layer created by Jürgen Wothke (`webAdPlug`).

---

## Note on Firmware ROM Images & SoundFonts
WadNexus does **not** include, host, or distribute any copyrighted Roland firmware ROM files (`SC-55`, `SC-155`, `MT-32`, `CM-32L`) or Creative Sound Blaster AWE32 ROM/driver/SoundFont assets (`awe32.raw`, `SYNTHGM.SBK`, `SBAWE32.MDI`, `.SF2` banks). Users must supply their own legally obtained files, which are stored locally in the user's browser (`IndexedDB`) and processed strictly client-side.