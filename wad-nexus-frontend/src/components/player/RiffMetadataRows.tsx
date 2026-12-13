/**
 * @file RiffMetadataRows.tsx
 * @brief Renders populated RIFF RMID (.rmi) and SMF Copyright/Text metadata rows inside the blue DOS screen.
 */

import React from 'react';
import type { RiffRmidInfo } from '../../services/metadataParser';

interface RiffMetadataRowsProps {
    riffInfo?: RiffRmidInfo;
    copyrights?: string[];
    comments?: string[];
    displayTitle?: string;
    displayAuthor?: string;
}

export const RiffMetadataRows: React.FC<RiffMetadataRowsProps> = ({
    riffInfo,
    copyrights = [],
    comments = [],
    displayTitle,
    displayAuthor
}) => {
    const cleanTitle = displayTitle?.trim().toLowerCase();
    const cleanAuthor = displayAuthor?.trim().toLowerCase();

    const uniqueCopyrights = copyrights.filter((c) => {
        const norm = c.trim().toLowerCase();
        return (
            norm &&
            norm !== cleanTitle &&
            norm !== cleanAuthor &&
            norm !== riffInfo?.icop?.trim().toLowerCase()
        );
    });

    const uniqueComments = comments.filter((c) => {
        const norm = c.trim().toLowerCase();
        return (
            norm &&
            norm !== cleanTitle &&
            norm !== cleanAuthor &&
            (!cleanAuthor || !cleanAuthor.includes(norm)) &&
            norm !== riffInfo?.icmt?.trim().toLowerCase() &&
            !uniqueCopyrights.some((cp) => cp.trim().toLowerCase() === norm)
        );
    });

    const hasRiff = Boolean(riffInfo && riffInfo.isRiffRmid);
    if (!hasRiff && uniqueCopyrights.length === 0 && uniqueComments.length === 0) {
        return null;
    }

    return (
        <>
            {hasRiff && riffInfo?.inam && riffInfo.inam !== displayTitle && (
                <div className="dos-row">
                    <span className="dos-label">RIFF TITLE:</span>
                    <span className="dos-value text-green">{riffInfo.inam}</span>
                </div>
            )}

            {hasRiff && riffInfo?.dispTitle && riffInfo.dispTitle !== displayTitle && (
                <div className="dos-row">
                    <span className="dos-label">DISP TITLE:</span>
                    <span className="dos-value text-green">{riffInfo.dispTitle}</span>
                </div>
            )}

            {hasRiff && riffInfo?.iart && riffInfo.iart !== displayAuthor && (
                <div className="dos-row">
                    <span className="dos-label">ARTIST:</span>
                    <span className="dos-value text-cyan">{riffInfo.iart}</span>
                </div>
            )}

            {hasRiff && riffInfo?.isbj && (
                <div className="dos-row">
                    <span className="dos-label">SUBJECT:</span>
                    <span className="dos-value text-cyan">{riffInfo.isbj}</span>
                </div>
            )}

            {hasRiff && riffInfo?.ignr && (
                <div className="dos-row">
                    <span className="dos-label">GENRE:</span>
                    <span className="dos-value text-yellow">{riffInfo.ignr}</span>
                </div>
            )}

            {hasRiff && riffInfo?.icrd && (
                <div className="dos-row">
                    <span className="dos-label">CREATED:</span>
                    <span className="dos-value text-yellow">{riffInfo.icrd}</span>
                </div>
            )}

            {hasRiff && riffInfo?.isft && (
                <div className="dos-row">
                    <span className="dos-label">SOFTWARE:</span>
                    <span className="dos-value text-cyan">{riffInfo.isft}</span>
                </div>
            )}

            {hasRiff && riffInfo?.icop && (
                <div className="dos-row">
                    <span className="dos-label">COPYRIGHT:</span>
                    <span className="dos-value text-yellow">{riffInfo.icop}</span>
                </div>
            )}

            {uniqueCopyrights.map((cp, idx) => (
                <div key={`smf-cp-${idx}`} className="dos-row">
                    <span className="dos-label">COPYRIGHT:</span>
                    <span className="dos-value text-yellow">{cp}</span>
                </div>
            ))}

            {hasRiff && riffInfo?.icmt && (
                <div className="dos-row">
                    <span className="dos-label">COMMENT:</span>
                    <span className="dos-value text-cyan">{riffInfo.icmt}</span>
                </div>
            )}

            {uniqueComments.map((txt, idx) => (
                <div key={`smf-txt-${idx}`} className="dos-row">
                    <span className="dos-label">TEXT:</span>
                    <span className="dos-value text-cyan">{txt}</span>
                </div>
            ))}
        </>
    );
};