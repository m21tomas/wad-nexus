/**
 * @file musicCatalog.ts
 * @brief Central music catalog types and collection registry for WadNexus Retro Player.
 */

import type { Track } from '../context/AudioPlayerContext';
import { MIDI_ULTIMATE_DOOM, VGM_ULTIMATE_DOOM } from './playlists/doom1Playlists';
import { MIDI_DOOM_2, VGM_DOOM_2, DRO_DOOM_2 } from './playlists/doom2Playlists';
import { MIDI_TNT, VGM_TNT, MIDI_PLUTONIA } from './playlists/finalDoomPlaylists';
import { FEATURED_RETRO_PLAYLIST } from './playlists/featuredPlaylists';
import type { RiffRmidInfo } from '../services/metadataParser';

export type MusicFormat = 'new_added' | 'featured' | 'midi' | 'vgm' | 'dro';

export interface CatalogTrack extends Track {
  /** Primary WAD lump ID and duplicate lump aliases (e.g., "D_RUNNIN, D_RUNNI2") */
  lumps?: string;
  /** In-game map slots or screen contexts where this track plays (e.g., "MAP01, MAP15") */
  maps?: string;
  /** Original uploaded filename (used for blob URL format detection) */
  fileName?: string;
  /** Explicit flag distinguishing standard MIDI files from AdPlug formats */
  isMidi?: boolean;
  /** Explicit flag distinguishing native digital audio files / streams (FLAC, MP3, OGG, M4A, etc.) */
  isDigital?: boolean;
  /** Extracted RIFF RMID (.rmi) container metadata fields */
  riffInfo?: RiffRmidInfo;
  /** Extracted SMF Copyright meta-events (0xFF 0x02) */
  copyrights?: string[];
  /** Extracted SMF Text meta-events (0xFF 0x01) */
  comments?: string[];
}

export interface PlaylistCollection {
  id: string;
  format: MusicFormat;
  formatLabel: string;
  gameTitle: string;
  subtitle: string;
  tracks: CatalogTrack[];
}

export const FORMAT_LABELS: Record<MusicFormat, string> = {
  new_added: 'NEW ADDED',
  featured: 'FEATURED MIX',
  midi: 'MIDI (.MID)',
  vgm: 'VGM (OPL3)',
  dro: 'DRO (DOSBOX)'
};

const MUSIC_BASE_URL = (import.meta.env.VITE_MUSIC_BASE_URL ?? '').replace(/\/$/, '');

function withResolvedUrls(tracks: CatalogTrack[]): CatalogTrack[] {
  if (!MUSIC_BASE_URL) return tracks;

  return tracks.map((track) => ({
    ...track,
    url: track.url.startsWith('/music/')
      ? `${MUSIC_BASE_URL}${track.url.replace(/^\/music/, '')}`
      : track.url
  }));
}

export const MUSIC_COLLECTIONS: PlaylistCollection[] = [
  {
    id: 'featured_mix',
    format: 'featured',
    formatLabel: 'FEATURED MIX',
    gameTitle: 'Retro Classics Mix',
    subtitle: 'Cross-format showcase (MIDI, VGM, DRO, D00)',
    tracks: withResolvedUrls(FEATURED_RETRO_PLAYLIST)
  },
  {
    id: 'midi_doom1',
    format: 'midi',
    formatLabel: 'MIDI (.MID)',
    gameTitle: 'The Ultimate Doom',
    subtitle: '23 unique tracks + alt title (32 WAD lumps)',
    tracks: withResolvedUrls(MIDI_ULTIMATE_DOOM)
  },
  {
    id: 'midi_doom2',
    format: 'midi',
    formatLabel: 'MIDI (.MID)',
    gameTitle: 'Doom II: Hell on Earth',
    subtitle: '21 unique tracks (35 WAD lumps consolidated)',
    tracks: withResolvedUrls(MIDI_DOOM_2)
  },
  {
    id: 'midi_tnt',
    format: 'midi',
    formatLabel: 'MIDI (.MID)',
    gameTitle: 'Final Doom: TNT Evilution',
    subtitle: '22 unique tracks (14 original + 8 Doom II tracks)',
    tracks: withResolvedUrls(MIDI_TNT)
  },
  {
    id: 'midi_plutonia',
    format: 'midi',
    formatLabel: 'MIDI (.MID)',
    gameTitle: 'Final Doom: The Plutonia Experiment',
    subtitle: '24 unique tracks (35 WAD lumps mapped from Doom & Doom II)',
    tracks: withResolvedUrls(MIDI_PLUTONIA)
  },
  {
    id: 'vgm_doom1',
    format: 'vgm',
    formatLabel: 'VGM (OPL3)',
    gameTitle: 'The Ultimate Doom',
    subtitle: '23 OPL3 hardware capture tracks',
    tracks: withResolvedUrls(VGM_ULTIMATE_DOOM)
  },
  {
    id: 'vgm_doom2',
    format: 'vgm',
    formatLabel: 'VGM (OPL3)',
    gameTitle: 'Doom II: Hell on Earth',
    subtitle: '21 OPL3 hardware capture tracks',
    tracks: withResolvedUrls(VGM_DOOM_2)
  },
  {
    id: 'vgm_tnt',
    format: 'vgm',
    formatLabel: 'VGM (OPL3)',
    gameTitle: 'Final Doom: TNT Evilution',
    subtitle: '23 OPL3 hardware capture tracks',
    tracks: withResolvedUrls(VGM_TNT)
  },
  {
    id: 'dro_doom2',
    format: 'dro',
    formatLabel: 'DRO (DOSBOX)',
    gameTitle: 'Doom II: Hell on Earth',
    subtitle: '19 DOSBox Raw OPL captures',
    tracks: withResolvedUrls(DRO_DOOM_2)
  }
];