// src/types/adlmidi.d.ts

export declare enum Emulator {
    NUKED = 0,
    DOSBOX = 2,
    OPAL = 3,
    JAVA = 4,
    ESFMU = 5,
    YMFM_OPL2 = 6,
    YMFM_OPL3 = 7
}

export const NUKED_18 = Emulator.NUKED;

// Pataisyta pagal JS failo komentarus (OFF = 2, SOLO = 3)
export declare enum TrackOption {
    OFF = 2,
    ON = 1,
    SOLO = 3
}

export const enum VolumeModel {
    AUTO = 0,
    GENERIC = 1,
    NATIVE_OPL3 = 2,
    CMF = NATIVE_OPL3,
    DMX = 3,
    APOGEE = 4,
    WIN9X = 5,
    DMX_FIXED = 6,
    APOGEE_FIXED = 7,
    AIL = 8,
    WIN9X_GENERIC_FM = 9,
    HMI = 10,
    HMI_OLD = 11,
    MS_ADLIB = 12,
    IMF_CREATOR = 13,
    OCONNELL = 14
}

export type BankId = {
    percussive: boolean;
    msb: number;
    lsb: number;
};

export type Operator = {
    am: boolean;
    vibrato: boolean;
    sustaining: boolean;
    ksr: boolean;
    freqMult: number;
    keyScaleLevel: number;
    totalLevel: number;
    attack: number;
    decay: number;
    sustain: number;
    release: number;
    waveform: number;
};

export type Instrument = {
    is4op: boolean;
    isPseudo4op: boolean;
    isBlank: boolean;
    isRhythmModeCar: boolean;
    isRhythmModeMod: boolean;
    feedback1: number;
    connection1: number;
    feedback2: number;
    connection2: number;
    noteOffset1: number;
    noteOffset2: number;
    velocityOffset: number;
    secondVoiceDetune: number;
    percussionNote: number;
    delayOnMs: number;
    delayOffMs: number;
    operators: [Operator, Operator, Operator, Operator];
};

export type ConfigureSettings = {
    numChips?: number;
    numFourOpChannels?: number;
    bank?: number;
    softPan?: boolean;
    deepVibrato?: boolean;
    deepTremolo?: boolean;
};

export type PlaybackState = {
    position: number;
    duration: number;
    atEnd: boolean;
    playMode: string;
};

export declare class AdlMidi {
    constructor(context?: AudioContext);
    ctx: AudioContext | null;
    node: AudioWorkletNode | null;

    get audioContext(): AudioContext | null;
    get ready(): boolean;

    // Pataisyti parametrai – processorUrl gali būti nebūtinas, jei naudojami profiliniai sub-moduliai
    init(processorUrl?: string, wasmUrl?: string | null, defaultSettings?: ConfigureSettings): Promise<void>;
    
    noteOn(channel: number, note: number, velocity: number): void;
    noteOff(channel: number, note: number): void;
    pitchBend(channel: number, value: number): void;
    controlChange(channel: number, controller: number, value: number): void;
    programChange(channel: number, program: number): void;
    noteAfterTouch(channel: number, note: number, pressure: number): void;
    channelAfterTouch(channel: number, pressure: number): void;
    bankChange(channel: number, bank: number): void;
    bankChangeMSB(channel: number, msb: number): void;
    bankChangeLSB(channel: number, lsb: number): void;
    resetState(): void;
    panic(): void;

    rawOPL3(chipId: number, reg: number, value: number): void;
    reserveChipChannels(chipId: number, channelMask: number): Promise<void>;
    getReservedChipChannels(chipId: number): Promise<number>;

    configure(settings: ConfigureSettings): Promise<void>;
    loadBankData(arrayBuffer: ArrayBuffer): Promise<void>;
    setBank(bank: number): Promise<void>;
    getInstrument(bankId?: BankId, programNumber?: number): Promise<Instrument>;
    setInstrument(bankId: BankId | undefined, programNumber: number, instrument: Instrument): Promise<void>;
    setNumChips(chips: number): void;
    setNumFourOpChannels(channels: number): void;
    getNumFourOpChannels(): Promise<number>;
    getNumFourOpChannelsObtained(): Promise<number>;
    setScaleModulators(enabled: boolean): void;
    setFullRangeBrightness(enabled: boolean): void;
    setAutoArpeggio(enabled: boolean): void;
    getAutoArpeggio(): Promise<boolean>;
    setChannelAllocMode(mode: number): void;
    getChannelAllocMode(): Promise<number>;
    setVolumeRangeModel(model: number): void;
    setSoftPanEnabled(enabled: boolean): void;
    setDeepVibrato(enabled: boolean): void;
    getDeepVibrato(): Promise<boolean>;
    setDeepTremolo(enabled: boolean): void;
    getDeepTremolo(): Promise<boolean>;
    setRunAtPcmRate(enabled: boolean): void;
    switchEmulator(emulator: number): Promise<void>;
    getEmulatorName(): Promise<string>;
    getErrorInfo(): Promise<string>;
    getLibraryVersion(): Promise<string>;
    getVersion(): Promise<{ major: number; minor: number; patch: number }>;
    getNumChips(): Promise<number>;
    getNumChipsObtained(): Promise<number>;
    getVolumeRangeModel(): Promise<number>;
    getEmbeddedBanks(): Promise<{ id: number; name: string }[]>;
    reserveBanks(count: number): Promise<void>;
    getBankId(bankId: BankId): Promise<{ percussive: number; msb: number; lsb: number } | null>;
    removeBank(bankId: BankId): Promise<void>;
    loadEmbeddedBank(bankId: BankId, num: number): Promise<void>;
    systemExclusive(data: Uint8Array | ArrayBuffer): Promise<void>;
    describeChannels(): Promise<{ text: string; attr: Uint8Array }>;
    reset(): void;

    loadMidi(arrayBuffer: ArrayBuffer): Promise<{ duration: number }>;
    getMusicTitle(): Promise<string>;
    getMusicCopyright(): Promise<string>;
    getTrackTitleCount(): Promise<number>;
    getTrackTitle(index: number): Promise<string>;
    getMarkerCount(): Promise<number>;
    play(): void;
    stop(): void;
    seek(seconds: number): void;
    setLoopEnabled(enabled: boolean): void;
    setLoopCount(count: number): void;
    setLoopHooksOnly(enabled: boolean): void;
    getLoopStartTime(): Promise<number>;
    getLoopEndTime(): Promise<number>;
    selectSongNum(num: number): void;
    getSongsCount(): Promise<number>;
    getTrackCount(): Promise<number>;
    setTrackOptions(track: number, options: number): Promise<void>;
    setChannelEnabled(channel: number, enabled: boolean): Promise<void>;
    setTempo(tempo: number): void;
    getPlaybackState(): Promise<PlaybackState>;
    onPlaybackState(handler: (state: PlaybackState) => void): () => void;
    onPlaybackEnded(handler: () => void): () => void;
    close(): void;
    suspend(): Promise<void>;
    resume(): Promise<void>;
}

export default AdlMidi;

declare module 'libadlmidi-js' {
    export { AdlMidi, Emulator, TrackOption, VolumeModel };
}

declare module 'libadlmidi-js/nuked' {
    export { AdlMidi, Emulator, TrackOption, VolumeModel };
}

declare module 'libadlmidi-js/dosbox' {
    export { AdlMidi, Emulator, TrackOption, VolumeModel };
}

declare module 'libadlmidi-js/light' {
    export { AdlMidi, Emulator, TrackOption, VolumeModel };
}

declare module 'libadlmidi-js/full' {
    export { AdlMidi, Emulator, TrackOption, VolumeModel };
}