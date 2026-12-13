/**
 * @file metadataParser.ts
 * @brief Binary metadata extractor for MIDI (.mid, .rmi, .xmi), DOOM (.mus), VGM (.vgm), and DOS OPL formats.
 */
import {
    detectMidiContainerFormat,
    convertContainerToSmf
} from './midiContainerConverter';

export interface RiffRmidInfo {
    isRiffRmid: boolean;
    dataOffset: number;
    dataSize: number;
    inam?: string; // Title
    iart?: string; // Artist / Composer
    icop?: string; // Copyright
    icmt?: string; // Comment
    isbj?: string; // Subject
    ignr?: string; // Genre
    icrd?: string; // Creation Date
    isft?: string; // Software
    dispTitle?: string; // Windows CF_TEXT display title
}

export interface ExtractedTrackMetadata {
    title: string;
    author: string;
    format: string;
    trackCount?: number;
    bpm?: number;
    copyrights: string[];
    comments: string[];
    riffInfo?: RiffRmidInfo;
}

export interface MetadataFallback {
    title?: string;
    author?: string;
    fileName?: string;
    /** When true, metadata embedded inside the file takes precedence over fallback values */
    preferExtracted?: boolean;
}

const textDecoder = new TextDecoder('windows-1252');

function cleanString(raw: string): string {
    return raw
        .replace(/\0/g, '')
        .replace(/[\r\n\t]+/g, ' ')
        .replace(/\s{2,}/g, ' ')
        .trim();
}

function readVarLen(view: DataView, offset: number, limit: number): { value: number; nextOffset: number } {
    let value = 0;
    let pos = offset;
    while (pos < limit) {
        const byte = view.getUint8(pos++);
        value = (value << 7) | (byte & 0x7f);
        if ((byte & 0x80) === 0) break;
    }
    return { value, nextOffset: pos };
}

/**
 * Scans all chunks of a RIFF RMID (.rmi) container for the embedded SMF `data` chunk
 * as well as `LIST/INFO` (`INAM`, `IART`, `ICOP`, etc.) and `disp` metadata chunks.
 */
function parseRiffRmidContainer(buffer: ArrayBuffer): RiffRmidInfo {
    const view = new DataView(buffer);
    const result: RiffRmidInfo = {
        isRiffRmid: false,
        dataOffset: 0,
        dataSize: buffer.byteLength
    };

    if (
        buffer.byteLength <= 20 ||
        view.getUint32(0, false) !== 0x52494646 || // "RIFF"
        view.getUint32(8, false) !== 0x524d4944    // "RMID"
    ) {
        return result;
    }

    result.isRiffRmid = true;
    let pos = 12;

    while (pos + 8 <= buffer.byteLength) {
        const chunkId = view.getUint32(pos, false);
        const chunkSize = view.getUint32(pos + 4, true);
        const chunkDataStart = pos + 8;
        const chunkDataEnd = Math.min(chunkDataStart + chunkSize, buffer.byteLength);

        if (chunkId === 0x64617461) {
            // "data" — embedded Standard MIDI File
            result.dataOffset = chunkDataStart;
            result.dataSize = chunkDataEnd - chunkDataStart;
        } else if (chunkId === 0x4c495354 && chunkDataStart + 4 <= chunkDataEnd) {
            // "LIST"
            const listType = view.getUint32(chunkDataStart, false);
            if (listType === 0x494e464f) {
                // "INFO"
                let subPos = chunkDataStart + 4;
                while (subPos + 8 <= chunkDataEnd) {
                    const subId = view.getUint32(subPos, false);
                    const subSize = view.getUint32(subPos + 4, true);
                    const subDataStart = subPos + 8;
                    const subDataEnd = Math.min(subDataStart + subSize, chunkDataEnd);

                    const text = cleanString(
                        textDecoder.decode(new Uint8Array(buffer, subDataStart, subDataEnd - subDataStart))
                    );

                    if (text) {
                        switch (subId) {
                            case 0x494e414d: // "INAM"
                                result.inam = text;
                                break;
                            case 0x49415254: // "IART"
                                result.iart = text;
                                break;
                            case 0x49434f50: // "ICOP"
                                result.icop = text;
                                break;
                            case 0x49434d54: // "ICMT"
                                result.icmt = text;
                                break;
                            case 0x4953424a: // "ISBJ"
                                result.isbj = text;
                                break;
                            case 0x49474e52: // "IGNR"
                                result.ignr = text;
                                break;
                            case 0x49435244: // "ICRD"
                                result.icrd = text;
                                break;
                            case 0x49534654: // "ISFT"
                                result.isft = text;
                                break;
                        }
                    }

                    const paddedSubSize = subSize + (subSize % 2);
                    if (paddedSubSize <= 0) break;
                    subPos += 8 + paddedSubSize;
                }
            }
        } else if (chunkId === 0x64697370 && chunkDataStart + 4 < chunkDataEnd) {
            // "disp" — Windows clipboard display chunk (CF_TEXT = 1)
            const cfType = view.getUint32(chunkDataStart, true);
            if (cfType === 1) {
                const text = cleanString(
                    textDecoder.decode(new Uint8Array(buffer, chunkDataStart + 4, chunkDataEnd - (chunkDataStart + 4)))
                );
                if (text) result.dispTitle = text;
            }
        }

        const paddedSize = chunkSize + (chunkSize % 2);
        if (paddedSize <= 0) break;
        pos += 8 + paddedSize;
    }

    return result;
}

/**
 * Extracts the inner Standard MIDI File (`MThd...`) from a RIFF RMID (.rmi) buffer,
 * or returns the original buffer untouched if it is already raw SMF.
 */
export function unwrapRiffMidi(buffer: ArrayBuffer): ArrayBuffer {
    const riff = parseRiffRmidContainer(buffer);
    if (riff.isRiffRmid && riff.dataOffset > 0 && riff.dataSize > 14) {
        return buffer.slice(riff.dataOffset, riff.dataOffset + riff.dataSize);
    }
    return buffer;
}

const GENERIC_TRACK_NAME_RE =
    /^(\d+|track\s*\d*|untitled|midi\s*(out|in|ch)?\s*\d*|control|tempo|system|setup|(gm|gs|xg)\s*reset|init)$/i;

/**
 * Parses Standard MIDI Files (SMF Type 0, 1, 2) and RIFF-wrapped .rmi files.
 */
function parseSmfMetadata(buffer: ArrayBuffer, fallback: MetadataFallback): ExtractedTrackMetadata {
    const view = new DataView(buffer);
    const riff = parseRiffRmidContainer(buffer);

    let pos = riff.isRiffRmid ? riff.dataOffset : 0;
    const smfEnd = riff.isRiffRmid
        ? Math.min(riff.dataOffset + riff.dataSize, buffer.byteLength)
        : buffer.byteLength;

    // Verify "MThd"
    if (pos + 14 > smfEnd || view.getUint32(pos, false) !== 0x4d546864) {
        const riffTitle = riff.inam || riff.dispTitle;
        const riffAuthor = riff.iart || riff.icop;
        return {
            title: fallback.preferExtracted
                ? (riffTitle || fallback.title || fallback.fileName || 'UNTITLED.MID')
                : (fallback.title || riffTitle || fallback.fileName || 'UNTITLED.MID'),
            author: fallback.preferExtracted
                ? (riffAuthor || fallback.author || 'Unknown Artist')
                : (fallback.author || riffAuthor || 'Unknown Artist'),
            format: riff.isRiffRmid ? 'RIFF MIDI' : 'MIDI',
            copyrights: riff.icop ? [riff.icop] : [],
            comments: [],
            riffInfo: riff.isRiffRmid ? riff : undefined
        };
    }

    const headerLen = view.getUint32(pos + 4, false);
    const smfFormat = view.getUint16(pos + 8, false);
    const numTracks = view.getUint16(pos + 10, false);
    pos += 8 + headerLen;

    const trackNamesByTrack: { trackIndex: number; name: string }[] = [];
    const copyrights: string[] = [];
    const comments: string[] = [];
    let initialBpm: number | undefined;

    for (let t = 0; t < numTracks && pos + 8 <= smfEnd; t++) {
        const chunkMagic = view.getUint32(pos, false);
        const trackLen = view.getUint32(pos + 4, false);
        pos += 8;
        const trackEnd = Math.min(pos + trackLen, smfEnd);

        if (chunkMagic !== 0x4d54726b) { // Not "MTrk"
            pos = trackEnd;
            continue;
        }

        let runningStatus = 0;
        while (pos < trackEnd) {
            const delta = readVarLen(view, pos, trackEnd);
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
                const lenInfo = readVarLen(view, pos, trackEnd);
                pos = lenInfo.nextOffset;
                const dataEnd = Math.min(pos + lenInfo.value, trackEnd);

                if (metaType === 0x01 || metaType === 0x02 || metaType === 0x03) {
                    const bytes = new Uint8Array(buffer, pos, dataEnd - pos);
                    const text = cleanString(textDecoder.decode(bytes));
                    if (text) {
                        if (metaType === 0x03) {
                            trackNamesByTrack.push({ trackIndex: t, name: text });
                        } else if (metaType === 0x02) {
                            if (!copyrights.includes(text)) copyrights.push(text);
                        } else if (metaType === 0x01) {
                            if (!comments.includes(text)) comments.push(text);
                        }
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
                const lenInfo = readVarLen(view, pos, trackEnd);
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

    // By MIDI 1.0 spec, only Track 0 holds the Sequence Name (song title);
    // Tracks 1+ in SMF Type 1 hold per-channel instrument names.
    const sequenceTitle = trackNamesByTrack.find(
        item => item.trackIndex === 0 && !GENERIC_TRACK_NAME_RE.test(item.name)
    )?.name;

    const extractedTitle = riff.inam || riff.dispTitle || sequenceTitle;

    // Merge split consecutive author lines (e.g. "Produced By The" + "Music Data Company")
    let commentAuthor: string | undefined;
    const consumedCommentIndices = new Set<number>();
    const authorCommentIdx = comments.findIndex(c =>
        /\b(by|composed|music|author|prince|mustaine|sieben|el-bizri|sanger|bach|beethoven|mozart|debussy|grieg|tchaikovsky)\b/i.test(c)
    );
    if (authorCommentIdx >= 0) {
        const firstPart = comments[authorCommentIdx];
        const nextPart = comments[authorCommentIdx + 1];
        consumedCommentIndices.add(authorCommentIdx);
        if (
            nextPart &&
            /\b(the|by|from|of|&|and)$/i.test(firstPart) &&
            nextPart.length <= 45
        ) {
            commentAuthor = `${firstPart} ${nextPart}`;
            consumedCommentIndices.add(authorCommentIdx + 1);
        } else {
            commentAuthor = firstPart;
        }
    }

    // If commentAuthor gives a composer credit while copyrights[0] is a legal copyright notice,
    // prefer commentAuthor for AUTHOR so copyrights[0] can be shown in its own COPYRIGHT row.
    const firstCopyrightIsLegal = copyrights[0] ? /^(copyright|\(c\)|©)/i.test(copyrights[0]) : false;
    const rawAuthor =
        riff.iart ||
        (firstCopyrightIsLegal && commentAuthor ? commentAuthor : (copyrights[0] || commentAuthor)) ||
        riff.icop;
    const detectedAuthor = rawAuthor ? rawAuthor.slice(0, 80) : undefined;

    // Keep meaningful SMF text events not already merged into author
    const remainingSmfComments = comments
        .filter((c, idx) => !consumedCommentIndices.has(idx) && c.length >= 2)
        .slice(0, 5);

    const finalTitle = fallback.preferExtracted
        ? (extractedTitle || fallback.title || fallback.fileName || '')
        : (fallback.title || extractedTitle || fallback.fileName || '');

    const finalAuthor = fallback.preferExtracted
        ? (detectedAuthor || fallback.author || '')
        : (fallback.author || detectedAuthor || '');

    return {
        title: finalTitle,
        author: finalAuthor,
        format: riff.isRiffRmid ? `RIFF MIDI (SMF Type ${smfFormat})` : `SMF Type ${smfFormat}`,
        trackCount: numTracks,
        bpm: initialBpm,
        copyrights: copyrights.slice(0, 3),
        comments: remainingSmfComments,
        riffInfo: riff.isRiffRmid ? riff : undefined
    };
}

/**
 * Parses Miles Sound System Extended MIDI (.xmi) IFF FORM containers.
 */
function parseXmiMetadata(buffer: ArrayBuffer, fallback: MetadataFallback): ExtractedTrackMetadata {
    const view = new DataView(buffer);
    let xmiName = '';
    let xmiAuthor = '';
    const copyrights: string[] = [];

    // Scan top-level IFF chunks for optional NAME, AUTH, or (c)  metadata
    let pos = 12;
    while (pos + 8 <= buffer.byteLength) {
        const tag = view.getUint32(pos, false);
        const size = view.getUint32(pos + 4, false); // Big-endian IFF size
        const dataStart = pos + 8;
        const dataEnd = Math.min(dataStart + size, buffer.byteLength);

        if (tag === 0x4e414d45 || tag === 0x41555448 || tag === 0x28632920) {
            const text = cleanString(
                textDecoder.decode(new Uint8Array(buffer, dataStart, dataEnd - dataStart))
            );
            if (text) {
                if (tag === 0x4e414d45 && !xmiName) xmiName = text;
                else if (tag === 0x41555448 && !xmiAuthor) xmiAuthor = text;
                else if (tag === 0x28632920 && !copyrights.includes(text)) copyrights.push(text);
            }
        }

        const padded = size + (size % 2);
        if (padded <= 0) break;
        pos += 8 + padded;
    }

    return {
        title: fallback.preferExtracted
            ? (xmiName || fallback.title || fallback.fileName || 'UNTITLED.XMI')
            : (fallback.title || xmiName || fallback.fileName || 'UNTITLED.XMI'),
        author: fallback.preferExtracted
            ? (xmiAuthor || fallback.author || 'Miles Sound System')
            : (fallback.author || xmiAuthor || 'Miles Sound System'),
        format: 'Miles XMIDI (XMI)',
        trackCount: 1,
        bpm: 120,
        copyrights,
        comments: []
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
                gd3Title = cleanString(fields[0] || '');
                gd3Author = cleanString(fields[6] || '');
            }
        }
    }

    return {
        title: gd3Title || fallback.title || fallback.fileName || '',
        author: gd3Author || fallback.author || '',
        format: 'VGM (OPL3)',
        copyrights: [],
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
            copyrights: [],
            comments: []
        };
    }

    const view = new DataView(arrayBuffer);
    const magic = view.getUint32(0, false);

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
            copyrights: [],
            comments: []
        };
    }

    const containerFormat = detectMidiContainerFormat(arrayBuffer);

    // Standard MIDI or RIFF RMID (.mid, .rmi) — keep full RIFF INFO chunk extraction
    if (containerFormat === 'SMF' && magic === 0x4d546864) {
        return parseSmfMetadata(arrayBuffer, fallback);
    }
    if (containerFormat === 'RIFF-MIDI') {
        return parseSmfMetadata(arrayBuffer, fallback);
    }

    // Legacy game MIDI containers (.xmi, .hmp, .hmi, .mds, .mus)
    if (
        containerFormat === 'XMI' ||
        containerFormat === 'HMP' ||
        containerFormat === 'HMI' ||
        containerFormat === 'MIDS' ||
        containerFormat === 'MUS'
    ) {
        try {
            const converted = convertContainerToSmf(arrayBuffer, { muteXmiTriggers: true });
            const smfMeta = parseSmfMetadata(converted.smfBuffer, {
                ...fallback,
                preferExtracted: true
            });

            const mergedCopyrights = Array.from(
                new Set([...converted.copyrights, ...smfMeta.copyrights])
            ).slice(0, 3);

            const mergedComments = Array.from(
                new Set([...converted.comments, ...smfMeta.comments])
            ).slice(0, 5);

            const extractedTitle = converted.title || smfMeta.title;
            const extractedAuthor = converted.author || smfMeta.author;

            return {
                title: fallback.preferExtracted
                    ? (extractedTitle || fallback.title || fallback.fileName || '')
                    : (fallback.title || extractedTitle || fallback.fileName || ''),
                author: fallback.preferExtracted
                    ? (extractedAuthor || fallback.author || '')
                    : (fallback.author || extractedAuthor || ''),
                format: converted.formatLabel,
                trackCount: smfMeta.trackCount,
                bpm: smfMeta.bpm,
                copyrights: mergedCopyrights,
                comments: mergedComments
            };
        } catch {
            if (containerFormat === 'XMI') {
                return parseXmiMetadata(arrayBuffer, fallback);
            }
        }
    }

    return {
        title: fallback.title || fallback.fileName || '',
        author: fallback.author || '',
        format: 'CHIPTUNE',
        copyrights: [],
        comments: []
    };
}