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

export const ACCEPTED_USER_MUSIC_EXTENSIONS = [
    ...Array.from(MIDI_EXTENSIONS),
    ...Array.from(ADPLUG_EXTENSIONS)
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
}

export const UserMusicContext = createContext<UserMusicContextType | null>(null);