/**
 * @file featuredPlaylists.ts
 * @brief Curated cross-format featured retro tracks.
 */

import type { CatalogTrack } from '../musicCatalog';

export const FEATURED_RETRO_PLAYLIST: CatalogTrack[] = [
  { id: 'd_stalks', title: 'The Healer Stalks', url: '/music/dro/Doom2/02_The_Healer_Stalks.dro', composer: 'Robert Prince', lumps: 'D_STALKS (.DRO)', maps: 'Doom II — MAP02' },
  { id: 'd_in_cit', title: "Into Sandy's City", url: '/music/dro/Doom2/09_Into_Sandy\'s_City.dro', composer: 'Robert Prince', lumps: 'D_THE_DA (.DRO)', maps: 'Doom II — MAP09' },
  { id: 'd_dead', title: "The Demon's Dead", url: '/music/dro/Doom2/10_The_Demon\'s_Dead.dro', composer: 'Robert Prince', lumps: 'D_DEAD (.DRO)', maps: 'Doom II — MAP10' },
  { id: 'RD_E1M4', url: '/music/vgm/Doom/05_Kitchen_Ace_(and_Taking_Names).vgm', title: 'Kitchen Ace (And Taking Names)', composer: 'Robert Prince', lumps: 'D_E1M4 (.VGM)', maps: 'Doom — E1M4' },
  { id: 'RD_E1M5', url: '/music/vgm/Doom/06_Suspense.vgm', title: 'Suspense', composer: 'Robert Prince', lumps: 'D_E1M5 (.VGM)', maps: 'Doom — E1M5' },
  { id: 'd_nautical', title: 'Nautical Experience', url: '/music/Nautical_Experience.d00', composer: 'Robert Prince', lumps: 'EDLIB (.D00)', maps: 'Standalone OPL' },
  { id: 'd_passport', title: 'Passport', url: '/music/midi/PASSPORT.MID', composer: 'George Sanger', lumps: 'PASSPORT.MID', maps: 'Windows 95' },
  { id: 'MID_D_E1M2', title: "The Imp's Song (MIDI)", url: '/music/midi/Doom/D_E1M2.mid', composer: 'Robert Prince', lumps: 'D_E1M2 (.MID)', maps: 'Doom — E1M2' },
  { id: 'RD_E1M2', title: "The Imp's Song (VGM)", url: '/music/vgm/Doom/03_The_Imp\'s_Song.vgm', composer: 'Robert Prince', lumps: 'D_E1M2 (.VGM)', maps: 'Doom — E1M2' },
  { id: 'Space_Quest_3', title: 'Space Quest III — The Pirates of Pestulon', url: '/music/midi/Space_Quest_3/Space Quest III - The Pirates of Pestulon - MT - Complete (1989).mid', composer: 'Bob Siebenberg', lumps: 'MT-32 SysEx', maps: 'Space Quest III' }
];