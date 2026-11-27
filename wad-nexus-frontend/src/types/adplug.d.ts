declare global {
  interface AdPlugSongInfo {
    title: string;
    author: string;
    desc: string;
    player: string;
    speed: number;
    tracks: number;
    instruments: string;
  }

  interface AdPlugOptions {
    endless?: boolean;
    loops?: number;
    track?: number;
  }

  class AdPlugBackendAdapter {
    constructor();
    loadMusicData(
      sampleRate: number,
      path: string,
      filename: string,
      data: Uint8Array,
      options: AdPlugOptions
    ): number;
    animateBuffer(leftBuffer: Float32Array, rightBuffer: Float32Array, numSamples: number, format: number): void;
    close(): void;
    getSongInfoMeta(): AdPlugSongInfo;
    updateSongInfo(filename: string): void;
  }

  interface JuergenPlayerInstance {
    _backendAdapter: AdPlugBackendAdapter;
    _ctx?: AudioContext; // Oficialiai pridedame audio kontekstą, kurį naudoja Jurgenas
    play(): void;
    pause(): void;
    resume(): void;
    isPaused(): boolean;
    //setFileData(data: Uint8Array, path: string, filename: string): void;
    setFileData(filename: string, data: Uint8Array): void;
    getAudioContext(): AudioContext;
    loadMusicFromURL(
      url: string,
      options: AdPlugOptions,
      onCompletion: unknown,
      onFail: (filename: string) => void,
      onProgress: unknown,
      onTrackReadyToPlay: (filename: string) => void
    ): void;
    getMaxPlaybackPosition(): number; 
    getPlaybackPosition(): number; 
    seekPlaybackPosition(ms: number): void; 
    getVolume(): number;
    setVolume(volume: number): void;
  }

  interface AdPlugWasmModule extends Record<string, unknown> {
    _assertSyncNodeReadiness?: () => void;
  }

  interface Window {
    spp_backend_state_ADPLUG: {
      locateFile: (path: string, scriptDirectory?: string) => string;
      notReady: boolean;
      adapterCallback: () => void;
      onRuntimeInitialized?: () => void;
    };
    WASM_SEARCH_PATH?: string;

    backend_AdPlug: AdPlugWasmModule;

    ScriptNodePlayer: {
      initialize(
        backend: Record<string, unknown>,
        doOnTrackEnd: (() => void) | null,
        requiredFiles: string[],
        spectrumEnabled: boolean,
        externalTicker?: unknown
      ): Promise<string>;

      playSong(
        backend: AdPlugWasmModule,
        url: string,
        options: AdPlugOptions,
        doOnTrackEnd?: (() => void) | null,
        spectrumEnabled?: boolean,
        externalTicker?: unknown,
        onProgress?: unknown
      ): Promise<void>;

      getInstance(): JuergenPlayerInstance | null;
      
      // NAUJI METODAI IŠ TAVO KONSOLĖS LOGO:
      _setGlobalWebAudioCtx(): void;
      
      createInstance(
        backendAdapter: AdPlugBackendAdapter,
        basePath: string,
        requiredFiles: string[],
        spectrumEnabled: boolean,
        onPlayerReady: () => void,
        onTrackReadyToPlay: (filename: string) => void,
        onTrackEnd: () => void,
        doOnUpdate: unknown,
        externalTicker: unknown,
        bufferSize: number
      ): JuergenPlayerInstance;
      getWebAudioContext(): AudioContext;
    };
  }
}

export { };