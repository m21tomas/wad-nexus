import { createContext } from 'react';
import type { AdlMidi } from '../types/adlmidi';

export type EngineType = 'midi' | 'juergen' | 'vgm' | 'mt32' | 'sc55' | 'awe32' | null;
export type ProfileType = 'nuked' | 'dosbox' | 'light' | 'full';

export interface MetaInfo {
    title: string;
    author: string;
    format?: string;
    bpm?: number;
}

export interface PlaybackState {
    activeEngine: EngineType;
    isPlaying: boolean;
    isPaused: boolean;
    currentTime: number; // in seconds
    duration: number;    // in milliseconds
    volume: number;      // from 0 to 1
    metaInfo: MetaInfo;
}

export interface Track {
    id: string;
    url: string;
    title: string;
    composer: string;
}

export interface EngineSwitchHandoff {
    seekSeconds: number;
    autoPlay: boolean;
}

export interface AudioPlayerContextType {
    audioContext: AudioContext | null;
    adlMidiInstance: AdlMidi | null;
    juergenInstance: unknown | null;
    isReady: boolean;
    activeProfile: ProfileType;
    selectedBankId: number;
    setSelectedBankId: (bankId: number) => void;
    playbackState: PlaybackState;
    initAdlMidiEngine: (profile?: ProfileType) => Promise<AdlMidi | null>;
    registerJuergenPlayer: (instance: unknown) => void;
    stopAllAudio: (source?: 'midi' | 'juergen' | 'vgm' | 'mt32' | 'sc55' | 'awe32') => void;
    setPlaybackState: React.Dispatch<React.SetStateAction<PlaybackState>>;
    updateVolume: (newVolume: number) => void;
    selectedTrack: Track;
    setSelectedTrack: (track: Track) => void;
    forcedPlay: boolean;
    setForcedPlay: (forced: boolean) => void;
    engineHandoff: EngineSwitchHandoff | null;
    setEngineHandoff: (handoff: EngineSwitchHandoff | null) => void;
    repeatMode: boolean;
    setRepeatMode: (enabled: boolean) => void;
    playAllMode: boolean;
    setPlayAllMode: (enabled: boolean) => void;
    registerOnTrackEnded: (handler: (() => void) | null) => void;
    notifyTrackEnded: () => void;
    registerOnPreviousTrack: (handler: (() => void) | null) => void;
    notifyPreviousTrack: () => void;
    registerOnNextTrack: (handler: (() => void) | null) => void;
    notifyNextTrack: () => void;
    stereoTapNode: AudioNode | null;
    registerStereoTap: (node: AudioNode | null) => void;
}

export const AudioPlayerContext = createContext<AudioPlayerContextType | null>(null);