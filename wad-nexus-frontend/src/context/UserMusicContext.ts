import { createContext } from 'react';
import type { CatalogTrack, MusicFormat, PlaylistCollection } from '../data/musicCatalog';

export const MIDI_EXTENSIONS = new Set([
    'mid', 'midi', 'rmi', 'xmi', 'hmp', 'hmi', 'mds', 'mids', 'mus'
]);

export const ADPLUG_EXTENSIONS = new Set([
    'a2m', 'adl', 'agd', 'amd', 'bam', 'bmf', 'cff', 'cmf',
    'd00', 'dfm', 'dmo', 'dro', 'dtm', 'got', 'ha2', 'hsc',
    'hsp', 'hsq', 'imf', 'ims', 'jbm', 'ksm', 'laa', 'lds',
    'm', 'mad', 'mdi', 'mkj', 'msc', 'mtk', 'rad',
    'raw', 'rix', 'rol', 's3m', 'sa2', 'sat', 'sci', 'sdb',
    'sng', 'sop', 'sqx', 'vgm', 'vgz', 'xad', 'xms', 'xsm'
]);

export const DIGITAL_AUDIO_EXTENSIONS = new Set([
    'mp3', 'flac', 'ogg', 'oga', 'opus', 'wav', 'm4a', 'mp4', 'aac', 'webm', 'weba'
]);

export function getExtensionFromPath(pathOrUrl: string): string {
    const cleanPath = pathOrUrl.split('?')[0].split('#')[0];
    const lastSlash = cleanPath.lastIndexOf('/');
    const fileName = lastSlash >= 0 ? cleanPath.slice(lastSlash + 1) : cleanPath;
    const dotIdx = fileName.lastIndexOf('.');
    return dotIdx >= 0 ? fileName.slice(dotIdx + 1).toLowerCase() : '';
}

export function isDigitalAudioTrack(
    track?: { url?: string; fileName?: string; isDigital?: boolean } | null
): boolean {
    if (!track) return false;
    if (track.isDigital) return true;
    const ext = getExtensionFromPath(track.fileName || track.url || '');
    return DIGITAL_AUDIO_EXTENSIONS.has(ext);
}

export const ACCEPTED_USER_MUSIC_EXTENSIONS = [
    ...Array.from(MIDI_EXTENSIONS),
    ...Array.from(ADPLUG_EXTENSIONS),
    ...Array.from(DIGITAL_AUDIO_EXTENSIONS)
]
    .map((ext) => `.${ext}`)
    .join(',');

export interface UserMusicContextType {
    customTracks: CatalogTrack[];
    allCollections: PlaylistCollection[];
    visibleFormats: MusicFormat[];
    activeFormat: MusicFormat;
    setActiveFormat: (format: MusicFormat) => void;
    activeCollectionId: string;
    setActiveCollectionId: (collectionId: string) => void;
    addCustomFiles: (fileList: FileList | File[]) => Promise<CatalogTrack[]>;
    clearCustomTracks: () => void;
    addCustomUrl: (rawUrl: string, title?: string, composer?: string) => CatalogTrack | null;
}

export const UserMusicContext = createContext<UserMusicContextType | null>(null);