import React, { useState, useRef, useMemo, useEffect, useCallback } from 'react';
import {
    UserMusicContext,
    MIDI_EXTENSIONS,
    ADPLUG_EXTENSIONS
} from './UserMusicContext';
import {
    MUSIC_COLLECTIONS,
    FORMAT_LABELS,
    type CatalogTrack,
    type MusicFormat,
    type PlaylistCollection
} from '../data/musicCatalog';
import {
    extractAudioMetadata,
    unwrapRiffMidi,
    type RiffRmidInfo
} from '../services/metadataParser';

const BASE_FORMAT_ORDER: MusicFormat[] = ['featured', 'midi', 'vgm', 'dro'];

function getFileExtension(fileName: string): string {
    const dotIdx = fileName.lastIndexOf('.');
    return dotIdx >= 0 ? fileName.slice(dotIdx + 1).toLowerCase() : '';
}

export const UserMusicProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
    const [customTracks, setCustomTracks] = useState<CatalogTrack[]>([]);
    const [activeFormat, setActiveFormat] = useState<MusicFormat>('midi');
    const [activeCollectionId, setActiveCollectionId] = useState<string>('midi_doom2');

    const createdBlobUrlsRef = useRef<string[]>([]);

    // Revoke session blob URLs only when leaving the site or doing a full refresh
    useEffect(() => {
        const urls = createdBlobUrlsRef.current;
        return () => {
            urls.forEach((url) => URL.revokeObjectURL(url));
        };
    }, []);

    const visibleFormats = useMemo<MusicFormat[]>(
        () => (customTracks.length > 0 ? ['new_added', ...BASE_FORMAT_ORDER] : BASE_FORMAT_ORDER),
        [customTracks.length]
    );

    const allCollections = useMemo<PlaylistCollection[]>(() => {
        if (customTracks.length === 0) {
            return MUSIC_COLLECTIONS;
        }

        const newAddedCollection: PlaylistCollection = {
            id: 'new_added_mix',
            format: 'new_added',
            formatLabel: FORMAT_LABELS.new_added,
            gameTitle: 'User Added Tracks',
            subtitle: `${customTracks.length} custom session track${customTracks.length === 1 ? '' : 's'} (MIDI & AdPlug)`,
            tracks: customTracks
        };

        return [newAddedCollection, ...MUSIC_COLLECTIONS];
    }, [customTracks]);

    const addCustomFiles = useCallback(async (fileList: FileList | File[]): Promise<CatalogTrack[]> => {
        const files = Array.from(fileList);
        if (files.length === 0) return [];

        const parsedTracks: CatalogTrack[] = [];

        for (const file of files) {
            const ext = getFileExtension(file.name);
            const isMidi = MIDI_EXTENSIONS.has(ext);
            const isAdPlug = ADPLUG_EXTENSIONS.has(ext);

            if (!isMidi && !isAdPlug) continue;

            const baseTitle = file.name.replace(/\.[^/.]+$/, '') || file.name;
            let resolvedTitle = baseTitle;
            let resolvedComposer = 'Unknown Artist';
            let playableBuffer: ArrayBuffer | null = null;
            let extractedRiffInfo: RiffRmidInfo | undefined;
            let extractedCopyrights: string[] | undefined;
            let extractedComments: string[] | undefined;

            try {
                const arrayBuffer = await file.arrayBuffer();
                const meta = extractAudioMetadata(arrayBuffer, {
                    title: baseTitle,
                    author: 'Unknown Artist',
                    fileName: baseTitle,
                    preferExtracted: true
                });

                if (meta.title?.trim()) {
                    resolvedTitle = meta.title.trim();
                }
                if (meta.author?.trim()) {
                    resolvedComposer = meta.author.trim();
                }
                extractedRiffInfo = meta.riffInfo;
                extractedCopyrights = meta.copyrights;
                extractedComments = meta.comments;

                playableBuffer = isMidi ? unwrapRiffMidi(arrayBuffer) : arrayBuffer;
            } catch {
                // Fallback to raw file if binary header inspection fails
            }

            const blobUrl = playableBuffer
                ? URL.createObjectURL(
                      new Blob([playableBuffer], {
                          type: isMidi ? 'audio/midi' : 'application/octet-stream'
                      })
                  )
                : URL.createObjectURL(file);

            createdBlobUrlsRef.current.push(blobUrl);

            parsedTracks.push({
                id: `custom_${crypto.randomUUID()}`,
                title: resolvedTitle,
                url: blobUrl,
                composer: resolvedComposer,
                lumps: `CUSTOM (.${ext.toUpperCase()})`,
                maps: 'Local File',
                fileName: file.name,
                isMidi,
                riffInfo: extractedRiffInfo,
                copyrights: extractedCopyrights,
                comments: extractedComments
            });
        }

        if (parsedTracks.length > 0) {
            setCustomTracks((prev) => [...prev, ...parsedTracks]);
            setActiveFormat('new_added');
            setActiveCollectionId('new_added_mix');
        }

        return parsedTracks;
    }, []);

    const clearCustomTracks = useCallback(() => {
        createdBlobUrlsRef.current.forEach((url) => URL.revokeObjectURL(url));
        createdBlobUrlsRef.current = [];
        setCustomTracks([]);
        setActiveFormat('midi');
        setActiveCollectionId('midi_doom2');
    }, []);

    return (
        <UserMusicContext.Provider
            value={{
                customTracks,
                allCollections,
                visibleFormats,
                activeFormat,
                setActiveFormat,
                activeCollectionId,
                setActiveCollectionId,
                addCustomFiles,
                clearCustomTracks
            }}
        >
            {children}
        </UserMusicContext.Provider>
    );
};