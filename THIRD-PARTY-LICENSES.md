# Third-Party Licenses & Attributions

**WadNexus** incorporates and builds upon several open-source retro audio synthesis engines. All third-party components remain under their respective original licenses and copyrights.

---

## 1. Nuked-SC55 (Roland SC-55 Series Emulator)
- **Authors:** Alexey Khokholov (nukeykt), JC Moyer (library fork)
- **License:** GNU General Public License v2.0 (GPL-2.0)
- **Upstream Repositories:**
  - https://github.com/nukeykt/Nuked-SC55
  - https://github.com/jcmoyer/Nuked-SC55
- **WASM Build & Source Note:** Compiled to WebAssembly (`sc55.wasm`) via Emscripten (`emcc`) from the `jcmoyer/Nuked-SC55` C/C++ codebase with thin C wrapper bindings for `AudioWorklet` sample rendering and LCD framebuffer readout. Full C/C++ source code is available at the upstream repositories linked above.

## 2. Munt (`mt32emu` — Roland MT-32 / CM-32L Emulator)
- **Author:** Sergii Pylypenko (sergm) & Munt Contributors
- **License:** GNU Lesser General Public License v2.1 (LGPL-2.1)
- **Upstream Repository:** https://github.com/munt/munt

## 3. libADLMIDI (OPL3 FM Synthesizer)
- **Author:** Vitaly Novichkov (Wohlstand) & Contributors
- **License:** GNU General Public License v3.0 (GPL-3.0)
- **JS/WASM Package:** `libadlmidi-js`
- **Upstream Repository:** https://github.com/Wohlstand/libADLMIDI

## 4. AdPlug (AdLib / OPL2 / OPL3 Sound Player Library)
- **Authors:** Simon Peter, Riven the Mage, and AdPlug Contributors
- **License:** GNU Lesser General Public License v2.1 (LGPL-2.1)
- **Upstream Repository:** https://github.com/adplug/adplug

---

## Note on Firmware ROM Images
WadNexus does **not** include, host, or distribute any copyrighted Roland firmware ROM files (`SC-55`, `SC-155`, `MT-32`, `CM-32L`). Users must supply their own legally obtained ROM images, which are stored locally in the user's browser (`IndexedDB`) and processed strictly client-side.