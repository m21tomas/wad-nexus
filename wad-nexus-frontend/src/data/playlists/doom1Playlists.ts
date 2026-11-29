/**
 * @file doom1Playlists.ts
 * @brief Deduplicated Ultimate Doom (Doom 1) MIDI and VGM tracklists with WAD lump & map metadata.
 */

import type { CatalogTrack } from '../musicCatalog';

export const MIDI_ULTIMATE_DOOM: CatalogTrack[] = [
  { id: 'D_INTRO', url: '/music/midi/Doom/D_INTRO.mid', title: 'Title Screen (OPL)', composer: 'Robert Prince', lumps: 'D_INTRO', maps: 'Title Screen' },
  { id: 'D_INTROA', url: '/music/midi/Doom/D_INTROA.mid', title: 'Title Screen (GM / Roland)', composer: 'Robert Prince', lumps: 'D_INTROA', maps: 'Title Screen (Alt)' },
  { id: 'D_E1M1', url: '/music/midi/Doom/D_E1M1.mid', title: "At Doom's Gate", composer: 'Robert Prince', lumps: 'D_E1M1', maps: 'E1M1' },
  { id: 'D_E1M2', url: '/music/midi/Doom/D_E1M2.mid', title: "The Imp's Song", composer: 'Robert Prince', lumps: 'D_E1M2', maps: 'E1M2' },
  { id: 'D_E1M3', url: '/music/midi/Doom/D_E1M3.mid', title: 'Dark Halls', composer: 'Robert Prince', lumps: 'D_E1M3', maps: 'E1M3' },
  { id: 'D_E1M4', url: '/music/midi/Doom/D_E1M4.mid', title: 'Kitchen Ace (And Taking Names)', composer: 'Robert Prince', lumps: 'D_E1M4', maps: 'E1M4' },
  { id: 'D_E1M5', url: '/music/midi/Doom/D_E1M5.mid', title: 'Suspense', composer: 'Robert Prince', lumps: 'D_E1M5', maps: 'E1M5, E4M4' },
  { id: 'D_E1M6', url: '/music/midi/Doom/D_E1M6.mid', title: 'On the Hunt', composer: 'Robert Prince', lumps: 'D_E1M6, D_E3M6', maps: 'E1M6, E3M6' },
  { id: 'D_E1M7', url: '/music/midi/Doom/D_E1M7.mid', title: 'Demons on the Prey', composer: 'Robert Prince', lumps: 'D_E1M7, D_E2M5, D_E3M5', maps: 'E1M7, E2M5, E3M5, E4M8' },
  { id: 'D_E1M8', url: '/music/midi/Doom/D_E1M8.mid', title: 'Sign of Evil', composer: 'Robert Prince', lumps: 'D_E1M8, D_E3M4', maps: 'E1M8, E3M4, E4M1' },
  { id: 'D_E1M9', url: '/music/midi/Doom/D_E1M9.mid', title: 'Hiding the Secrets', composer: 'Robert Prince', lumps: 'D_E1M9, D_E3M9', maps: 'E1M9, E3M9, E4M9' },
  { id: 'D_E2M1', url: '/music/midi/Doom/D_E2M1.mid', title: 'I Sawed the Demons', composer: 'Robert Prince', lumps: 'D_E2M1', maps: 'E2M1' },
  { id: 'D_E2M2', url: '/music/midi/Doom/D_E2M2.mid', title: "The Demons from Adrian's Pen", composer: 'Robert Prince', lumps: 'D_E2M2', maps: 'E2M2' },
  { id: 'D_E2M3', url: '/music/midi/Doom/D_E2M3.mid', title: 'Intermission from DOOM', composer: 'Robert Prince', lumps: 'D_E2M3, D_INTER', maps: 'E2M3, Intermission' },
  { id: 'D_E2M4', url: '/music/midi/Doom/D_E2M4.mid', title: "They're Going to Get You", composer: 'Robert Prince', lumps: 'D_E2M4', maps: 'E2M4, E4M6' },
  { id: 'D_E2M6', url: '/music/midi/Doom/D_E2M6.mid', title: 'Sinister', composer: 'Robert Prince', lumps: 'D_E2M6', maps: 'E2M6, E4M7' },
  { id: 'D_E2M7', url: '/music/midi/Doom/D_E2M7.mid', title: 'Waltz of the Demons', composer: 'Robert Prince', lumps: 'D_E2M7, D_E3M7', maps: 'E2M7, E3M7, E4M5' },
  { id: 'D_E2M8', url: '/music/midi/Doom/D_E2M8.mid', title: 'Nobody Told Me About id', composer: 'Robert Prince', lumps: 'D_E2M8', maps: 'E2M8' },
  { id: 'D_E3M1', url: '/music/midi/Doom/D_E3M1.mid', title: 'Untitled', composer: 'Robert Prince', lumps: 'D_E3M1, D_E2M9', maps: 'E3M1, E2M9' },
  { id: 'D_E3M2', url: '/music/midi/Doom/D_E3M2.mid', title: 'Donna to the Rescue', composer: 'Robert Prince', lumps: 'D_E3M2', maps: 'E3M2, E4M2' },
  { id: 'D_E3M3', url: '/music/midi/Doom/D_E3M3.mid', title: 'Deep into the Code', composer: 'Robert Prince', lumps: 'D_E3M3', maps: 'E3M3, E4M3' },
  { id: 'D_E3M8', url: '/music/midi/Doom/D_E3M8.mid', title: 'Facing the Spider', composer: 'Robert Prince', lumps: 'D_E3M8', maps: 'E3M8' },
  { id: 'D_VICTOR', url: '/music/midi/Doom/D_VICTOR.mid', title: 'The End of DOOM', composer: 'Robert Prince', lumps: 'D_VICTOR', maps: 'Episode Victory' },
  { id: 'D_BUNNY', url: '/music/midi/Doom/D_BUNNY.mid', title: 'Sweet Little Dead Bunny', composer: 'Robert Prince', lumps: 'D_BUNNY', maps: 'Episode 3 Ending' }
];

export const VGM_ULTIMATE_DOOM: CatalogTrack[] = [
  { id: 'VGM_D_INTRO', url: '/music/vgm/Doom/01_Title_Screen.vgm', title: 'Title Screen', composer: 'Robert Prince', lumps: 'D_INTRO', maps: 'Title Screen' },
  { id: 'VGM_D_E1M1', url: '/music/vgm/Doom/02_At_Doom\'s_Gate.vgm', title: "At Doom's Gate", composer: 'Robert Prince', lumps: 'D_E1M1', maps: 'E1M1' },
  { id: 'VGM_D_E1M2', url: '/music/vgm/Doom/03_The_Imp\'s_Song.vgm', title: "The Imp's Song", composer: 'Robert Prince', lumps: 'D_E1M2', maps: 'E1M2' },
  { id: 'VGM_D_E1M3', url: '/music/vgm/Doom/04_Dark_Halls.vgm', title: 'Dark Halls', composer: 'Robert Prince', lumps: 'D_E1M3', maps: 'E1M3' },
  { id: 'VGM_D_E1M4', url: '/music/vgm/Doom/05_Kitchen_Ace_(and_Taking_Names).vgm', title: 'Kitchen Ace (And Taking Names)', composer: 'Robert Prince', lumps: 'D_E1M4', maps: 'E1M4' },
  { id: 'VGM_D_E1M5', url: '/music/vgm/Doom/06_Suspense.vgm', title: 'Suspense', composer: 'Robert Prince', lumps: 'D_E1M5', maps: 'E1M5, E4M4' },
  { id: 'VGM_D_E1M6', url: '/music/vgm/Doom/07_On_the_Hunt.vgm', title: 'On the Hunt', composer: 'Robert Prince', lumps: 'D_E1M6, D_E3M6', maps: 'E1M6, E3M6' },
  { id: 'VGM_D_E1M7', url: '/music/vgm/Doom/08_Demons_on_the_Prey.vgm', title: 'Demons on the Prey', composer: 'Robert Prince', lumps: 'D_E1M7, D_E2M5, D_E3M5', maps: 'E1M7, E2M5, E3M5, E4M8' },
  { id: 'VGM_D_E1M8', url: '/music/vgm/Doom/09_Sign_of_Evil.vgm', title: 'Sign of Evil', composer: 'Robert Prince', lumps: 'D_E1M8, D_E3M4', maps: 'E1M8, E3M4, E4M1' },
  { id: 'VGM_D_E1M9', url: '/music/vgm/Doom/10_Hiding_the_Secrets.vgm', title: 'Hiding the Secrets', composer: 'Robert Prince', lumps: 'D_E1M9, D_E3M9', maps: 'E1M9, E3M9, E4M9' },
  { id: 'VGM_D_E2M1', url: '/music/vgm/Doom/11_I_Sawed_the_Demons.vgm', title: 'I Sawed the Demons', composer: 'Robert Prince', lumps: 'D_E2M1', maps: 'E2M1' },
  { id: 'VGM_D_E2M2', url: '/music/vgm/Doom/12_The_Demons_from_Adrian\'s_Pen.vgm', title: "The Demons from Adrian's Pen", composer: 'Robert Prince', lumps: 'D_E2M2', maps: 'E2M2' },
  { id: 'VGM_D_E2M4', url: '/music/vgm/Doom/13_They\'re_Going_to_Get_You.vgm', title: "They're Going to Get You", composer: 'Robert Prince', lumps: 'D_E2M4', maps: 'E2M4, E4M6' },
  { id: 'VGM_D_E2M6', url: '/music/vgm/Doom/14_Sinister.vgm', title: 'Sinister', composer: 'Robert Prince', lumps: 'D_E2M6', maps: 'E2M6, E4M7' },
  { id: 'VGM_D_E2M7', url: '/music/vgm/Doom/15_Waltz_of_the_Demons.vgm', title: 'Waltz of the Demons', composer: 'Robert Prince', lumps: 'D_E2M7, D_E3M7', maps: 'E2M7, E3M7, E4M5' },
  { id: 'VGM_D_E2M8', url: '/music/vgm/Doom/16_Nobody_Told_Me_About_id.vgm', title: 'Nobody Told Me About id', composer: 'Robert Prince', lumps: 'D_E2M8', maps: 'E2M8' },
  { id: 'VGM_D_E3M1', url: '/music/vgm/Doom/17_Untitled.vgm', title: 'Untitled', composer: 'Robert Prince', lumps: 'D_E3M1, D_E2M9', maps: 'E3M1, E2M9' },
  { id: 'VGM_D_E3M2', url: '/music/vgm/Doom/18_Donna_to_the_Rescue.vgm', title: 'Donna to the Rescue', composer: 'Robert Prince', lumps: 'D_E3M2', maps: 'E3M2, E4M2' },
  { id: 'VGM_D_E3M3', url: '/music/vgm/Doom/19_Deep_into_the_Code.vgm', title: 'Deep into the Code', composer: 'Robert Prince', lumps: 'D_E3M3', maps: 'E3M3, E4M3' },
  { id: 'VGM_D_E3M8', url: '/music/vgm/Doom/20_Facing_the_Spider.vgm', title: 'Facing the Spider', composer: 'Robert Prince', lumps: 'D_E3M8', maps: 'E3M8' },
  { id: 'VGM_D_INTER', url: '/music/vgm/Doom/21_Intermission_from_Doom.vgm', title: 'Intermission from DOOM', composer: 'Robert Prince', lumps: 'D_INTER, D_E2M3', maps: 'Intermission, E2M3' },
  { id: 'VGM_D_VICTOR', url: '/music/vgm/Doom/22_The_End_of_Doom.vgm', title: 'The End of DOOM', composer: 'Robert Prince', lumps: 'D_VICTOR', maps: 'Episode Victory' },
  { id: 'VGM_D_BUNNY', url: '/music/vgm/Doom/23_Sweet_Little_Dead_Bunny.vgm', title: 'Sweet Little Dead Bunny', composer: 'Robert Prince', lumps: 'D_BUNNY', maps: 'Episode 3 Ending' }
];