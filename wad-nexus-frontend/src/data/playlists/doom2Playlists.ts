/**
 * @file doom2Playlists.ts
 * @brief Deduplicated Doom II MIDI, VGM, and DRO tracklists with consolidated WAD lump aliases.
 */

import type { CatalogTrack } from '../musicCatalog';

export const MIDI_DOOM_2: CatalogTrack[] = [
  { id: 'D_DM2TTL', url: '/music/midi/Doom2/D_DM2TTL.mid', title: 'Title Screen', composer: 'Robert Prince', lumps: 'D_DM2TTL', maps: 'Title Screen' },
  { id: 'D_RUNNIN', url: '/music/midi/Doom2/D_RUNNIN.mid', title: 'Running from Evil', composer: 'Robert Prince', lumps: 'D_RUNNIN, D_RUNNI2', maps: 'MAP01, MAP15' },
  { id: 'D_STALKS', url: '/music/midi/Doom2/D_STALKS.mid', title: 'The Healer Stalks', composer: 'Robert Prince', lumps: 'D_STALKS, D_STLKS2, D_STLKS3', maps: 'MAP02, MAP11, MAP17' },
  { id: 'D_COUNTD', url: '/music/midi/Doom2/D_COUNTD.mid', title: 'Countdown to Death', composer: 'Robert Prince', lumps: 'D_COUNTD, D_COUNT2', maps: 'MAP03, MAP21' },
  { id: 'D_BETWEE', url: '/music/midi/Doom2/D_BETWEE.mid', title: 'Between Levels', composer: 'Robert Prince', lumps: 'D_BETWEE', maps: 'MAP04' },
  { id: 'D_DOOM', url: '/music/midi/Doom2/D_DOOM.mid', title: 'DOOM', composer: 'Robert Prince', lumps: 'D_DOOM, D_DOOM2', maps: 'MAP05, MAP13' },
  { id: 'D_IN_CIT', url: '/music/midi/Doom2/D_IN_CIT.mid', title: 'In the Dark', composer: 'Robert Prince', lumps: 'D_IN_CIT', maps: 'MAP06' },
  { id: 'D_SHAWN', url: '/music/midi/Doom2/D_SHAWN.mid', title: "Shawn's Got the Shotgun", composer: 'Robert Prince', lumps: 'D_SHAWN, D_SHAWN2, D_SHAWN3', maps: 'MAP07, MAP19, MAP29' },
  { id: 'D_DDTBLU', url: '/music/midi/Doom2/D_DDTBLU.mid', title: 'The Dave D. Taylor Blues', composer: 'Robert Prince', lumps: 'D_DDTBLU, D_DDTBL2, D_DDTBL3', maps: 'MAP08, MAP14, MAP22' },
  { id: 'D_THE_DA', url: '/music/midi/Doom2/D_THE_DA.mid', title: "Into Sandy's City", composer: 'Robert Prince', lumps: 'D_THE_DA, D_THEDA2, D_THEDA3', maps: 'MAP09, MAP12, MAP24' },
  { id: 'D_DEAD', url: '/music/midi/Doom2/D_DEAD.mid', title: "The Demon's Dead", composer: 'Robert Prince', lumps: 'D_DEAD, D_DEAD2', maps: 'MAP10, MAP16' },
  { id: 'D_ROMERO', url: '/music/midi/Doom2/D_ROMERO.mid', title: 'Waiting for Romero to Play', composer: 'Robert Prince', lumps: 'D_ROMERO, D_ROMER2', maps: 'MAP18, MAP27' },
  { id: 'D_MESSAG', url: '/music/midi/Doom2/D_MESSAG.mid', title: 'Message for the Archvile', composer: 'Robert Prince', lumps: 'D_MESSAG, D_MESSG2', maps: 'MAP20, MAP26' },
  { id: 'D_AMPIE', url: '/music/midi/Doom2/D_AMPIE.mid', title: 'Bye Bye American Pie', composer: 'Robert Prince', lumps: 'D_AMPIE', maps: 'MAP23' },
  { id: 'D_ADRIAN', url: '/music/midi/Doom2/D_ADRIAN.mid', title: "Adrian's Asleep", composer: 'Robert Prince', lumps: 'D_ADRIAN', maps: 'MAP25' },
  { id: 'D_TENSE', url: '/music/midi/Doom2/D_TENSE.mid', title: 'Getting Too Tense', composer: 'Robert Prince', lumps: 'D_TENSE', maps: 'MAP28' },
  { id: 'D_OPENIN', url: '/music/midi/Doom2/D_OPENIN.mid', title: 'Opening to Hell', composer: 'Robert Prince', lumps: 'D_OPENIN', maps: 'MAP30' },
  { id: 'D_EVIL', url: '/music/midi/Doom2/D_EVIL.mid', title: 'Evil Incarnate', composer: 'Robert Prince', lumps: 'D_EVIL', maps: 'MAP31 (Wolfenstein)' },
  { id: 'D_ULTIMA', url: '/music/midi/Doom2/D_ULTIMA.mid', title: 'The Ultimate Challenge', composer: 'Robert Prince', lumps: 'D_ULTIMA', maps: 'MAP32 (Grosse)' },
  { id: 'D_DM2INT', url: '/music/midi/Doom2/D_DM2INT.mid', title: 'Intermission from DOOM II', composer: 'Robert Prince', lumps: 'D_DM2INT', maps: 'Intermission' },
  { id: 'D_READ_M', url: '/music/midi/Doom2/D_READ_M.mid', title: 'Read Me While Listening to This', composer: 'Robert Prince', lumps: 'D_READ_M', maps: 'Story Text Screen' }
];

export const VGM_DOOM_2: CatalogTrack[] = [
  { id: 'VGM_DM2_D_DM2TTL', url: '/music/vgm/Doom2/01_Title_Music.vgm', title: 'Title Music', composer: 'Robert Prince', lumps: 'D_DM2TTL', maps: 'Title Screen' },
  { id: 'VGM_DM2_D_RUNNIN', url: '/music/vgm/Doom2/02_Running_From_Evil.vgm', title: 'Running From Evil', composer: 'Robert Prince', lumps: 'D_RUNNIN, D_RUNNI2', maps: 'MAP01, MAP15' },
  { id: 'VGM_DM2_D_DM2INT', url: '/music/vgm/Doom2/03_Intermission_Music.vgm', title: 'Intermission To DOOM II', composer: 'Robert Prince', lumps: 'D_DM2INT', maps: 'Intermission' },
  { id: 'VGM_DM2_D_STALKS', url: '/music/vgm/Doom2/04_The_Healer_Stalks.vgm', title: 'The Healer Stalks', composer: 'Robert Prince', lumps: 'D_STALKS, D_STLKS2, D_STLKS3', maps: 'MAP02, MAP11, MAP17' },
  { id: 'VGM_DM2_D_COUNTD', url: '/music/vgm/Doom2/05_Countdown_to_Death.vgm', title: 'Countdown to Death', composer: 'Robert Prince', lumps: 'D_COUNTD, D_COUNT2', maps: 'MAP03, MAP21' },
  { id: 'VGM_DM2_D_BETWEE', url: '/music/vgm/Doom2/06_Between_Levels.vgm', title: 'Between Levels', composer: 'Robert Prince', lumps: 'D_BETWEE', maps: 'MAP04' },
  { id: 'VGM_DM2_D_DOOM', url: '/music/vgm/Doom2/07_DOOM.vgm', title: 'DOOM', composer: 'Robert Prince', lumps: 'D_DOOM, D_DOOM2', maps: 'MAP05, MAP13' },
  { id: 'VGM_DM2_D_IN_CIT', url: '/music/vgm/Doom2/08_In_the_Dark.vgm', title: 'In the Dark', composer: 'Robert Prince', lumps: 'D_IN_CIT', maps: 'MAP06' },
  { id: 'VGM_DM2_D_SHAWN', url: '/music/vgm/Doom2/09_Shawn\'s_Got_the_Shotgun.vgm', title: "Shawn's Got the Shotgun", composer: 'Robert Prince', lumps: 'D_SHAWN, D_SHAWN2, D_SHAWN3', maps: 'MAP07, MAP19, MAP29' },
  { id: 'VGM_DM2_D_DDTBLU', url: '/music/vgm/Doom2/10_The_Dave_D._Taylor_Blues.vgm', title: 'The Dave D. Taylor Blues', composer: 'Robert Prince', lumps: 'D_DDTBLU, D_DDTBL2, D_DDTBL3', maps: 'MAP08, MAP14, MAP22' },
  { id: 'VGM_DM2_D_THE_DA', url: '/music/vgm/Doom2/11_Into_Sandy\'s_City.vgm', title: "Into Sandy's City", composer: 'Robert Prince', lumps: 'D_THE_DA, D_THEDA2, D_THEDA3', maps: 'MAP09, MAP12, MAP24' },
  { id: 'VGM_DM2_D_DEAD', url: '/music/vgm/Doom2/12_The_Demon\'s_Dead.vgm', title: "The Demon's Dead", composer: 'Robert Prince', lumps: 'D_DEAD, D_DEAD2', maps: 'MAP10, MAP16' },
  { id: 'VGM_DM2_D_ROMERO', url: '/music/vgm/Doom2/13_Waiting_for_Romero_to_Play.vgm', title: 'Waiting for Romero to Play', composer: 'Robert Prince', lumps: 'D_ROMERO, D_ROMER2', maps: 'MAP18, MAP27' },
  { id: 'VGM_DM2_D_MESSAG', url: '/music/vgm/Doom2/14_Message_for_the_Archvile.vgm', title: 'Message for the Archvile', composer: 'Robert Prince', lumps: 'D_MESSAG, D_MESSG2', maps: 'MAP20, MAP26' },
  { id: 'VGM_DM2_D_AMPIE', url: '/music/vgm/Doom2/15_Bye_Bye_American_Pie.vgm', title: 'Bye Bye American Pie', composer: 'Robert Prince', lumps: 'D_AMPIE', maps: 'MAP23' },
  { id: 'VGM_DM2_D_ADRIAN', url: '/music/vgm/Doom2/16_Adrian\'s_Asleep.vgm', title: "Adrian's Asleep", composer: 'Robert Prince', lumps: 'D_ADRIAN', maps: 'MAP25' },
  { id: 'VGM_DM2_D_TENSE', url: '/music/vgm/Doom2/17_Getting_Too_Tense.vgm', title: 'Getting Too Tense', composer: 'Robert Prince', lumps: 'D_TENSE', maps: 'MAP28' },
  { id: 'VGM_DM2_D_OPENIN', url: '/music/vgm/Doom2/18_Opening_to_Hell.vgm', title: 'Opening to Hell', composer: 'Robert Prince', lumps: 'D_OPENIN', maps: 'MAP30' },
  { id: 'VGM_DM2_D_EVIL', url: '/music/vgm/Doom2/19_Evil_Incarnate.vgm', title: 'Evil Incarnate', composer: 'Robert Prince', lumps: 'D_EVIL', maps: 'MAP31 (Wolfenstein)' },
  { id: 'VGM_DM2_D_ULTIMA', url: '/music/vgm/Doom2/20_The_Ultimate_Challenge.vgm', title: 'The Ultimate Challenge', composer: 'Robert Prince', lumps: 'D_ULTIMA', maps: 'MAP32 (Grosse)' },
  { id: 'VGM_DM2_D_READ_M', url: '/music/vgm/Doom2/21_Endgame_Music.vgm', title: 'Read Me While Listening to This', composer: 'Robert Prince', lumps: 'D_READ_M', maps: 'Story Text Screen' }
];

export const DRO_DOOM_2: CatalogTrack[] = [
  { id: 'DRO_DM2_00', url: '/music/dro/Doom2/00_Title_Music.dro', title: 'Title Music', composer: 'Robert Prince', lumps: 'D_DM2TTL', maps: 'Title Screen' },
  { id: 'DRO_DM2_01', url: '/music/dro/Doom2/01_Running_from_Evil.dro', title: 'Running from Evil', composer: 'Robert Prince', lumps: 'D_RUNNIN, D_RUNNI2', maps: 'MAP01, MAP15' },
  { id: 'DRO_DM2_02', url: '/music/dro/Doom2/02_The_Healer_Stalks.dro', title: 'The Healer Stalks', composer: 'Robert Prince', lumps: 'D_STALKS, D_STLKS2, D_STLKS3', maps: 'MAP02, MAP11, MAP17' },
  { id: 'DRO_DM2_03', url: '/music/dro/Doom2/03_Countdown_To_Death.dro', title: 'Countdown To Death', composer: 'Robert Prince', lumps: 'D_COUNTD, D_COUNT2', maps: 'MAP03, MAP21' },
  { id: 'DRO_DM2_04', url: '/music/dro/Doom2/04_Between_Levels.dro', title: 'Between Levels', composer: 'Robert Prince', lumps: 'D_BETWEE', maps: 'MAP04' },
  { id: 'DRO_DM2_05', url: '/music/dro/Doom2/05_Doom.dro', title: 'DOOM', composer: 'Robert Prince', lumps: 'D_DOOM, D_DOOM2', maps: 'MAP05, MAP13' },
  { id: 'DRO_DM2_06', url: '/music/dro/Doom2/06_In_The_Dark.dro', title: 'In The Dark', composer: 'Robert Prince', lumps: 'D_IN_CIT', maps: 'MAP06' },
  { id: 'DRO_DM2_07', url: '/music/dro/Doom2/07_Shawn\'s_Got_The_Shotgun.dro', title: "Shawn's Got The Shotgun", composer: 'Robert Prince', lumps: 'D_SHAWN, D_SHAWN2, D_SHAWN3', maps: 'MAP07, MAP19, MAP29' },
  { id: 'DRO_DM2_08', url: '/music/dro/Doom2/08_The_Dave_D._Taylor_Blues.dro', title: 'The Dave D. Taylor Blues', composer: 'Robert Prince', lumps: 'D_DDTBLU, D_DDTBL2, D_DDTBL3', maps: 'MAP08, MAP14, MAP22' },
  { id: 'DRO_DM2_09', url: '/music/dro/Doom2/09_Into_Sandy\'s_City.dro', title: "Into Sandy's City", composer: 'Robert Prince', lumps: 'D_THE_DA, D_THEDA2, D_THEDA3', maps: 'MAP09, MAP12, MAP24' },
  { id: 'DRO_DM2_10', url: '/music/dro/Doom2/10_The_Demon\'s_Dead.dro', title: "The Demon's Dead", composer: 'Robert Prince', lumps: 'D_DEAD, D_DEAD2', maps: 'MAP10, MAP16' },
  { id: 'DRO_DM2_11', url: '/music/dro/Doom2/11_Waiting_For_Romero_To_Play.dro', title: 'Waiting For Romero To Play', composer: 'Robert Prince', lumps: 'D_ROMERO, D_ROMER2', maps: 'MAP18, MAP27' },
  { id: 'DRO_DM2_12', url: '/music/dro/Doom2/12_Message_For_The_Archvile.dro', title: 'Message For The Archvile', composer: 'Robert Prince', lumps: 'D_MESSAG, D_MESSG2', maps: 'MAP20, MAP26' },
  { id: 'DRO_DM2_13', url: '/music/dro/Doom2/13_Bye_Bye_American_Pie.dro', title: 'Bye Bye American Pie', composer: 'Robert Prince', lumps: 'D_AMPIE', maps: 'MAP23' },
  { id: 'DRO_DM2_14', url: '/music/dro/Doom2/14_Adrian\'s_Asleep.dro', title: "Adrian's Asleep", composer: 'Robert Prince', lumps: 'D_ADRIAN', maps: 'MAP25' },
  { id: 'DRO_DM2_15', url: '/music/dro/Doom2/15_Getting_Too_Tense.dro', title: 'Getting Too Tense', composer: 'Robert Prince', lumps: 'D_TENSE', maps: 'MAP28' },
  { id: 'DRO_DM2_16', url: '/music/dro/Doom2/16_Opening_To_Hell.dro', title: 'Opening To Hell', composer: 'Robert Prince', lumps: 'D_OPENIN', maps: 'MAP30' },
  { id: 'DRO_DM2_17', url: '/music/dro/Doom2/17_Evil_Incarnate_(Bonus).dro', title: 'Evil Incarnate (Bonus)', composer: 'Robert Prince', lumps: 'D_EVIL', maps: 'MAP31 (Wolfenstein)' },
  { id: 'DRO_DM2_18', url: '/music/dro/Doom2/18_The_Ultimate_Challenge_(Bonus).dro', title: 'The Ultimate Challenge (Bonus)', composer: 'Robert Prince', lumps: 'D_ULTIMA', maps: 'MAP32 (Grosse)' }
];