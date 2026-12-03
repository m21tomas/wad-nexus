/**
 * @file metadataParser.ts
 * @brief Binary metadata extractor for MIDI (.mid, .rmi), DOOM (.mus), VGM (.vgm), and DOS OPL formats.
 */

export interface ExtractedTrackMetadata {
    title: string;
    author: string;
    format: string;
    trackCount?: number;
    bpm?: number;
    comments: string[];
}

export interface MetadataFallback {
    title?: string;
    author?: string;
    fileName?: string;
}

const textDecoder = new TextDecoder('latin1');

function cleanString(raw: string): string {
    return raw
        .replace(/\0/g, '')
        .replace(/[\r\n\t]+/g, ' ')
        .replace(/\s{2,}/g, ' ')
        .trim();
}

function readVarLen(view: DataView, offset: number): { value: number; nextOffset: number } {
    let value = 0;
    let pos = offset;
    while (pos < view.byteLength) {
        const byte = view.getUint8(pos++);
        value = (value << 7) | (byte & 0x7f);
        if ((byte & 0x80) === 0) break;
    }
    return { value, nextOffset: pos };
}

/**
 * Parses Standard MIDI Files (SMF Type 0, 1, 2) and RIFF-wrapped .rmi files.
 * Scans ALL tracks for Track Name (0xFF 0x03), Copyright (0xFF 0x02), Text (0xFF 0x01), and Tempo (0xFF 0x51).
 */
function parseSmfMetadata(buffer: ArrayBuffer, fallback: MetadataFallback): ExtractedTrackMetadata {
    const view = new DataView(buffer);
    let pos = 0;

    // Unwrap RIFF RMID container if present
    if (
        buffer.byteLength > 20 &&
        view.getUint32(0, false) === 0x52494646 && // "RIFF"
        view.getUint32(8, false) === 0x524d4944    // "RMID"
    ) {
        pos = 12;
        while (pos + 8 < buffer.byteLength) {
            const chunkId = view.getUint32(pos, false);
            const chunkSize = view.getUint32(pos + 4, true);
            if (chunkId === 0x64617461) { // "data"
                pos += 8;
                break;
            }
            pos += 8 + chunkSize + (chunkSize % 2);
        }
    }

    // Verify "MThd"
    if (pos + 14 > buffer.byteLength || view.getUint32(pos, false) !== 0x4d546864) {
        return {
            title: fallback.title || fallback.fileName || 'UNTITLED.MID',
            author: fallback.author || 'Unknown Artist',
            format: 'MIDI',
            comments: []
        };
    }

    const headerLen = view.getUint32(pos + 4, false);
    const smfFormat = view.getUint16(pos + 8, false);
    const numTracks = view.getUint16(pos + 10, false);
    pos += 8 + headerLen;

    const trackNames: string[] = [];
    const copyrights: string[] = [];
    const comments: string[] = [];
    let initialBpm: number | undefined;

    for (let t = 0; t < numTracks && pos + 8 <= buffer.byteLength; t++) {
        const chunkMagic = view.getUint32(pos, false);
        const trackLen = view.getUint32(pos + 4, false);
        pos += 8;
        const trackEnd = Math.min(pos + trackLen, buffer.byteLength);

        if (chunkMagic !== 0x4d54726b) { // Not "MTrk"
            pos = trackEnd;
            continue;
        }

        let runningStatus = 0;
        while (pos < trackEnd) {
            const delta = readVarLen(view, pos);
            pos = delta.nextOffset;
            if (pos >= trackEnd) break;

            let status = view.getUint8(pos);
            if (status < 0x80) {
                status = runningStatus;
            } else {
                pos++;
                if (status < 0xf0) runningStatus = status;
            }

            if (status === 0xff) {
                // Meta Event
                if (pos >= trackEnd) break;
                const metaType = view.getUint8(pos++);
                const lenInfo = readVarLen(view, pos);
                pos = lenInfo.nextOffset;
                const dataEnd = Math.min(pos + lenInfo.value, trackEnd);

                if (metaType === 0x01 || metaType === 0x02 || metaType === 0x03) {
                    const bytes = new Uint8Array(buffer, pos, dataEnd - pos);
                    const text = cleanString(textDecoder.decode(bytes));
                    if (text) {
                        if (metaType === 0x03) trackNames.push(text);
                        else if (metaType === 0x02) copyrights.push(text);
                        else if (metaType === 0x01) comments.push(text);
                    }
                } else if (metaType === 0x51 && lenInfo.value === 3 && initialBpm === undefined && pos + 3 <= trackEnd) {
                    const microSecPerQuarter =
                        (view.getUint8(pos) << 16) | (view.getUint8(pos + 1) << 8) | view.getUint8(pos + 2);
                    if (microSecPerQuarter > 0) {
                        initialBpm = Math.round(60_000_000 / microSecPerQuarter);
                    }
                }

                pos = dataEnd;
            } else if (status === 0xf0 || status === 0xf7) {
                // SysEx
                const lenInfo = readVarLen(view, pos);
                pos = Math.min(lenInfo.nextOffset + lenInfo.value, trackEnd);
            } else {
                // Standard Channel Event
                const cmd = status & 0xf0;
                if (cmd === 0xc0 || cmd === 0xd0) pos += 1;
                else pos += 2;
            }
        }

        pos = trackEnd;
    }

    // Filter out generic DAW placeholder names like "Track 1" or "untitled"
    const meaningfulTitle = trackNames.find(
        name => !/^(track\s*\d+|untitled|midi\s*out|control|tempo)$/i.test(name)
    );

    // Extract composer from Copyright event or text comments like "By Robert Prince"
    const rawAuthor =
        copyrights[0] ||
        comments.find(c => /\b(by|composed|music|author|prince|mustaine|sieben|el-bizri)\b/i.test(c));
    const detectedAuthor = rawAuthor ? rawAuthor.slice(0, 70) : undefined;

    return {
        title: fallback.title || meaningfulTitle || trackNames[0] || fallback.fileName || '',
        author: fallback.author || detectedAuthor || '',
        format: `SMF Type ${smfFormat}`,
        trackCount: numTracks,
        bpm: initialBpm,
        comments: comments.slice(0, 4)
    };
}

/**
 * Parses uncompressed VGM files for GD3 metadata tag block (English track & author names).
 */
function parseVgmMetadata(buffer: ArrayBuffer, fallback: MetadataFallback): ExtractedTrackMetadata {
    const view = new DataView(buffer);
    let gd3Title = '';
    let gd3Author = '';

    if (buffer.byteLength >= 0x18) {
        const gd3RelOffset = view.getUint32(0x14, true);
        if (gd3RelOffset > 0) {
            const gd3Pos = 0x14 + gd3RelOffset;
            if (gd3Pos + 12 < buffer.byteLength && view.getUint32(gd3Pos, false) === 0x47643320) { // "Gd3 "
                const gd3Len = view.getUint32(gd3Pos + 8, true);
                const strStart = gd3Pos + 12;
                const strEnd = Math.min(strStart + gd3Len, buffer.byteLength);
                const utf16Decoder = new TextDecoder('utf-16le');
                const fields = utf16Decoder.decode(new Uint8Array(buffer, strStart, strEnd - strStart)).split('\0');
                // GD3 order: [0] Track EN, [1] Track JP, [2] Game EN, [3] Game JP, [4] System EN, [5] System JP, [6] Author EN
                gd3Title = cleanString(fields[0] || '');
                gd3Author = cleanString(fields[6] || '');
            }
        }
    }

    return {
        title: gd3Title || fallback.title || fallback.fileName || '',
        author: gd3Author || fallback.author || '',
        format: 'VGM (OPL3)',
        comments: []
    };
}

/**
 * Main entry point: inspects magic bytes and extracts rich metadata for any retro audio file.
 */
export function extractAudioMetadata(
    arrayBuffer: ArrayBuffer,
    fallback: MetadataFallback = {}
): ExtractedTrackMetadata {
    if (arrayBuffer.byteLength < 4) {
        return {
            title: fallback.title || fallback.fileName || 'UNKNOWN',
            author: fallback.author || 'Unknown',
            format: 'RAW',
            comments: []
        };
    }

    const view = new DataView(arrayBuffer);
    const magic = view.getUint32(0, false);

    // "MThd" or "RIFF" (MIDI)
    if (magic === 0x4d546864 || magic === 0x52494646) {
        return parseSmfMetadata(arrayBuffer, fallback);
    }

    // "MUS\x1A" (id Software DOOM MUS format)
    if (magic === 0x4d55531a) {
        const channelCount = arrayBuffer.byteLength >= 14 ? view.getUint16(12, true) : undefined;
        return {
            title: fallback.title || fallback.fileName || 'DOOM.MUS',
            author: fallback.author || 'id Software MUS',
            format: 'DOOM MUS',
            trackCount: channelCount,
            comments: []
        };
    }

    // "Vgm " (Video Game Music)
    if (magic === 0x56676d20) {
        return parseVgmMetadata(arrayBuffer, fallback);
    }

    // "DBRAWOPL" (DOSBox Raw OPL)
    if (magic === 0x44425241) {
        return {
            title: fallback.title || fallback.fileName || 'CAPTURE.DRO',
            author: fallback.author || 'DOSBox Raw OPL',
            format: 'DOSBox DRO',
            comments: []
        };
    }

    return {
        title: fallback.title || fallback.fileName || '',
        author: fallback.author || '',
        format: 'CHIPTUNE',
        comments: []
    };
}