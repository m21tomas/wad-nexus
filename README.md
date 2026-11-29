# WadNexus

**WadNexus** is a retro DOS & classic game music web platform powered by cycle-accurate **WebAssembly** audio synthesizers and a **DOS / Doom**-inspired interface. It combines authentic 1990s PC sound hardware emulation in the browser with a foundational **Spring Boot** backend for community articles, comments, and retro file archiving.

**Live Demo:** https://wad-nexus.onrender.com/ *(hosted on Render — free tier instance may take ~30s to wake up on first visit)*

---

## Key Features

### Multi-Engine WebAssembly Audio Player (`wad-nexus-frontend`)
* **Four Real-Time Hardware Emulators:**
  * **Roland SC-55 (`Nuked-SC55` WASM):** Cycle-accurate GS MIDI synthesis supporting both original **SC-55 v1.21 (MK1 @ 32,000 Hz)** and **SC-55mkII (MK2 @ 33,075 Hz)** ROM sets, complete with an interactive `741×268` front-panel LCD display, working hardware panel buttons, and sample-accurate zero-gap looping.
  * **Roland MT-32 (`Munt` WASM):** Classic Linear Arithmetic (LA) synthesis for late-1980s and early-1990s DOS games, featuring an emulated 20-character LCD screen.
  * **OPL3 FM Synthesis (`libADLMIDI` WASM):** Switchable OPL3 emulator cores (**Nuked OPL3**, **DOSBox OPL3**, **Light**, **Full**) with embedded FM instrument banks (including Bobby Prince's *DMX Doom* bank) and seamless single-track looping.
  * **AdLib / Chiptune (`webAdPlug` WASM / WoodyOPL):** Plays `.vgm`, `.vgz`, `.dro`, `.d00`, and other classic AdLib/OPL formats, with native loop support specifically tailored for `.vgm` / `.vgz` tracks.
* **Seamless MIDI Engine Handoff:** Switch live between **libADLMIDI (OPL3)**, **Roland MT-32**, and **Roland SC-55** mid-track while preserving playback position and play/pause state.
* **4-State DOS Playback Matrix:** Granular `[ ] REPEAT` and `[ ] ALL` controls supporting single-track looping, continuous playlist playback, and stop-at-end behavior.
* **Client-Side ROM Storage (`IndexedDB`):** Drag-and-drop ROM loaders (`MT32RomDropzone` and `SC55RomDropzone`) validate and cache user-supplied Roland ROM binaries locally in the browser.
* **Curated *Doom* Playlists & Interactive Sprites:** Built-in playlists for *Doom*, *Doom II*, and *Final Doom*, accompanied by an interactive *Arch-vile* bestiary component with original sound effects and *Doom Marine* HUD status sprites.

### Community & Archive API (`wad-nexus-backend`)
> **Development Status:** The backend module is currently in its foundational MVP stage — core JPA entities, repositories, and REST controllers are implemented and will be wired to the frontend in upcoming milestones.

* **Articles & Comments (`/api/articles`, `/api/comments`):** Create and query categorized articles (`ArticleType`) and attach user comments.
* **Retro File Archive (`/api/files`):** Upload (`multipart/form-data` via `/api/files/upload`) and filter retro game files (`RetroFile`).
* **Users & Chat (`/api/users`, `ChatMessage`):** User registration (`/api/users/register`) and foundational persistence models for community chat.

---

## Supported Audio Engines & Formats

| Engine | Backend Core | Synthesis Type | Supported Formats | ROM Requirement |
| :--- | :--- | :--- | :--- | :--- |
| **Roland SC-55** | `Nuked-SC55` (WASM) | GS Wavetable / PCM | `.mid`, `.midi` | User-supplied SC-55 MK1 or MK2 ROMs (`IndexedDB`) |
| **Roland MT-32** | `Munt` (WASM) | LA (Linear Arithmetic) | `.mid`, `.midi` | User-supplied `MT32_CONTROL` & `MT32_PCM` ROMs (`IndexedDB`) |
| **libADLMIDI** | `libADLMIDI` (WASM) | Yamaha YMF262 (OPL3 FM) | `.mid`, `.midi` | None (embedded FM banks included) |
| **webAdPlug** | `AdPlug` / `WoodyOPL` (WASM) | OPL2 / OPL3 Hardware Emulation | `.vgm`, `.vgz`, `.dro`, `.d00` | None |

---

## Repository Structure

```text
WadNexus/
├── wad-nexus-frontend/          # React + TypeScript + Vite SPA & WASM audio engines
│   ├── public/
│   │   ├── adplug/              # webAdPlug WASM binary & ScriptProcessor glue
│   │   ├── mt32/                # Munt MT-32 WASM emulator
│   │   ├── sc55/                # Nuked-SC55 WASM emulator
│   │   └── sprites/             # Doom Arch-vile & Marine HUD sprites/sounds
│   └── src/
│       ├── Bestiary/            # Interactive Arch-vile AI & sound logic
│       ├── components/          # DOS-styled players, LCDs, ROM dropzones, controls
│       ├── context/             # Global playback state & engine synchronization
│       ├── data/                # Curated Doom / Doom II / Final Doom playlists
│       └── services/            # SC-55/MT-32 sequencers, IndexedDB ROM storage
└── wad-nexus-backend/           # Java 17 + Spring Boot 3.2.5 REST API
    └── src/main/java/com/wadnexus/
        ├── article/             # Articles & comments controllers, services, DTOs
        ├── chat/                # Chat message persistence model
        ├── config/              # Web / CORS configuration
        ├── file/                # Multipart retro file upload & catalog API
        └── user/                # User registration & profile models
```

---

## Tech Stack

* **Frontend:** React, TypeScript, Vite, Web Audio API, WebAssembly (Emscripten), `@tonejs/midi`, `libadlmidi-js`, IndexedDB
* **Backend:** Java 17, Spring Boot 3.2.5, Spring Web, Spring Data JPA, PostgreSQL, Maven

---

## Getting Started

### 1. Frontend (`wad-nexus-frontend`)

```bash
cd wad-nexus-frontend
npm install
npm run dev
```

Open the local Vite URL (typically `http://localhost:5173`) in your browser.

### 2. Backend (`wad-nexus-backend`)

Ensure **Java 17+**, **Maven**, and a running **PostgreSQL** instance are available, then configure your database credentials in `wad-nexus-backend/src/main/resources/application.properties` and start the server:

```bash
cd wad-nexus-backend
mvn spring-boot:run
```

---

## Legal Notice Regarding Roland ROMs

This repository **does not include** any copyrighted Roland MT-32 or Roland SC-55 firmware/wave ROM files. To use the **Roland MT-32** or **Roland SC-55** synthesizers, drag and drop your legally obtained ROM binaries directly into the player's ROM dropzone UI — they are stored strictly inside your local browser's `IndexedDB` and are never uploaded to any server.