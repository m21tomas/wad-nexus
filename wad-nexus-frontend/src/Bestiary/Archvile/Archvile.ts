export interface AnimationFrame {
    frame: string;
    duration: number;
    angle: Record<number, string>;
    flip?: boolean; // note whether this frame needs to be mirrored
}

export interface MonsterStates {
    Spawn: AnimationFrame[];
    See: AnimationFrame[];
    Missile: AnimationFrame[];
    Heal: AnimationFrame[];
    Pain: AnimationFrame[];
    Death: AnimationFrame[];
    Raise: AnimationFrame[];
}

export const ARCHVILE_DATA: MonsterStates = {
    // Spawn: VILE AB 10 A_Look
    Spawn: [
        {
            frame: 'A',
            duration: 10,
            angle: { 1: "VILEA1D1", 2: "VILEA2D8", 3: "VILEA3D7", 4: "VILEA4D6", 5: "VILEA5D5", 6: "VILEA6D4", 7: "VILEA7D3", 8: "VILEA8D2" }
        },
        {
            frame: 'B',
            duration: 10,
            angle: { 1: "VILEB1E1", 2: "VILEB2E8", 3: "VILEB3E7", 4: "VILEB4E6", 5: "VILEB5E5", 6: "VILEB6E4", 7: "VILEB7E3", 8: "VILEB8E2" }
        }
    ],

    // See: VILE AABBCCDDEEFF 2 A_VileChase
    // See: [
    //     // AA
    //     { frame: 'A', duration: 2, angle: { 1: "VILEA1D1", 2: "VILEA2D8", 3: "VILEA3D7", 4: "VILEA4D6", 5: "VILEA5D5", 6: "VILEA6D4", 7: "VILEA7D3", 8: "VILEA8D2" } },
    //     { frame: 'A', duration: 2, angle: { 1: "VILEA1D1", 2: "VILEA2D8", 3: "VILEA3D7", 4: "VILEA4D6", 5: "VILEA5D5", 6: "VILEA6D4", 7: "VILEA7D3", 8: "VILEA8D2" } },
    //     // BB
    //     { frame: 'B', duration: 2, angle: { 1: "VILEB1E1", 2: "VILEB2E8", 3: "VILEB3E7", 4: "VILEB4E6", 5: "VILEB5E5", 6: "VILEB6E4", 7: "VILEB7E3", 8: "VILEB8E2" } },
    //     { frame: 'B', duration: 2, angle: { 1: "VILEB1E1", 2: "VILEB2E8", 3: "VILEB3E7", 4: "VILEB4E6", 5: "VILEB5E5", 6: "VILEB6E4", 7: "VILEB7E3", 8: "VILEB8E2" } },
    //     // CC
    //     { frame: 'C', duration: 2, angle: { 1: "VILEC1F1", 2: "VILEC2F8", 3: "VILEC3F7", 4: "VILEC4F6", 5: "VILEC5F5", 6: "VILEC6F4", 7: "VILEC7F3", 8: "VILEC8F2" } },
    //     { frame: 'C', duration: 2, angle: { 1: "VILEC1F1", 2: "VILEC2F8", 3: "VILEC3F7", 4: "VILEC4F6", 5: "VILEC5F5", 6: "VILEC6F4", 7: "VILEC7F3", 8: "VILEC8F2" } },
    //     // DD -> Naudoja A failus, bet APVERSTUS
    //     { frame: 'D', duration: 2, flip: false, angle: { 1: "VILEA1D1", 2: "VILEA2D8", 3: "VILEA3D7", 4: "VILEA4D6", 5: "VILEA5D5", 6: "VILEA6D4", 7: "VILEA7D3", 8: "VILEA8D2" } },
    //     { frame: 'D', duration: 2, flip: false, angle: { 1: "VILEA1D1", 2: "VILEA2D8", 3: "VILEA3D7", 4: "VILEA4D6", 5: "VILEA5D5", 6: "VILEA6D4", 7: "VILEA7D3", 8: "VILEA8D2" } },
    //     // EE -> Naudoja B failus, bet APVERSTUS
    //     { frame: 'E', duration: 2, flip: false, angle: { 1: "VILEB1E1", 2: "VILEB2E8", 3: "VILEB3E7", 4: "VILEB4E6", 5: "VILEB5E5", 6: "VILEB6E4", 7: "VILEB7E3", 8: "VILEB8E2" } },
    //     { frame: 'E', duration: 2, flip: false, angle: { 1: "VILEB1E1", 2: "VILEB2E8", 3: "VILEB3E7", 4: "VILEB4E6", 5: "VILEB5E5", 6: "VILEB6E4", 7: "VILEB7E3", 8: "VILEB8E2" } },
    //     // FF -> Naudoja C failus, bet APVERSTUS
    //     { frame: 'F', duration: 2, flip: false, angle: { 1: "VILEC1F1", 2: "VILEC2F8", 3: "VILEC3F7", 4: "VILEC4F6", 5: "VILEC5F5", 6: "VILEC6F4", 7: "VILEC7F3", 8: "VILEC8F2" } },
    //     { frame: 'F', duration: 2, flip: false, angle: { 1: "VILEC1F1", 2: "VILEC2F8", 3: "VILEC3F7", 4: "VILEC4F6", 5: "VILEC5F5", 6: "VILEC6F4", 7: "VILEC7F3", 8: "VILEC8F2" } }
    // ],

    See: [
        // =========================================================================
        // 1st Half of the walk cycle: Left leg forward (AA, BB, CC)
        // =========================================================================
        {
            frame: 'A', duration: 2, flip: false,
            angle: { 1: "VILEA1D1", 2: "VILEA2D8", 3: "VILEA3D7", 4: "VILEA4D6", 5: "VILEA5D5", 6: "VILEA6D4", 7: "VILEA7D3", 8: "VILEA8D2" }
        },
        {
            frame: 'A', duration: 2, flip: false,
            angle: { 1: "VILEA1D1", 2: "VILEA2D8", 3: "VILEA3D7", 4: "VILEA4D6", 5: "VILEA5D5", 6: "VILEA6D4", 7: "VILEA7D3", 8: "VILEA8D2" }
        },
        {
            frame: 'B', duration: 2, flip: false,
            angle: { 1: "VILEB1E1", 2: "VILEB2E8", 3: "VILEB3E7", 4: "VILEB4E6", 5: "VILEB5E5", 6: "VILEB6E4", 7: "VILEB7E3", 8: "VILEB8E2" }
        },
        {
            frame: 'B', duration: 2, flip: false,
            angle: { 1: "VILEB1E1", 2: "VILEB2E8", 3: "VILEB3E7", 4: "VILEB4E6", 5: "VILEB5E5", 6: "VILEB6E4", 7: "VILEB7E3", 8: "VILEB8E2" }
        },
        {
            frame: 'C', duration: 2, flip: false,
            angle: { 1: "VILEC1F1", 2: "VILEC2F8", 3: "VILEC3F7", 4: "VILEC4F6", 5: "VILEC5F5", 6: "VILEC6F4", 7: "VILEC7F3", 8: "VILEC8F2" }
        },
        {
            frame: 'C', duration: 2, flip: false,
            angle: { 1: "VILEC1F1", 2: "VILEC2F8", 3: "VILEC3F7", 4: "VILEC4F6", 5: "VILEC5F5", 6: "VILEC6F4", 7: "VILEC7F3", 8: "VILEC8F2" }
        },

        // =========================================================================
        // 2nd Half of the walk cycle: Right leg forward (DD, EE, FF)
        // Swapping opposite angles (e.g. 3 <-> 7) and forcing visual horizontal flip
        // =========================================================================
        {
            frame: 'D', duration: 2, flip: true,
            angle: { 1: "VILEA1D1", 2: "VILEA8D2", 3: "VILEA7D3", 4: "VILEA6D4", 5: "VILEA5D5", 6: "VILEA4D6", 7: "VILEA3D7", 8: "VILEA2D8" }
        },
        {
            frame: 'D', duration: 2, flip: true,
            angle: { 1: "VILEA1D1", 2: "VILEA8D2", 3: "VILEA7D3", 4: "VILEA6D4", 5: "VILEA5D5", 6: "VILEA4D6", 7: "VILEA3D7", 8: "VILEA2D8" }
        },
        {
            frame: 'E', duration: 2, flip: true,
            angle: { 1: "VILEB1E1", 2: "VILEB8E2", 3: "VILEB7E3", 4: "VILEB6E4", 5: "VILEB5E5", 6: "VILEB4E6", 7: "VILEB3E7", 8: "VILEB2E8" }
        },
        {
            frame: 'E', duration: 2, flip: true,
            angle: { 1: "VILEB1E1", 2: "VILEB8E2", 3: "VILEB7E3", 4: "VILEB6E4", 5: "VILEB5E5", 6: "VILEB4E6", 7: "VILEB3E7", 8: "VILEB2E8" }
        },
        {
            frame: 'F', duration: 2, flip: true,
            angle: { 1: "VILEC1F1", 2: "VILEC8F2", 3: "VILEC7F3", 4: "VILEC6F4", 5: "VILEC5F5", 6: "VILEC4F6", 7: "VILEC3F7", 8: "VILEC2F8" }
        },
        {
            frame: 'F', duration: 2, flip: true,
            angle: { 1: "VILEC1F1", 2: "VILEC8F2", 3: "VILEC7F3", 4: "VILEC6F4", 5: "VILEC5F5", 6: "VILEC4F6", 7: "VILEC3F7", 8: "VILEC2F8" }
        }
    ],

    // Missile: G (0) -> G (10) -> H (8) -> IJKLMN (8) -> O (8) -> P (20)
    Missile: [
        { frame: 'G', duration: 0, angle: { 1: "VILEG1", 2: "VILEG2", 3: "VILEG3", 4: "VILEG4", 5: "VILEG5", 6: "VILEG6", 7: "VILEG7", 8: "VILEG8" } },
        { frame: 'G', duration: 10, angle: { 1: "VILEG1", 2: "VILEG2", 3: "VILEG3", 4: "VILEG4", 5: "VILEG5", 6: "VILEG6", 7: "VILEG7", 8: "VILEG8" } },
        { frame: 'H', duration: 8, angle: { 1: "VILEH1", 2: "VILEH2", 3: "VILEH3", 4: "VILEH4", 5: "VILEH5", 6: "VILEH6", 7: "VILEH7", 8: "VILEH8" } },
        { frame: 'I', duration: 8, angle: { 1: "VILEI1", 2: "VILEI2", 3: "VILEI3", 4: "VILEI4", 5: "VILEI5", 6: "VILEI6", 7: "VILEI7", 8: "VILEI8" } },
        { frame: 'J', duration: 8, angle: { 1: "VILEJ1", 2: "VILEJ2", 3: "VILEJ3", 4: "VILEJ4", 5: "VILEJ5", 6: "VILEJ6", 7: "VILEJ7", 8: "VILEJ8" } },
        { frame: 'K', duration: 8, angle: { 1: "VILEK1", 2: "VILEK2", 3: "VILEK3", 4: "VILEK4", 5: "VILEK5", 6: "VILEK6", 7: "VILEK7", 8: "VILEK8" } },
        { frame: 'L', duration: 8, angle: { 1: "VILEL1", 2: "VILEL2", 3: "VILEL3", 4: "VILEL4", 5: "VILEL5", 6: "VILEL6", 7: "VILEL7", 8: "VILEL8" } },
        { frame: 'M', duration: 8, angle: { 1: "VILEM1", 2: "VILEM2", 3: "VILEM3", 4: "VILEM4", 5: "VILEM5", 6: "VILEM6", 7: "VILEM7", 8: "VILEM8" } },
        { frame: 'N', duration: 8, angle: { 1: "VILEN1", 2: "VILEN2", 3: "VILEN3", 4: "VILEN4", 5: "VILEN5", 6: "VILEN6", 7: "VILEN7", 8: "VILEN8" } },
        { frame: 'O', duration: 8, angle: { 1: "VILEO1", 2: "VILEO2", 3: "VILEO3", 4: "VILEO4", 5: "VILEO5", 6: "VILEO6", 7: "VILEO7", 8: "VILEO8" } },
        { frame: 'P', duration: 20, angle: { 1: "VILEP1", 2: "VILEP2", 3: "VILEP3", 4: "VILEP4", 5: "VILEP5", 6: "VILEP6", 7: "VILEP7", 8: "VILEP8" } }
    ],

    // Heal: VILE "[ \ ]" 10 (Fixed Windows names with _ for the middle frame to avoid issues with file naming)
    Heal: [
        { frame: '[', duration: 10, angle: { 1: "VILE[1", 2: "VILE[2", 3: "VILE[3", 4: "VILE[4", 5: "VILE[5", 6: "VILE[6", 7: "VILE[7", 8: "VILE[8" } },
        { frame: '\\', duration: 10, angle: { 1: "VILE_1", 2: "VILE_2", 3: "VILE_3", 4: "VILE_4", 5: "VILE_5", 6: "VILE_6", 7: "VILE_7", 8: "VILE_8" } },
        { frame: ']', duration: 10, angle: { 1: "VILE]1", 2: "VILE]2", 3: "VILE]3", 4: "VILE]4", 5: "VILE]5", 6: "VILE]6", 7: "VILE]7", 8: "VILE]8" } }
    ],

    // Pain: VILE Q 5, VILE Q 5
    Pain: [
        { frame: 'Q', duration: 5, angle: { 1: "VILEQ1", 2: "VILEQ2", 3: "VILEQ3", 4: "VILEQ4", 5: "VILEQ5", 6: "VILEQ6", 7: "VILEQ7", 8: "VILEQ8" } },
        { frame: 'Q', duration: 5, angle: { 1: "VILEQ1", 2: "VILEQ2", 3: "VILEQ3", 4: "VILEQ4", 5: "VILEQ5", 6: "VILEQ6", 7: "VILEQ7", 8: "VILEQ8" } }
    ],

    // Death: Q(7) -> R(7) -> S(7) -> TUVWXY(7) -> Z(-1)
    // Neutral direction sprites (with a 0 endpoint) fill all 8 corners to prevent code from breaking
    Death: [
        { frame: 'Q', duration: 7, angle: { 1: "VILEQ1", 2: "VILEQ2", 3: "VILEQ3", 4: "VILEQ4", 5: "VILEQ5", 6: "VILEQ6", 7: "VILEQ7", 8: "VILEQ8" } },
        { frame: 'R', duration: 7, angle: { 1: "VILER0", 2: "VILER0", 3: "VILER0", 4: "VILER0", 5: "VILER0", 6: "VILER0", 7: "VILER0", 8: "VILER0" } },
        { frame: 'S', duration: 7, angle: { 1: "VILES0", 2: "VILES0", 3: "VILES0", 4: "VILES0", 5: "VILES0", 6: "VILES0", 7: "VILES0", 8: "VILES0" } },
        { frame: 'T', duration: 7, angle: { 1: "VILET0", 2: "VILET0", 3: "VILET0", 4: "VILET0", 5: "VILET0", 6: "VILET0", 7: "VILET0", 8: "VILET0" } },
        { frame: 'U', duration: 7, angle: { 1: "VILEU0", 2: "VILEU0", 3: "VILEU0", 4: "VILEU0", 5: "VILEU0", 6: "VILEU0", 7: "VILEU0", 8: "VILEU0" } },
        { frame: 'V', duration: 7, angle: { 1: "VILEV0", 2: "VILEV0", 3: "VILEV0", 4: "VILEV0", 5: "VILEV0", 6: "VILEV0", 7: "VILEV0", 8: "VILEV0" } },
        { frame: 'W', duration: 7, angle: { 1: "VILEW0", 2: "VILEW0", 3: "VILEW0", 4: "VILEW0", 5: "VILEW0", 6: "VILEW0", 7: "VILEW0", 8: "VILEW0" } },
        { frame: 'X', duration: 7, angle: { 1: "VILEX0", 2: "VILEX0", 3: "VILEX0", 4: "VILEX0", 5: "VILEX0", 6: "VILEX0", 7: "VILEX0", 8: "VILEX0" } },
        { frame: 'Y', duration: 7, angle: { 1: "VILEY0", 2: "VILEY0", 3: "VILEY0", 4: "VILEY0", 5: "VILEY0", 6: "VILEY0", 7: "VILEY0", 8: "VILEY0" } },
        { frame: 'Z', duration: -1, angle: { 1: "VILEZ0", 2: "VILEZ0", 3: "VILEZ0", 4: "VILEZ0", 5: "VILEZ0", 6: "VILEZ0", 7: "VILEZ0", 8: "VILEZ0" } }
    ],

    // Raise: Raise state (usually the reverse of the death process, but we leave it empty or prepped)
    Raise: []
};