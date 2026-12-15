// src/services/midiContainerConverter.ts

export type DetectedMidiContainerFormat =
    | 'SMF'
    | 'RIFF-MIDI'
    | 'XMI'
    | 'HMP'
    | 'HMI'
    | 'MIDS'
    | 'MUS';

export interface ConvertedMidiResult {
    smfBuffer: ArrayBuffer;
    sourceFormat: DetectedMidiContainerFormat;
    formatLabel: string;
    title: string;
    author: string;
    copyrights: string[];
    comments: string[];
    hasXmiTriggers: boolean;
    sequenceCount: number;
    sequenceIndex: number;
    sequenceTitle: string;
}

export interface ConvertContainerOptions {
    /** Mute Miles XMIDI CC 119 = 0 layers via CC 11 = 0 (default: false — layers ON) */
    muteXmiTriggers?: boolean;
    /** Sequence index for multi-song XMI archives (default: 0) */
    xmiSequenceIndex?: number;
}

interface SmfBuildEvent {
    tick: number;
    priority: number; // 0: Meta/Tempo, 1: BankSelect, 2: ProgramChange, 3: CC/Pitch, 4: NoteOff, 5: NoteOn
    order: number;
    bytes: Uint8Array;
}

interface XmiSequenceEntry {
    evntStart: number;
    evntEnd: number;
    timbEntries: Array<{ patch: number; bank: number }>;
    name: string;
    author: string;
    copyrights: string[];
    comments: string[];
}

const textDecoder = new TextDecoder('windows-1252');
const textEncoder = new TextEncoder();

function decodeAscii(bytes: Uint8Array, start: number, end: number): string {
    if (end <= start) return '';
    return textDecoder
        .decode(bytes.subarray(start, end))
        .replace(/\0/g, '')
        .trim();
}

function matchTag(bytes: Uint8Array, offset: number, tag: string): boolean {
    if (offset < 0 || offset + tag.length > bytes.length) return false;
    for (let i = 0; i < tag.length; i++) {
        if (bytes[offset + i] !== tag.charCodeAt(i)) return false;
    }
    return true;
}

function encodeSmfVlq(value: number): number[] {
    let v = Math.max(0, Math.floor(value));
    const stack = [v & 0x7f];
    while ((v >>>= 7) > 0) {
        stack.push((v & 0x7f) | 0x80);
    }
    stack.reverse();
    return stack;
}

function readSmfVlq(bytes: Uint8Array, cursor: number, end: number): { value: number; next: number } {
    let value = 0;
    let pos = cursor;
    while (pos < end) {
        const b = bytes[pos++];
        value = (value << 7) | (b & 0x7f);
        if ((b & 0x80) === 0) break;
    }
    return { value, next: pos };
}

/**
 * HMI HMP uses inverted stop-bit (MSB=1 terminates) and little-endian 7-bit groups.
 */
function readHmpVlq(bytes: Uint8Array, cursor: number, end: number): { value: number; next: number } {
    let value = 0;
    let shift = 0;
    let pos = cursor;
    while (pos < end) {
        const b = bytes[pos++];
        value |= (b & 0x7f) << shift;
        shift += 7;
        if ((b & 0x80) !== 0) break;
    }
    return { value, next: pos };
}

function buildMetaBytes(metaType: number, payload: Uint8Array): Uint8Array {
    const lenVlq = encodeSmfVlq(payload.length);
    const out = new Uint8Array(2 + lenVlq.length + payload.length);
    out[0] = 0xff;
    out[1] = metaType & 0x7f;
    out.set(lenVlq, 2);
    out.set(payload, 2 + lenVlq.length);
    return out;
}

function buildTextMetaBytes(metaType: number, text: string): Uint8Array {
    return buildMetaBytes(metaType, textEncoder.encode(text));
}

function buildTempoMetaBytes(microsPerQuarter: number): Uint8Array {
    const mpq = Math.max(1, Math.round(microsPerQuarter));
    return new Uint8Array([
        0xff,
        0x51,
        0x03,
        (mpq >>> 16) & 0xff,
        (mpq >>> 8) & 0xff,
        mpq & 0xff
    ]);
}

function assembleSingleTrackSmf(
    ticksPerQuarter: number,
    events: SmfBuildEvent[],
    meta: {
        title: string;
        author: string;
        copyrights: string[];
        comments: string[];
    }
): ArrayBuffer {
    const injected: SmfBuildEvent[] = [];
    let injectOrder = -10000;

    if (meta.title) {
        injected.push({
            tick: 0,
            priority: 0,
            order: injectOrder++,
            bytes: buildTextMetaBytes(0x03, meta.title)
        });
    }
    for (const cp of meta.copyrights) {
        if (cp) {
            injected.push({
                tick: 0,
                priority: 0,
                order: injectOrder++,
                bytes: buildTextMetaBytes(0x02, cp)
            });
        }
    }
    if (meta.author) {
        injected.push({
            tick: 0,
            priority: 0,
            order: injectOrder++,
            bytes: buildTextMetaBytes(0x01, `Author: ${meta.author}`)
        });
    }
    for (const cmt of meta.comments) {
        if (cmt) {
            injected.push({
                tick: 0,
                priority: 0,
                order: injectOrder++,
                bytes: buildTextMetaBytes(0x01, cmt)
            });
        }
    }

    const allEvents = [...injected, ...events];
    allEvents.sort((a, b) => {
        if (a.tick !== b.tick) return a.tick - b.tick;
        if (a.priority !== b.priority) return a.priority - b.priority;
        return a.order - b.order;
    });

    const trackChunks: number[] = [];
    let lastTick = 0;

    for (const ev of allEvents) {
        const delta = Math.max(0, ev.tick - lastTick);
        lastTick = ev.tick;
        const vlq = encodeSmfVlq(delta);
        for (let i = 0; i < vlq.length; i++) {
            trackChunks.push(vlq[i]);
        }
        for (let i = 0; i < ev.bytes.length; i++) {
            trackChunks.push(ev.bytes[i]);
        }
    }

    // End of Track (0xFF 0x2F 0x00)
    trackChunks.push(0x00, 0xff, 0x2f, 0x00);

    const trackLen = trackChunks.length;
    const smf = new Uint8Array(14 + 8 + trackLen);
    const view = new DataView(smf.buffer);

    // MThd header (Format 0, 1 track)
    smf[0] = 0x4d;
    smf[1] = 0x54;
    smf[2] = 0x68;
    smf[3] = 0x64;
    view.setUint32(4, 6, false);
    view.setUint16(8, 0, false);
    view.setUint16(10, 1, false);
    view.setUint16(12, Math.max(1, Math.min(0x7fff, Math.round(ticksPerQuarter))), false);

    // MTrk header
    smf[14] = 0x4d;
    smf[15] = 0x54;
    smf[16] = 0x72;
    smf[17] = 0x6b;
    view.setUint32(18, trackLen, false);
    smf.set(trackChunks, 22);

    return smf.buffer;
}

export function detectMidiContainerFormat(buffer: ArrayBuffer): DetectedMidiContainerFormat {
    const bytes = new Uint8Array(buffer);
    if (matchTag(bytes, 0, 'MThd')) return 'SMF';
    if (matchTag(bytes, 0, 'RIFF')) {
        if (matchTag(bytes, 8, 'MIDS')) return 'MIDS';
        return 'RIFF-MIDI';
    }
    if (matchTag(bytes, 0, 'FORM') && (matchTag(bytes, 8, 'XDIR') || matchTag(bytes, 8, 'XMID'))) {
        return 'XMI';
    }
    if (matchTag(bytes, 0, 'HMIMIDIP')) return 'HMP';
    if (matchTag(bytes, 0, 'HMI-MIDISONG061595')) return 'HMI';
    if (matchTag(bytes, 0, 'MUS\x1a')) return 'MUS';
    return 'SMF';
}

/* ============================================================================
 * 1. RIFF MIDI (.rmi)
 * ========================================================================== */
function parseRiffMidiContainer(buffer: ArrayBuffer): ConvertedMidiResult {
    const bytes = new Uint8Array(buffer);
    const view = new DataView(buffer);

    let smfBuffer: ArrayBuffer | null = null;
    let title = '';
    let author = '';
    const copyrights: string[] = [];
    const comments: string[] = [];

    let offset = 12;
    while (offset + 8 <= bytes.length) {
        const chunkSize = view.getUint32(offset + 4, true);
        const dataStart = offset + 8;
        const dataEnd = Math.min(bytes.length, dataStart + chunkSize);

        if (matchTag(bytes, offset, 'data') && matchTag(bytes, dataStart, 'MThd')) {
            smfBuffer = buffer.slice(dataStart, dataEnd);
        } else if (matchTag(bytes, offset, 'LIST') && matchTag(bytes, dataStart, 'INFO')) {
            let sub = dataStart + 4;
            while (sub + 8 <= dataEnd) {
                const subSize = view.getUint32(sub + 4, true);
                const subStart = sub + 8;
                const subEnd = Math.min(dataEnd, subStart + subSize);
                const text = decodeAscii(bytes, subStart, subEnd);

                if (matchTag(bytes, sub, 'INAM') && text) title = text;
                else if (matchTag(bytes, sub, 'IART') && text) author = text;
                else if (matchTag(bytes, sub, 'ICOP') && text) copyrights.push(text);
                else if (matchTag(bytes, sub, 'ICMT') && text) comments.push(text);

                sub = subEnd + (subSize % 2);
            }
        }

        offset = dataEnd + (chunkSize % 2);
    }

    return {
        smfBuffer: smfBuffer ?? buffer,
        sourceFormat: 'RIFF-MIDI',
        formatLabel: 'RIFF MIDI (RMI)',
        title,
        author,
        copyrights,
        comments,
        hasXmiTriggers: false,
        sequenceCount: 1,
        sequenceIndex: 0,
        sequenceTitle: title
    };
}

/* ============================================================================
 * 2. Miles Sound System / AIL Extended MIDI (.xmi)
 * ========================================================================== */
function parseXmiContainer(
    buffer: ArrayBuffer,
    options: ConvertContainerOptions
): ConvertedMidiResult {
    const bytes = new Uint8Array(buffer);
    const view = new DataView(buffer);
    const muteXmiTriggers = options.muteXmiTriggers ?? false;
    const requestedSeqIndex = Math.max(0, options.xmiSequenceIndex ?? 0);

    const outerTimbEntries: Array<{ patch: number; bank: number }> = [];
    const sequences: XmiSequenceEntry[] = [];
    let outerTitle = '';
    let outerAuthor = '';
    const outerCopyrights: string[] = [];
    const outerComments: string[] = [];

    const scanIff = (start: number, end: number, currentSeq: XmiSequenceEntry | null) => {
        let pos = start;
        while (pos + 8 <= end) {
            const size = view.getUint32(pos + 4, false);
            const bodyStart = pos + 8;
            const bodyEnd = Math.min(end, bodyStart + size);

            if ((matchTag(bytes, pos, 'FORM') || matchTag(bytes, pos, 'CAT ')) && bodyStart + 4 <= bodyEnd) {
                const isFormXmid = matchTag(bytes, pos, 'FORM') && matchTag(bytes, bodyStart, 'XMID');
                if (isFormXmid) {
                    const seqEntry: XmiSequenceEntry = {
                        evntStart: -1,
                        evntEnd: -1,
                        timbEntries: [],
                        name: '',
                        author: '',
                        copyrights: [],
                        comments: []
                    };
                    scanIff(bodyStart + 4, bodyEnd, seqEntry);
                    if (seqEntry.evntStart >= 0) {
                        sequences.push(seqEntry);
                    }
                } else {
                    scanIff(bodyStart + 4, bodyEnd, currentSeq);
                }
            } else if (matchTag(bytes, pos, 'TIMB') && bodyStart + 2 <= bodyEnd) {
                const count = view.getUint16(bodyStart, true);
                let p = bodyStart + 2;
                const targetTimb = currentSeq ? currentSeq.timbEntries : outerTimbEntries;
                for (let i = 0; i < count && p + 2 <= bodyEnd; i++, p += 2) {
                    targetTimb.push({ patch: bytes[p], bank: bytes[p + 1] });
                }
            } else if (matchTag(bytes, pos, 'EVNT')) {
                if (currentSeq) {
                    currentSeq.evntStart = bodyStart;
                    currentSeq.evntEnd = bodyEnd;
                } else {
                    sequences.push({
                        evntStart: bodyStart,
                        evntEnd: bodyEnd,
                        timbEntries: [],
                        name: '',
                        author: '',
                        copyrights: [],
                        comments: []
                    });
                }
            } else if (matchTag(bytes, pos, 'NAME')) {
                const t = decodeAscii(bytes, bodyStart, bodyEnd);
                if (t) {
                    if (currentSeq && !currentSeq.name) currentSeq.name = t;
                    else if (!currentSeq && !outerTitle) outerTitle = t;
                }
            } else if (matchTag(bytes, pos, 'AUTH')) {
                const t = decodeAscii(bytes, bodyStart, bodyEnd);
                if (t) {
                    if (currentSeq && !currentSeq.author) currentSeq.author = t;
                    else if (!currentSeq && !outerAuthor) outerAuthor = t;
                }
            } else if (matchTag(bytes, pos, '(c) ')) {
                const t = decodeAscii(bytes, bodyStart, bodyEnd);
                if (t) {
                    if (currentSeq) currentSeq.copyrights.push(t);
                    else outerCopyrights.push(t);
                }
            } else if (matchTag(bytes, pos, 'ANNO') || matchTag(bytes, pos, 'TEXT')) {
                const t = decodeAscii(bytes, bodyStart, bodyEnd);
                if (t) {
                    if (currentSeq) currentSeq.comments.push(t);
                    else outerComments.push(t);
                }
            }

            pos = bodyEnd + (size % 2);
        }
    };

    scanIff(0, bytes.length, null);

    if (sequences.length === 0) {
        throw new Error('Invalid XMI file: missing EVNT chunk.');
    }

    const safeSeqIndex = Math.min(requestedSeqIndex, sequences.length - 1);
    const chosen = sequences[safeSeqIndex];
    const timbEntries = chosen.timbEntries.length > 0 ? chosen.timbEntries : outerTimbEntries;

    let sequenceTitle = chosen.name;
    let title = chosen.name || outerTitle;
    const author = chosen.author || outerAuthor;
    const copyrights = [...outerCopyrights, ...chosen.copyrights];
    const comments = [...outerComments, ...chosen.comments];

    const events: SmfBuildEvent[] = [];
    let order = 0;
    let absTick = 0;
    let hasXmiTriggers = false;
    let cursor = chosen.evntStart;

    while (cursor < chosen.evntEnd) {
        // In XMI, consecutive bytes < 0x80 are summed as delta ticks
        while (cursor < chosen.evntEnd && (bytes[cursor] & 0x80) === 0) {
            absTick += bytes[cursor++];
        }
        if (cursor >= chosen.evntEnd) break;

        const status = bytes[cursor++];
        const msgType = status & 0xf0;
        const ch = status & 0x0f;

        if (status === 0xff) {
            if (cursor >= chosen.evntEnd) break;
            const metaType = bytes[cursor++];
            const lenInfo = readSmfVlq(bytes, cursor, chosen.evntEnd);
            cursor = lenInfo.next;
            const payloadEnd = Math.min(chosen.evntEnd, cursor + lenInfo.value);

            if (metaType === 0x2f) {
                break;
            }

            const payload = bytes.slice(cursor, payloadEnd);
            if (metaType === 0x03) {
                const metaTitle = decodeAscii(payload, 0, payload.length);
                if (metaTitle) {
                    if (!sequenceTitle) sequenceTitle = metaTitle;
                    if (!title) title = metaTitle;
                }
            } else if (metaType === 0x02) {
                const cp = decodeAscii(payload, 0, payload.length);
                if (cp) copyrights.push(cp);
            } else if (metaType === 0x01) {
                const cmt = decodeAscii(payload, 0, payload.length);
                if (cmt) comments.push(cmt);
            }

            events.push({
                tick: absTick,
                priority: 0,
                order: order++,
                bytes: buildMetaBytes(metaType, payload)
            });
            cursor = payloadEnd;
        } else if (status === 0xf0 || status === 0xf7) {
            const lenInfo = readSmfVlq(bytes, cursor, chosen.evntEnd);
            cursor = lenInfo.next;
            const payloadEnd = Math.min(chosen.evntEnd, cursor + lenInfo.value);
            const payload = bytes.slice(cursor, payloadEnd);
            const vlq = encodeSmfVlq(payload.length);
            const sysex = new Uint8Array(1 + vlq.length + payload.length);
            sysex[0] = status;
            sysex.set(vlq, 1);
            sysex.set(payload, 1 + vlq.length);
            events.push({ tick: absTick, priority: 3, order: order++, bytes: sysex });
            cursor = payloadEnd;
        } else if (msgType === 0x90) {
            if (cursor + 1 >= chosen.evntEnd) break;
            const note = bytes[cursor++] & 0x7f;
            const vel = bytes[cursor++] & 0x7f;
            const durInfo = readSmfVlq(bytes, cursor, chosen.evntEnd);
            cursor = durInfo.next;

            events.push({
                tick: absTick,
                priority: vel > 0 ? 5 : 4,
                order: order++,
                bytes: new Uint8Array([0x90 | ch, note, vel])
            });

            if (vel > 0) {
                events.push({
                    tick: absTick + durInfo.value,
                    priority: 4,
                    order: order++,
                    bytes: new Uint8Array([0x80 | ch, note, 0x40])
                });
            }
        } else if (msgType === 0xb0) {
            if (cursor + 1 >= chosen.evntEnd) break;
            const cc = bytes[cursor++] & 0x7f;
            const val = bytes[cursor++] & 0x7f;

            if (cc === 114) {
                // Miles AIL3 Patch Bank Select -> emit GM Bank Select MSB (CC 0)
                events.push({
                    tick: absTick,
                    priority: 1,
                    order: order++,
                    bytes: new Uint8Array([0xb0 | ch, 0x00, val])
                });
            } else if (cc === 119) {
                hasXmiTriggers = true;
                if (muteXmiTriggers) {
                    events.push({
                        tick: absTick,
                        priority: 3,
                        order: order++,
                        bytes: new Uint8Array([0xb0 | ch, 0x0b, val === 0 ? 0x00 : 0x7f])
                    });
                }
            }

            events.push({
                tick: absTick,
                priority: cc === 0 || cc === 32 ? 1 : 3,
                order: order++,
                bytes: new Uint8Array([0xb0 | ch, cc, val])
            });
        } else if (msgType === 0xc0) {
            if (cursor >= chosen.evntEnd) break;
            const prog = bytes[cursor++] & 0x7f;
            const timb = timbEntries.find(t => t.patch === prog);
            if (timb && timb.bank > 0) {
                events.push({
                    tick: absTick,
                    priority: 1,
                    order: order++,
                    bytes: new Uint8Array([0xb0 | ch, 0x00, timb.bank & 0x7f])
                });
            }
            events.push({
                tick: absTick,
                priority: 2,
                order: order++,
                bytes: new Uint8Array([0xc0 | ch, prog])
            });
        } else if (msgType === 0xd0) {
            if (cursor >= chosen.evntEnd) break;
            const pressure = bytes[cursor++] & 0x7f;
            events.push({
                tick: absTick,
                priority: 3,
                order: order++,
                bytes: new Uint8Array([0xd0 | ch, pressure])
            });
        } else if (msgType === 0x80 || msgType === 0xa0 || msgType === 0xe0) {
            if (cursor + 1 >= chosen.evntEnd) break;
            const d1 = bytes[cursor++] & 0x7f;
            const d2 = bytes[cursor++] & 0x7f;
            events.push({
                tick: absTick,
                priority: msgType === 0x80 ? 4 : 3,
                order: order++,
                bytes: new Uint8Array([msgType | ch, d1, d2])
            });
        } else {
            break;
        }
    }

    // XMI uses fixed 120 Hz base clock (60 ticks/quarter at 120 BPM)
    const smfBuffer = assembleSingleTrackSmf(60, events, {
        title,
        author,
        copyrights,
        comments
    });

    const formatLabel =
        sequences.length > 1
            ? `MILES XMIDI (${safeSeqIndex + 1}/${sequences.length} SEQ)`
            : 'MILES XMIDI (XMI)';

    return {
        smfBuffer,
        sourceFormat: 'XMI',
        formatLabel,
        title,
        author,
        copyrights,
        comments,
        hasXmiTriggers,
        sequenceCount: sequences.length,
        sequenceIndex: safeSeqIndex,
        sequenceTitle
    };
}

/* ============================================================================
 * 3. HMI HMIMIDIP (.hmp — Descent, Descent II, Daggerfall, Warcraft)
 * ========================================================================== */
function parseHmpContainer(buffer: ArrayBuffer): ConvertedMidiResult {
    const bytes = new Uint8Array(buffer);
    const view = new DataView(buffer);

    if (bytes.length < 0x310 || !matchTag(bytes, 0, 'HMIMIDIP')) {
        throw new Error('Invalid HMIMIDIP (.hmp) header.');
    }

    const isV2 = matchTag(bytes, 8, '013195');
    const numChunks = view.getUint32(0x30, true);
    const rawDivision = view.getUint32(0x34, true);
    const ticksPerQuarter = rawDivision > 0 && rawDivision <= 960 ? rawDivision : 60;

    let cursor = isV2 ? 0x388 : 0x308;
    const events: SmfBuildEvent[] = [];
    let order = 0;
    let title = '';
    const copyrights: string[] = [];
    const comments: string[] = [];

    // Default HMI SOS clock is 120 Hz (ticksPerQuarter * 1,000,000 / 120 µs per quarter)
    const defaultMpq = Math.round((ticksPerQuarter / 120) * 1_000_000);
    events.push({
        tick: 0,
        priority: 0,
        order: order++,
        bytes: buildTempoMetaBytes(defaultMpq)
    });

    const maxChunks = Math.min(Math.max(1, numChunks), 64);
    for (let chunkIdx = 0; chunkIdx < maxChunks && cursor + 12 <= bytes.length; chunkIdx++) {
        const chunkLen = view.getUint32(cursor + 4, true);
        if (chunkLen < 12 || cursor + chunkLen > bytes.length) break;

        const trackStart = cursor + 12;
        const trackEnd = cursor + chunkLen;
        cursor = trackEnd;

        let pos = trackStart;
        let absTick = 0;

        while (pos < trackEnd) {
            const deltaInfo = readHmpVlq(bytes, pos, trackEnd);
            absTick += deltaInfo.value;
            pos = deltaInfo.next;
            if (pos >= trackEnd) break;

            const status = bytes[pos++];
            const msgType = status & 0xf0;
            const ch = status & 0x0f;

            if (status === 0xff) {
                if (pos >= trackEnd) break;
                const metaType = bytes[pos++];
                const lenInfo = readHmpVlq(bytes, pos, trackEnd);
                pos = lenInfo.next;
                const payloadEnd = Math.min(trackEnd, pos + lenInfo.value);

                if (metaType === 0x2f) {
                    break;
                }

                const payload = bytes.slice(pos, payloadEnd);
                if (metaType === 0x03 && !title) {
                    title = decodeAscii(payload, 0, payload.length);
                } else if (metaType === 0x02) {
                    const cp = decodeAscii(payload, 0, payload.length);
                    if (cp) copyrights.push(cp);
                } else if (metaType === 0x01) {
                    const cmt = decodeAscii(payload, 0, payload.length);
                    if (cmt) comments.push(cmt);
                }

                events.push({
                    tick: absTick,
                    priority: 0,
                    order: order++,
                    bytes: buildMetaBytes(metaType, payload)
                });
                pos = payloadEnd;
            } else if (status === 0xf0 || status === 0xf7) {
                const lenInfo = readHmpVlq(bytes, pos, trackEnd);
                pos = lenInfo.next;
                const payloadEnd = Math.min(trackEnd, pos + lenInfo.value);
                const payload = bytes.slice(pos, payloadEnd);
                const vlq = encodeSmfVlq(payload.length);
                const sysex = new Uint8Array(1 + vlq.length + payload.length);
                sysex[0] = status;
                sysex.set(vlq, 1);
                sysex.set(payload, 1 + vlq.length);
                events.push({ tick: absTick, priority: 3, order: order++, bytes: sysex });
                pos = payloadEnd;
            } else if (msgType === 0xc0 || msgType === 0xd0) {
                if (pos >= trackEnd) break;
                const d1 = bytes[pos++] & 0x7f;
                events.push({
                    tick: absTick,
                    priority: msgType === 0xc0 ? 2 : 3,
                    order: order++,
                    bytes: new Uint8Array([msgType | ch, d1])
                });
            } else if (
                msgType === 0x80 ||
                msgType === 0x90 ||
                msgType === 0xa0 ||
                msgType === 0xb0 ||
                msgType === 0xe0
            ) {
                if (pos + 1 >= trackEnd) break;
                const d1 = bytes[pos++] & 0x7f;
                const d2 = bytes[pos++] & 0x7f;

                // Skip internal HMI loop/branch controllers (CC 110..119) so GM/GS/MT-32 synths stay clean
                if (msgType === 0xb0 && d1 >= 110 && d1 <= 119) {
                    continue;
                }

                let priority = 3;
                if (msgType === 0xb0 && (d1 === 0 || d1 === 32)) priority = 1;
                else if (msgType === 0x80 || (msgType === 0x90 && d2 === 0)) priority = 4;
                else if (msgType === 0x90) priority = 5;

                events.push({
                    tick: absTick,
                    priority,
                    order: order++,
                    bytes: new Uint8Array([msgType | ch, d1, d2])
                });
            } else {
                break;
            }
        }
    }

    const smfBuffer = assembleSingleTrackSmf(ticksPerQuarter, events, {
        title,
        author: '',
        copyrights,
        comments
    });

    return {
        smfBuffer,
        sourceFormat: 'HMP',
        formatLabel: 'HMI HMIMIDIP (HMP)',
        title,
        author: '',
        copyrights,
        comments,
        hasXmiTriggers: false,
        sequenceCount: 1,
        sequenceIndex: 0,
        sequenceTitle: title
    };
}

/* ============================================================================
 * 4. HMI-MIDISONG061595 (.hmi — Duke Nukem 3D, Redneck Rampage, Arena)
 * ========================================================================== */
function parseHmiContainer(buffer: ArrayBuffer): ConvertedMidiResult {
    const bytes = new Uint8Array(buffer);
    const view = new DataView(buffer);

    if (bytes.length < 0xf0 || !matchTag(bytes, 0, 'HMI-MIDISONG061595')) {
        throw new Error('Invalid HMI-MIDISONG061595 (.hmi) header.');
    }

    const rawDivision = view.getUint16(0x30, true);
    const ticksPerQuarter = rawDivision > 0 ? rawDivision : 120;
    const rawTempo = view.getUint32(0x34, true);
    const initialMpq = rawTempo > 1000 ? rawTempo : 500000;
    const numTracks = Math.min(view.getUint32(0xe4, true), 64);
    const trackDirOffset = view.getUint32(0xe8, true);

    const trackOffsets: number[] = [];
    for (let i = 0; i < numTracks; i++) {
        const ptrPos = trackDirOffset + i * 4;
        if (ptrPos + 4 > bytes.length) break;
        const off = view.getUint32(ptrPos, true);
        if (off > 0 && off < bytes.length) {
            trackOffsets.push(off);
        }
    }

    const events: SmfBuildEvent[] = [];
    let order = 0;
    let title = '';
    const copyrights: string[] = [];
    const comments: string[] = [];

    events.push({
        tick: 0,
        priority: 0,
        order: order++,
        bytes: buildTempoMetaBytes(initialMpq)
    });

    for (let t = 0; t < trackOffsets.length; t++) {
        const trkStart = trackOffsets[t];
        const trkEnd = t + 1 < trackOffsets.length ? trackOffsets[t + 1] : bytes.length;
        if (!matchTag(bytes, trkStart, 'HMI-MIDITRACK') || trkStart + 0x5b > trkEnd) continue;

        const relDataStart = view.getUint32(trkStart + 0x57, true);
        let pos =
            relDataStart >= 0x10 && trkStart + relDataStart < trkEnd
                ? trkStart + relDataStart
                : trkStart + 0x5b;

        let absTick = 0;
        let runningStatus = 0;

        while (pos < trkEnd) {
            const deltaInfo = readSmfVlq(bytes, pos, trkEnd);
            absTick += deltaInfo.value;
            pos = deltaInfo.next;
            if (pos >= trkEnd) break;

            let status = bytes[pos];
            if ((status & 0x80) !== 0) {
                pos++;
                if (status < 0xf0) runningStatus = status;
                else if (status === 0xff || status === 0xf0 || status === 0xf7) runningStatus = 0;
            } else {
                if (runningStatus === 0) break;
                status = runningStatus;
            }

            if (status === 0xff) {
                if (pos >= trkEnd) break;
                const metaType = bytes[pos++];
                const lenInfo = readSmfVlq(bytes, pos, trkEnd);
                pos = lenInfo.next;
                const payloadEnd = Math.min(trkEnd, pos + lenInfo.value);

                if (metaType === 0x2f) break;

                const payload = bytes.slice(pos, payloadEnd);
                if (metaType === 0x03 && !title) title = decodeAscii(payload, 0, payload.length);
                else if (metaType === 0x02) {
                    const cp = decodeAscii(payload, 0, payload.length);
                    if (cp) copyrights.push(cp);
                } else if (metaType === 0x01) {
                    const cmt = decodeAscii(payload, 0, payload.length);
                    if (cmt) comments.push(cmt);
                }

                events.push({
                    tick: absTick,
                    priority: 0,
                    order: order++,
                    bytes: buildMetaBytes(metaType, payload)
                });
                pos = payloadEnd;
            } else if (status === 0xfe) {
                // HMI proprietary track extension event
                if (pos >= trkEnd) break;
                const subType = bytes[pos++];
                if (subType === 0x10) {
                    if (pos >= trkEnd) break;
                    const extLen = bytes[pos++];
                    pos = Math.min(trkEnd, pos + extLen + 2);
                } else if (subType === 0x12 || subType === 0x13) {
                    pos = Math.min(trkEnd, pos + 2);
                } else if (subType === 0x14 || subType === 0x15) {
                    pos = Math.min(trkEnd, pos + 6);
                } else {
                    pos = Math.min(trkEnd, pos + 1);
                }
            } else if (status === 0xf0 || status === 0xf7) {
                const lenInfo = readSmfVlq(bytes, pos, trkEnd);
                pos = lenInfo.next;
                const payloadEnd = Math.min(trkEnd, pos + lenInfo.value);
                const payload = bytes.slice(pos, payloadEnd);
                const vlq = encodeSmfVlq(payload.length);
                const sysex = new Uint8Array(1 + vlq.length + payload.length);
                sysex[0] = status;
                sysex.set(vlq, 1);
                sysex.set(payload, 1 + vlq.length);
                events.push({ tick: absTick, priority: 3, order: order++, bytes: sysex });
                pos = payloadEnd;
            } else {
                const msgType = status & 0xf0;
                const ch = status & 0x0f;

                if (msgType === 0x90) {
                    if (pos + 1 >= trkEnd) break;
                    const note = bytes[pos++] & 0x7f;
                    const vel = bytes[pos++] & 0x7f;
                    const durInfo = readSmfVlq(bytes, pos, trkEnd);
                    pos = durInfo.next;

                    events.push({
                        tick: absTick,
                        priority: vel > 0 ? 5 : 4,
                        order: order++,
                        bytes: new Uint8Array([0x90 | ch, note, vel])
                    });

                    if (vel > 0 && durInfo.value > 0) {
                        events.push({
                            tick: absTick + durInfo.value,
                            priority: 4,
                            order: order++,
                            bytes: new Uint8Array([0x80 | ch, note, 0x40])
                        });
                    }
                } else if (msgType === 0xc0 || msgType === 0xd0) {
                    if (pos >= trkEnd) break;
                    const d1 = bytes[pos++] & 0x7f;
                    events.push({
                        tick: absTick,
                        priority: msgType === 0xc0 ? 2 : 3,
                        order: order++,
                        bytes: new Uint8Array([msgType | ch, d1])
                    });
                } else if (msgType === 0x80 || msgType === 0xa0 || msgType === 0xb0 || msgType === 0xe0) {
                    if (pos + 1 >= trkEnd) break;
                    const d1 = bytes[pos++] & 0x7f;
                    const d2 = bytes[pos++] & 0x7f;
                    events.push({
                        tick: absTick,
                        priority: msgType === 0xb0 && (d1 === 0 || d1 === 32) ? 1 : msgType === 0x80 ? 4 : 3,
                        order: order++,
                        bytes: new Uint8Array([msgType | ch, d1, d2])
                    });
                } else {
                    break;
                }
            }
        }
    }

    const smfBuffer = assembleSingleTrackSmf(ticksPerQuarter, events, {
        title,
        author: '',
        copyrights,
        comments
    });

    return {
        smfBuffer,
        sourceFormat: 'HMI',
        formatLabel: 'HMI MIDISONG (HMI)',
        title,
        author: '',
        copyrights,
        comments,
        hasXmiTriggers: false,
        sequenceCount: 1,
        sequenceIndex: 0,
        sequenceTitle: title
    };
}

/* ============================================================================
 * 5. Microsoft RIFF MIDS (.mds / .mids — Windows 95 MIDI Stream)
 * ========================================================================== */
function parseMidsContainer(buffer: ArrayBuffer): ConvertedMidiResult {
    const bytes = new Uint8Array(buffer);
    const view = new DataView(buffer);

    let ticksPerQuarter = 120;
    let flags = 0;
    let dataStart = -1;
    let dataEnd = -1;

    let offset = 12;
    while (offset + 8 <= bytes.length) {
        const size = view.getUint32(offset + 4, true);
        const bodyStart = offset + 8;
        const bodyEnd = Math.min(bytes.length, bodyStart + size);

        if (matchTag(bytes, offset, 'fmt ') && bodyStart + 12 <= bodyEnd) {
            const div = view.getUint32(bodyStart, true);
            if (div > 0) ticksPerQuarter = div;
            flags = view.getUint32(bodyStart + 8, true);
        } else if (matchTag(bytes, offset, 'data')) {
            dataStart = bodyStart;
            dataEnd = bodyEnd;
        }

        offset = bodyEnd + (size % 2);
    }

    if (dataStart < 0 || dataStart + 4 > dataEnd) {
        throw new Error('Invalid MIDS file: missing data chunk.');
    }

    const hasStreamId = (flags & 1) === 0;
    const numBlocks = view.getUint32(dataStart, true);
    let pos = dataStart + 4;
    const events: SmfBuildEvent[] = [];
    let order = 0;

    for (let b = 0; b < numBlocks && pos + 8 <= dataEnd; b++) {
        let absTick = view.getUint32(pos, true);
        const blockLen = view.getUint32(pos + 4, true);
        pos += 8;
        const blockEnd = Math.min(dataEnd, pos + blockLen);

        while (pos + (hasStreamId ? 12 : 8) <= blockEnd) {
            const delta = view.getUint32(pos, true);
            pos += 4;
            if (hasStreamId) pos += 4;
            const dwEvent = view.getUint32(pos, true);
            pos += 4;

            absTick += delta;
            const evType = (dwEvent >>> 24) & 0xff;

            if (evType === 0x00) {
                const status = dwEvent & 0xff;
                const msgType = status & 0xf0;
                const d1 = (dwEvent >>> 8) & 0x7f;
                const d2 = (dwEvent >>> 16) & 0x7f;

                if (msgType === 0xc0 || msgType === 0xd0) {
                    events.push({
                        tick: absTick,
                        priority: msgType === 0xc0 ? 2 : 3,
                        order: order++,
                        bytes: new Uint8Array([status, d1])
                    });
                } else if (msgType >= 0x80 && msgType <= 0xe0) {
                    events.push({
                        tick: absTick,
                        priority: msgType === 0x80 || (msgType === 0x90 && d2 === 0) ? 4 : msgType === 0x90 ? 5 : 3,
                        order: order++,
                        bytes: new Uint8Array([status, d1, d2])
                    });
                }
            } else if (evType === 0x01) {
                const mpq = dwEvent & 0x00ffffff;
                if (mpq > 0) {
                    events.push({
                        tick: absTick,
                        priority: 0,
                        order: order++,
                        bytes: buildTempoMetaBytes(mpq)
                    });
                }
            } else if ((evType & 0x80) !== 0) {
                const payloadLen = dwEvent & 0x00ffffff;
                const padded = (payloadLen + 3) & ~3;
                pos = Math.min(blockEnd, pos + padded);
            }
        }

        pos = blockEnd;
    }

    const smfBuffer = assembleSingleTrackSmf(ticksPerQuarter, events, {
        title: '',
        author: '',
        copyrights: [],
        comments: []
    });

    return {
        smfBuffer,
        sourceFormat: 'MIDS',
        formatLabel: 'RIFF MIDI STREAM (MIDS)',
        title: '',
        author: '',
        copyrights: [],
        comments: [],
        hasXmiTriggers: false,
        sequenceCount: 1,
        sequenceIndex: 0,
        sequenceTitle: ''
    };
}

/* ============================================================================
 * 6. id Software DMX MUS (.mus — Doom, Doom II, Heretic, Hexen, Strife)
 * ========================================================================== */
const MUS_TO_GM_CC: Record<number, number> = {
    0: 0,   // Patch Bank Select
    1: 1,   // Modulation
    2: 7,   // Volume
    3: 10,  // Pan
    4: 11,  // Expression
    5: 91,  // Reverb Depth
    6: 93,  // Chorus Depth
    7: 64,  // Sustain Pedal
    8: 67,  // Soft Pedal
    9: 120  // All Sounds Off
};

function parseMusContainer(buffer: ArrayBuffer): ConvertedMidiResult {
    const bytes = new Uint8Array(buffer);
    const view = new DataView(buffer);

    if (bytes.length < 16 || !matchTag(bytes, 0, 'MUS\x1a')) {
        throw new Error('Invalid DMX MUS header.');
    }

    const scoreLen = view.getUint16(4, true);
    const scoreStart = view.getUint16(6, true);
    const scoreEnd = Math.min(bytes.length, scoreStart + scoreLen);

    const channelLastVolume = new Uint8Array(16).fill(100);
    const mapMusChannel = (musCh: number): number => {
        if (musCh === 15) return 9;
        if (musCh >= 9) return musCh + 1;
        return musCh;
    };

    const events: SmfBuildEvent[] = [];
    let order = 0;
    let absTick = 0;
    let pos = scoreStart;

    // DMX engine runs at 140 Hz -> 70 ticks/quarter at 120 BPM (500,000 µs/quarter)
    events.push({
        tick: 0,
        priority: 0,
        order: order++,
        bytes: buildTempoMetaBytes(500000)
    });

    while (pos < scoreEnd) {
        const desc = bytes[pos++];
        const isLast = (desc & 0x80) !== 0;
        const evType = (desc >>> 4) & 0x07;
        const gmCh = mapMusChannel(desc & 0x0f);

        if (evType === 0) {
            if (pos >= scoreEnd) break;
            const note = bytes[pos++] & 0x7f;
            events.push({
                tick: absTick,
                priority: 4,
                order: order++,
                bytes: new Uint8Array([0x80 | gmCh, note, 0x40])
            });
        } else if (evType === 1) {
            if (pos >= scoreEnd) break;
            const noteByte = bytes[pos++];
            const note = noteByte & 0x7f;
            let vel = channelLastVolume[gmCh];
            if ((noteByte & 0x80) !== 0 && pos < scoreEnd) {
                vel = bytes[pos++] & 0x7f;
                channelLastVolume[gmCh] = vel;
            }
            events.push({
                tick: absTick,
                priority: 5,
                order: order++,
                bytes: new Uint8Array([0x90 | gmCh, note, vel])
            });
        } else if (evType === 2) {
            if (pos >= scoreEnd) break;
            const bend8 = bytes[pos++];
            const bend14 = Math.min(0x3fff, bend8 << 6);
            events.push({
                tick: absTick,
                priority: 3,
                order: order++,
                bytes: new Uint8Array([0xe0 | gmCh, bend14 & 0x7f, (bend14 >>> 7) & 0x7f])
            });
        } else if (evType === 3) {
            if (pos >= scoreEnd) break;
            const sysEv = bytes[pos++] & 0x7f;
            const gmCc = sysEv === 10 ? 120 : sysEv === 11 ? 123 : sysEv === 14 ? 121 : -1;
            if (gmCc >= 0) {
                events.push({
                    tick: absTick,
                    priority: 3,
                    order: order++,
                    bytes: new Uint8Array([0xb0 | gmCh, gmCc, 0x00])
                });
            }
        } else if (evType === 4) {
            if (pos + 1 >= scoreEnd) break;
            const ctrl = bytes[pos++] & 0x7f;
            const val = bytes[pos++] & 0x7f;
            if (ctrl === 0) {
                events.push({
                    tick: absTick,
                    priority: 2,
                    order: order++,
                    bytes: new Uint8Array([0xc0 | gmCh, val])
                });
            } else if (ctrl in MUS_TO_GM_CC) {
                const gmCc = MUS_TO_GM_CC[ctrl];
                events.push({
                    tick: absTick,
                    priority: gmCc === 0 ? 1 : 3,
                    order: order++,
                    bytes: new Uint8Array([0xb0 | gmCh, gmCc, val])
                });
            }
        } else if (evType === 6) {
            break;
        }

        if (isLast) {
            const deltaInfo = readSmfVlq(bytes, pos, scoreEnd);
            absTick += deltaInfo.value;
            pos = deltaInfo.next;
        }
    }

    const trailingMeta = scoreEnd < bytes.length ? decodeAscii(bytes, scoreEnd, bytes.length) : '';
    const comments = trailingMeta ? [trailingMeta] : [];

    const smfBuffer = assembleSingleTrackSmf(70, events, {
        title: '',
        author: '',
        copyrights: [],
        comments
    });

    return {
        smfBuffer,
        sourceFormat: 'MUS',
        formatLabel: 'DMX MUS (DOOM)',
        title: '',
        author: '',
        copyrights: [],
        comments,
        hasXmiTriggers: false,
        sequenceCount: 1,
        sequenceIndex: 0,
        sequenceTitle: ''
    };
}

/* ============================================================================
 * Unified Entry Point for All Synth Engines (SC-55, MT-32, AWE32, SpessaSynth)
 * ========================================================================== */
export function convertContainerToSmf(
    buffer: ArrayBuffer,
    options: ConvertContainerOptions = {}
): ConvertedMidiResult {
    const format = detectMidiContainerFormat(buffer);

    switch (format) {
        case 'RIFF-MIDI':
            return parseRiffMidiContainer(buffer);
        case 'XMI':
            return parseXmiContainer(buffer, options);
        case 'HMP':
            return parseHmpContainer(buffer);
        case 'HMI':
            return parseHmiContainer(buffer);
        case 'MIDS':
            return parseMidsContainer(buffer);
        case 'MUS':
            return parseMusContainer(buffer);
        case 'SMF':
        default:
            return {
                smfBuffer: buffer,
                sourceFormat: 'SMF',
                formatLabel: 'STANDARD MIDI (SMF)',
                title: '',
                author: '',
                copyrights: [],
                comments: [],
                hasXmiTriggers: false,
                sequenceCount: 1,
                sequenceIndex: 0,
                sequenceTitle: ''
            };
    }
}