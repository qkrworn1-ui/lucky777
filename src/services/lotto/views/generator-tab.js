import { state } from '../state.js';
import { getBallColorClass, getBallHexColor, showToast, isSystemOrDummyUser } from '../../../shared/utils.js';
import { createBallHtml } from '../../../shared/components.js';
import { computeAbsoluteTop10Combinations, generateExtraAddonPack, saveUserWeeklyRecommendationSnapshot, getUserWeeklyRecommendationSnapshotSync, getEffectiveGeneratorUserId, isRound1251UpgradePending, getWeeklyCoreNumbersSummary, evaluateRoundCoreHitReport } from '../generator.js';
import { db } from '../../../shared/db.js';
import { SafeAuth, isAdminUser, getUserRealName, getUpcomingLottoRound, isPermanentUser } from '../../../shared/auth-mgmt.js';
import { getAllUnifiedRegisteredUsers, isUserSuspended } from '../../../shared/user-context.js';
import { getComboNumbers, getLedger, getHistoricalTop10Combinations, saveToLedger } from '../ledger.js';
import { calculate7AlgorithmsPerformance } from './algorithms-tab.js';

let currentAlgoReviewStartRound = 1235;
let algoAccordionStateMap = {};
let generatorAdminViewingUser = null;
const selectedWeeklyCoreNums = new Set();
let isWeeklyCoreExpanded = true;
let weeklyCoreCardMode = 'next';
let _lastWeeklyCoreCtxKey = '';
let _lastWeeklyCoreParams = { userId: null, round: null, algoKey: 'v4' };

/**
 * 1235회차부터 최신 회차까지 7대 알고리즘의 100% 무결점 실데이터 전수 복기 채점 집계
 * (복기 리포트와 100% 동일한 calculate7AlgorithmsPerformance 엔진 기반 실시간 연동)
 */
export async function compute7AlgorithmsRealStats(fromRound = 1235, targetUserId = null) {
    let rawUser = targetUserId;
    if (!rawUser) {
        let authId = (typeof SafeAuth !== 'undefined' ? SafeAuth.get() : (typeof window !== 'undefined' && window.SafeAuth ? window.SafeAuth.get() : null)) || 'guest';
        if (typeof authId === 'string' && authId.startsWith('{')) {
            try {
                const parsed = JSON.parse(authId);
                authId = parsed.userid || parsed.userId || authId;
            } catch(e) {}
        }
        rawUser = authId || 'master';
    }
    if (typeof calculate7AlgorithmsPerformance === 'function') {
        return await calculate7AlgorithmsPerformance(fromRound, rawUser);
    }
    if (typeof window !== 'undefined' && window.calculate7AlgorithmsPerformance) {
        return await window.calculate7AlgorithmsPerformance(fromRound, rawUser);
    }
    return {
        fromRound,
        maxRound: fromRound,
        totalRoundsCount: 0,
        grandTotalGames: 0,
        grandTotalInvest: 0,
        grandTotalPrize: 0,
        grandRankCounts: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 },
        grandTotalWins: 0,
        grandWinRate: '0.0',
        grandRoi: '0.0',
        results: []
    };
}

let isAlgoReviewMainExpanded = false;

function formatPrizeCompact(prize) {
    if (!prize || isNaN(prize) || prize <= 0) return '0원';
    if (prize >= 100000000) {
        const eok = prize / 100000000;
        return eok >= 10 ? `${Math.round(eok).toLocaleString()}억원` : `${eok.toFixed(1)}억원`;
    }
    if (prize >= 10000) {
        return `${Math.round(prize / 10000).toLocaleString()}만원`;
    }
    return `${prize.toLocaleString()}원`;
}

/**
 * 추천번호생성기 화면에 역대 7개 알고리즘 실데이터 누적 복기 리포트 렌더링
 * (해당 사용자의 고유 추천번호 당첨 결과 기본 표시)
 */
export async function render7AlgorithmsRealReviewSection() {
    const container = document.getElementById('algoRealReviewSection');
    if (!container) return;

    let authId = (typeof SafeAuth !== 'undefined' ? SafeAuth.get() : (typeof window !== 'undefined' && window.SafeAuth ? window.SafeAuth.get() : null)) || 'guest';
    if (typeof authId === 'string' && authId.startsWith('{')) {
        try {
            const parsed = JSON.parse(authId);
            authId = parsed.userid || parsed.userId || authId;
        } catch(e) {}
    }
    const isAdmin = (typeof isAdminUser === 'function' ? isAdminUser(authId) : (authId === 'master' || authId === 'admin'));
    
    // 🔒 해당 사용자의 고유 추천번호 당첨 결과 기본 표시 (관리자 기본값은 관리자 본인 계정)
    const viewingUser = (typeof window !== 'undefined' && (window.selectedAdminViewingUser || window.generatorAdminViewingUser)) ? (window.selectedAdminViewingUser || window.generatorAdminViewingUser) : null;
    const effectiveUserId = (isAdmin && viewingUser && viewingUser !== 'all') 
        ? viewingUser 
        : ((isAdmin && viewingUser === 'all') ? 'all' : (isAdmin ? authId : (authId || 'master')));

    const realName = (typeof getUserRealName === 'function' ? getUserRealName(effectiveUserId) : '') || '';
    let displayName = realName;
    if (!displayName) {
        if (effectiveUserId === 'master') displayName = '최고관리자 (master)';
        else if (effectiveUserId.startsWith('kakao_')) displayName = `카카오회원 (${effectiveUserId.slice(-4)})`;
        else if (effectiveUserId === 'all') displayName = '전체 회원 통합';
        else displayName = effectiveUserId;
    }

    const data = await compute7AlgorithmsRealStats(currentAlgoReviewStartRound, effectiveUserId);
    const { fromRound, maxRound, totalRoundsCount, results, grandTotalGames, grandTotalPrize, grandRankCounts, grandTotalWins, grandWinRate, grandRoi } = data || {};

    if (totalRoundsCount === 0) {
        container.innerHTML = `
            <div style="background: rgba(15, 23, 42, 0.8); border: 1px solid rgba(255,255,255,0.1); border-radius: 10px; padding: 10px 14px; text-align: center; color: #94a3b8; font-size: 0.8rem;">
                <i class="fa-solid fa-circle-info" style="color: #60a5fa;"></i> 제 ${fromRound}회차 이후의 추첨 당첨 데이터가 아직 등록되지 않았습니다.
            </div>
        `;
        return;
    }

    // 1. Horizontal Quick Reference Mini Chips for each of the 7 algorithms (with Top 3 Star Rank)
    const sortedForTop3 = [...(results || [])].sort((a, b) => {
        const rateA = parseFloat(a.winRate) || 0;
        const rateB = parseFloat(b.winRate) || 0;
        if (rateB !== rateA) return rateB - rateA;
        const prizeA = a.totalPrize || 0;
        const prizeB = b.totalPrize || 0;
        if (prizeB !== prizeA) return prizeB - prizeA;
        return (b.totalWins || 0) - (a.totalWins || 0);
    });
    const reviewTop3Map = new Map();
    sortedForTop3.slice(0, 3).forEach((algo, idx) => {
        if (algo && algo.id) reviewTop3Map.set(algo.id, idx + 1);
    });

    const algoChipsHtml = (results || []).map(algo => {
        const top3Rank = reviewTop3Map.get(algo.id);
        let starBadge = '';
        if (top3Rank === 1) starBadge = `<span style="background: rgba(251,191,36,0.3); border: 1px solid #fbbf24; color: #fef08a; padding: 1px 4px; border-radius: 4px; font-size: 0.68rem; font-weight: 800;"><i class="fa-solid fa-star"></i> 1위</span>`;
        else if (top3Rank === 2) starBadge = `<span style="background: rgba(226,232,240,0.25); border: 1px solid #e2e8f0; color: #ffffff; padding: 1px 4px; border-radius: 4px; font-size: 0.68rem; font-weight: 800;"><i class="fa-solid fa-star"></i> 2위</span>`;
        else if (top3Rank === 3) starBadge = `<span style="background: rgba(245,158,11,0.25); border: 1px solid #f59e0b; color: #fde68a; padding: 1px 4px; border-radius: 4px; font-size: 0.68rem; font-weight: 800;"><i class="fa-solid fa-star"></i> 3위</span>`;

        let topBadge = '';
        if (algo.topRank === 1) topBadge = `<span style="background: rgba(251,191,36,0.3); border: 1px solid #fbbf24; color: #fbbf24; padding: 1px 4px; border-radius: 4px; font-size: 0.68rem; font-weight: 800;">1등</span>`;
        else if (algo.topRank === 2) topBadge = `<span style="background: rgba(248,113,113,0.3); border: 1px solid #f87171; color: #f87171; padding: 1px 4px; border-radius: 4px; font-size: 0.68rem; font-weight: 800;">2등</span>`;
        else if (algo.topRank === 3) topBadge = `<span style="background: rgba(96,165,250,0.3); border: 1px solid #60a5fa; color: #60a5fa; padding: 1px 4px; border-radius: 4px; font-size: 0.68rem; font-weight: 800;">3등</span>`;
        else if (algo.topRank === 4) topBadge = `<span style="background: rgba(52,211,153,0.3); border: 1px solid #34d399; color: #34d399; padding: 1px 4px; border-radius: 4px; font-size: 0.68rem; font-weight: 800;">4등</span>`;
        else if (algo.topRank === 5) topBadge = `<span style="background: rgba(167,139,250,0.3); border: 1px solid #a78bfa; color: #a78bfa; padding: 1px 4px; border-radius: 4px; font-size: 0.68rem; font-weight: 800;">5등</span>`;
        else topBadge = `<span style="background: rgba(255,255,255,0.06); color: #94a3b8; padding: 1px 4px; border-radius: 4px; font-size: 0.68rem;">-</span>`;

        const aColor = algo.color || algo.badgeColor || '#fbbf24';
        return `
            <div style="background: ${algo.bgGradient}; border: 1px solid ${algo.borderColor}; border-radius: 8px; padding: 6px 10px; display: inline-flex; align-items: center; gap: 6px; flex-shrink: 0;">
                <i class="fa-solid ${algo.icon}" style="color: ${aColor}; font-size: 0.8rem;"></i>
                <span style="font-size: 0.74rem; font-weight: 700; color: #f8fafc; white-space: nowrap;">${algo.shortName}</span>
                ${starBadge}
                ${topBadge}
                <span style="font-size: 0.72rem; color: #fbbf24; font-weight: 700; white-space: nowrap;">${algo.totalWins || 0}회 적중</span>
                <span style="font-size: 0.72rem; color: #34d399; font-weight: 700; white-space: nowrap;">(+${formatPrizeCompact(algo.totalPrize || 0)})</span>
            </div>
        `;
    }).join('');

    // 2. Detailed Full Breakdown HTML
    let fullDetailCardsHtml = '';
    (results || []).forEach(algo => {
        const isExpanded = !!algoAccordionStateMap[algo.id];
        const aColor = algo.color || algo.badgeColor || '#fbbf24';
        const aDesc = algo.desc || algo.corePhilosophy || algo.tag || '';
        const rankCounts = algo.rankCounts || { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
        
        let topRankBadge = '';
        if (algo.topRank === 1) topRankBadge = `<span style="background: rgba(251,191,36,0.25); border: 1px solid #fbbf24; color: #fbbf24; padding: 2px 7px; border-radius: 10px; font-size: 0.72rem; font-weight: 800;">🥇 최고 1등 적중</span>`;
        else if (algo.topRank === 2) topRankBadge = `<span style="background: rgba(248,113,113,0.25); border: 1px solid #f87171; color: #f87171; padding: 2px 7px; border-radius: 10px; font-size: 0.72rem; font-weight: 800;">🥈 최고 2등 적중</span>`;
        else if (algo.topRank === 3) topRankBadge = `<span style="background: rgba(96,165,250,0.25); border: 1px solid #60a5fa; color: #60a5fa; padding: 2px 7px; border-radius: 10px; font-size: 0.72rem; font-weight: 800;">🥉 최고 3등 적중</span>`;
        else if (algo.topRank === 4) topRankBadge = `<span style="background: rgba(52,211,153,0.25); border: 1px solid #34d399; color: #34d399; padding: 2px 7px; border-radius: 10px; font-size: 0.72rem; font-weight: 800;">✨ 최고 4등 적중</span>`;
        else if (algo.topRank === 5) topRankBadge = `<span style="background: rgba(167,139,250,0.25); border: 1px solid #a78bfa; color: #a78bfa; padding: 2px 7px; border-radius: 10px; font-size: 0.72rem; font-weight: 800;">⭐ 최고 5등 적중</span>`;
        else topRankBadge = `<span style="background: rgba(255,255,255,0.06); color: #94a3b8; padding: 2px 7px; border-radius: 10px; font-size: 0.72rem;">추첨 추적 중</span>`;

        let roundRowsHtml = '';
        (algo.roundDetails || []).forEach(rd => {
            const rHits = Array.isArray(rd.hits) ? rd.hits : [];
            const rHitCount = (typeof rd.hitCount === 'number') ? rd.hitCount : rHits.length;
            const rPrize = (typeof rd.prize === 'number') ? rd.prize : ((typeof rd.roundPrize === 'number') ? rd.roundPrize : 0);

            let hitItemsHtml = '';
            if (rHits.length > 0) {
                hitItemsHtml = rHits.map(h => {
                    const rankColor = h.rank === 1 ? '#fbbf24' : h.rank === 2 ? '#f87171' : h.rank === 3 ? '#60a5fa' : h.rank === 4 ? '#34d399' : '#a78bfa';
                    const ballsHtml = (h.nums || []).map(n => {
                        const isHit = (h.matchedNums || []).includes(n);
                        const isBonusHit = h.hasBonus && (n === rd.bonus);
                        return createBallHtml(n, {
                            isHit: isHit,
                            isBonusHit: isBonusHit,
                            dim: !isHit && !isBonusHit,
                            size: 'mini'
                        });
                    }).join('');

                    const userTag = (h.user && effectiveUserId === 'all') ? `<span style="font-size:0.68rem; color:#94a3b8; background:rgba(255,255,255,0.06); padding:1px 4px; border-radius:4px; margin-right:4px;">${h.userName || h.user}</span>` : '';

                    return `
                        <div style="background: rgba(0,0,0,0.3); border-left: 3px solid ${rankColor}; border-radius: 6px; padding: 6px 8px; margin-top: 4px; display: flex; flex-direction: column; gap: 4px;">
                            <div style="display: flex; justify-content: space-between; align-items: center; font-size: 0.74rem;">
                                <span style="color: #cbd5e1; font-weight: 700; display: flex; align-items: center;">
                                    ${userTag}#${h.gameIdx} ${h.comboName || ''}
                                </span>
                                <strong style="color: ${rankColor}; font-size: 0.78rem;">${h.rankLabel || `${h.rank}등`} (+${(h.prize || 0).toLocaleString()}원)</strong>
                            </div>
                            <div style="display: flex; gap: 5px; padding: 3px 2px; align-items: center; flex-wrap: wrap;">
                                ${ballsHtml}
                            </div>
                        </div>
                    `;
                }).join('');
            } else {
                hitItemsHtml = `<div style="font-size: 0.72rem; color: #64748b; padding: 4px 0;">해당 회차는 5등 이상 미적중</div>`;
            }

            const drawBallsHtml = (rd.drawNumbers || []).map(n => createBallHtml(n, { size: 'mini' })).join('');
            const bonusBallHtml = rd.bonus ? createBallHtml(rd.bonus, { isBonusHit: true, isDrawHeader: true, size: 'mini' }) : '';

            roundRowsHtml += `
                <div style="background: rgba(15, 23, 42, 0.7); border: 1px solid rgba(255,255,255,0.06); border-radius: 8px; padding: 8px 10px; margin-top: 6px;">
                    <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 4px; font-size: 0.76rem;">
                        <div style="display: flex; align-items: center; gap: 6px;">
                            <strong style="color: #f8fafc;">제 ${rd.round}회</strong>
                            <span style="font-size: 0.7rem; color: #64748b;">${rd.date || ''}</span>
                        </div>
                        <div style="font-size: 0.74rem; font-weight: 700; color: ${rPrize > 0 ? '#34d399' : '#64748b'};">
                            ${rHitCount > 0 ? `🎯 ${rHitCount}게임 적중 (+${rPrize.toLocaleString()}원)` : '낙첨'}
                        </div>
                    </div>
                    <div style="display: flex; align-items: center; gap: 4px; margin-top: 4px; flex-wrap: wrap;">
                        <span style="font-size: 0.7rem; color: #94a3b8;">당첨번호:</span>
                        ${drawBallsHtml}
                        <span style="font-size: 0.7rem; color: #64748b; margin: 0 2px;">+</span>
                        ${bonusBallHtml}
                    </div>
                    ${hitItemsHtml}
                </div>
            `;
        });

        fullDetailCardsHtml += `
            <div style="background: ${algo.bgGradient}; border: 1.5px solid ${algo.borderColor}; border-radius: 12px; padding: 12px 14px; display: flex; flex-direction: column; gap: 8px; box-shadow: 0 4px 16px rgba(0,0,0,0.25);">
                <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 6px;">
                    <div>
                        <div style="display: flex; align-items: center; gap: 6px; flex-wrap: wrap;">
                            <span style="background: ${aColor}25; border: 1px solid ${aColor}; color: ${aColor}; padding: 2px 7px; border-radius: 12px; font-size: 0.7rem; font-weight: 800;">
                                <i class="fa-solid ${algo.icon}"></i> ${algo.badge}
                            </span>
                            ${topRankBadge}
                        </div>
                        <h4 style="margin: 4px 0 2px 0; color: #f8fafc; font-size: 0.92rem; font-weight: 800;">
                            ${algo.name}
                        </h4>
                        <p style="margin: 0; color: #94a3b8; font-size: 0.72rem; line-height: 1.3;">
                            ${aDesc}
                        </p>
                    </div>
                </div>

                <div style="background: rgba(0,0,0,0.35); border-radius: 8px; padding: 6px 10px; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 4px;">
                    <div>
                        <span style="font-size: 0.7rem; color: #94a3b8;">누적 당첨금</span>
                        <div style="font-size: 0.95rem; font-weight: 800; color: #34d399;">+${(algo.totalPrize || 0).toLocaleString()}원</div>
                    </div>
                    <div style="text-align: right;">
                        <span style="font-size: 0.7rem; color: #94a3b8;">적중 건수 (적중률)</span>
                        <div style="font-size: 0.92rem; font-weight: 800; color: #fbbf24;">${algo.totalWins || 0}회 <span style="font-size:0.72rem; color:#fde047;">(${algo.winRate || '0.0'}%)</span></div>
                    </div>
                </div>

                <div style="display: flex; justify-content: space-between; align-items: center; gap: 2px; font-size: 0.72rem; background: rgba(255,255,255,0.03); border-radius: 6px; padding: 4px 6px;">
                    <span style="color: ${rankCounts[1] > 0 ? '#fbbf24' : '#64748b'}; font-weight: 700;">1등: <strong>${rankCounts[1] || 0}</strong></span>
                    <span style="color: ${rankCounts[2] > 0 ? '#f87171' : '#64748b'}; font-weight: 700;">2등: <strong>${rankCounts[2] || 0}</strong></span>
                    <span style="color: ${rankCounts[3] > 0 ? '#60a5fa' : '#64748b'}; font-weight: 700;">3등: <strong>${rankCounts[3] || 0}</strong></span>
                    <span style="color: ${rankCounts[4] > 0 ? '#34d399' : '#64748b'}; font-weight: 700;">4등: <strong>${rankCounts[4] || 0}</strong></span>
                    <span style="color: ${rankCounts[5] > 0 ? '#a78bfa' : '#64748b'}; font-weight: 700;">5등: <strong>${rankCounts[5] || 0}</strong></span>
                </div>

                <button type="button" onclick="window.toggleAlgoRealReviewAccordion && window.toggleAlgoRealReviewAccordion('${algo.id}')" style="width: 100%; padding: 6px 8px; font-size: 0.74rem; font-weight: 700; border-radius: 6px; border: 1px solid rgba(255,255,255,0.12); background: rgba(30,41,59,0.8); color: ${aColor}; cursor: pointer; display: flex; align-items: center; justify-content: center; gap: 6px;">
                    <i class="fa-solid ${isExpanded ? 'fa-chevron-up' : 'fa-chevron-down'}"></i>
                    <span>${isExpanded ? '회차별 결과 닫기' : `회차별 당첨 상세 (${algo.totalWins || 0}회 적중)`}</span>
                </button>

                <div id="algo-review-detail-${algo.id}" style="display: ${isExpanded ? 'block' : 'none'}; border-top: 1px solid rgba(255,255,255,0.08); padding-top: 6px; max-height: 350px; overflow-y: auto;">
                    ${roundRowsHtml}
                </div>
            </div>
        `;
    });

    let html = `
        <div style="background: linear-gradient(145deg, rgba(15, 23, 42, 0.9), rgba(30, 41, 59, 0.8)); border: 1px solid rgba(245, 158, 11, 0.35); border-radius: 12px; padding: 10px 12px; box-shadow: 0 4px 15px rgba(0,0,0,0.35); margin-bottom: 16px;">
            <!-- Ultra Compact Header Toolbar -->
            <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px; cursor: pointer;" onclick="window.toggleAlgoReviewMainCollapse && window.toggleAlgoReviewMainCollapse()">
                <div style="display: flex; align-items: center; gap: 6px; flex-wrap: wrap;">
                    <span style="background: linear-gradient(135deg, #fbbf24, #f59e0b); color: #0f172a; padding: 2px 6px; border-radius: 6px; font-size: 0.7rem; font-weight: 900;">
                        <i class="fa-solid fa-trophy"></i> 7대 알고리즘 실데이터 당첨 결과
                    </span>
                    <span style="font-size: 0.78rem; font-weight: 700; color: #f8fafc;">
                        제 ${fromRound}~${maxRound}회 (${totalRoundsCount}회차 누적)
                    </span>
                    <span style="font-size: 0.75rem; font-weight: 800; color: #34d399;">
                        총 ${grandTotalWins || 0}회 적중 (+${formatPrizeCompact(grandTotalPrize || 0)})
                    </span>
                    <span style="font-size: 0.7rem; ${effectiveUserId === 'all' ? 'color: #94a3b8; background: rgba(255,255,255,0.06);' : 'color: #fbbf24; background: rgba(251,191,36,0.15); border: 1px solid rgba(251,191,36,0.3); font-weight: 800;'} padding: 1px 6px; border-radius: 4px;">
                        ${effectiveUserId === 'all' ? '🌐 전체 회원 통합' : `👤 [${displayName}] 님 고유 추천`}
                    </span>
                </div>
                <div style="display: flex; align-items: center; gap: 6px;">
                    <button type="button" style="background: rgba(255,255,255,0.08); border: 1px solid rgba(255,255,255,0.15); color: #fbbf24; border-radius: 6px; padding: 4px 8px; font-size: 0.72rem; font-weight: 700; cursor: pointer; display: flex; align-items: center; gap: 4px;">
                        <span>${isAlgoReviewMainExpanded ? '간략히 보기' : '자세히 보기'}</span>
                        <i class="fa-solid ${isAlgoReviewMainExpanded ? 'fa-chevron-up' : 'fa-chevron-down'}"></i>
                    </button>
                </div>
            </div>

            <!-- Horizontal Scrollable Quick Mini Chips (Compact for Mobile) -->
            <div style="display: flex; gap: 6px; overflow-x: auto; padding-top: 8px; padding-bottom: 2px; scrollbar-width: none; -webkit-overflow-scrolling: touch;">
                ${algoChipsHtml}
            </div>

            <!-- Collapsible Full Detail View -->
            <div id="algoRealReviewFullDetailSection" style="display: ${isAlgoReviewMainExpanded ? 'block' : 'none'}; margin-top: 12px; padding-top: 10px; border-top: 1px solid rgba(255,255,255,0.08);">
                <!-- Grand Summary Stats Grid -->
                <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 8px; padding: 10px; background: rgba(0,0,0,0.3); border-radius: 8px; border: 1px solid rgba(255,255,255,0.06); margin-bottom: 12px;">
                    <div>
                        <span style="font-size: 0.7rem; color: #94a3b8;">누적 총 당첨금</span>
                        <div style="font-size: 0.95rem; font-weight: 800; color: #34d399;">+${(grandTotalPrize || 0).toLocaleString()}원</div>
                    </div>
                    <div>
                        <span style="font-size: 0.7rem; color: #94a3b8;">총 적중 횟수 (적중률)</span>
                        <div style="font-size: 0.92rem; font-weight: 800; color: #fbbf24;">${grandTotalWins}회 (${grandWinRate}%)</div>
                    </div>
                    <div>
                        <span style="font-size: 0.7rem; color: #94a3b8;">1~5등 등급별 적중</span>
                        <div style="display: flex; gap: 3px; flex-wrap: wrap; margin-top: 2px;">
                            <span style="font-size: 0.68rem; padding: 1px 4px; border-radius: 4px; background: rgba(251,191,36,0.2); color: #fbbf24; font-weight: 700;">1등:${grandRankCounts[1]}</span>
                            <span style="font-size: 0.68rem; padding: 1px 4px; border-radius: 4px; background: rgba(248,113,113,0.2); color: #f87171; font-weight: 700;">2등:${grandRankCounts[2]}</span>
                            <span style="font-size: 0.68rem; padding: 1px 4px; border-radius: 4px; background: rgba(96,165,250,0.2); color: #60a5fa; font-weight: 700;">3등:${grandRankCounts[3]}</span>
                            <span style="font-size: 0.68rem; padding: 1px 4px; border-radius: 4px; background: rgba(52,211,153,0.2); color: #34d399; font-weight: 700;">4등:${grandRankCounts[4]}</span>
                            <span style="font-size: 0.68rem; padding: 1px 4px; border-radius: 4px; background: rgba(167,139,250,0.2); color: #a78bfa; font-weight: 700;">5등:${grandRankCounts[5]}</span>
                        </div>
                    </div>
                </div>

                <div style="display: flex; justify-content: flex-end; gap: 6px; margin-bottom: 10px;">
                    <button type="button" onclick="window.toggleAllAlgoRealReviews && window.toggleAllAlgoRealReviews(true)" class="btn-secondary" style="padding: 4px 8px; font-size: 0.72rem; border-radius: 6px; border: 1px solid rgba(255,255,255,0.15); background: rgba(30,41,59,0.8); color: #cbd5e1; cursor: pointer;">
                        <i class="fa-solid fa-angles-down"></i> 전체 펼치기
                    </button>
                    <button type="button" onclick="window.toggleAllAlgoRealReviews && window.toggleAllAlgoRealReviews(false)" class="btn-secondary" style="padding: 4px 8px; font-size: 0.72rem; border-radius: 6px; border: 1px solid rgba(255,255,255,0.15); background: rgba(30,41,59,0.8); color: #cbd5e1; cursor: pointer;">
                        <i class="fa-solid fa-angles-up"></i> 전체 접기
                    </button>
                </div>

                <!-- 7 Algorithms Grid -->
                <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 10px;">
                    ${fullDetailCardsHtml}
                </div>
            </div>
        </div>
    `;

    container.innerHTML = html;
}

/**
 * Toggle main collapsible view of 7 algorithms real review
 */
export function toggleAlgoReviewMainCollapse() {
    isAlgoReviewMainExpanded = !isAlgoReviewMainExpanded;
    render7AlgorithmsRealReviewSection();
}

/**
 * Toggle single algorithm details accordion
 */
export function toggleAlgoRealReviewAccordion(algoId) {
    algoAccordionStateMap[algoId] = !algoAccordionStateMap[algoId];
    render7AlgorithmsRealReviewSection();
}

/**
 * Toggle all algorithms details accordion
 */
export function toggleAllAlgoRealReviews(expand = true) {
    ['v4', 'v3', 'extra1', 'extra2', 'extra3', 'extra4', 'extra5'].forEach(id => {
        algoAccordionStateMap[id] = !!expand;
    });
    render7AlgorithmsRealReviewSection();
}


export function getSelectedComboCountOption() {
    const radios = document.getElementsByName('optComboCount');
    for (const r of radios) {
        if (r.checked) return parseInt(r.value);
    }
    return 10;
}

export function getEnsembleWinningHistory(comboObj, comboIndex) {
    const ledger = getLedger();
    const chkReportLogic = document.getElementById('chkUseV4ReportLogic');
    const useV4 = chkReportLogic ? chkReportLogic.checked : false;
    const targetVersionKeyword = useV4 ? 'V4.0' : 'V3.0';

    const winningHistory = [];
    const rankCounts = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    let totalPrize = 0;
    let totalPurchasedRounds = 0;

    for (const [roundStr, _] of Object.entries(ledger)) {
        const round = parseInt(roundStr);
        if (isNaN(round)) continue;

        const actualDraw = state.mergedHistory && state.mergedHistory[round];
        if (!actualDraw || !actualDraw.numbers) continue;

        const winningSet = new Set(actualDraw.numbers);
        const bonus = actualDraw.bonus;

        const purchases = getHistoricalTop10Combinations(round) || [];
        purchases.forEach(p => {
            const isMatchingVersion = p.version && (
                p.version.includes(targetVersionKeyword) ||
                (useV4 ? ((p.version.includes('올라운더') && !p.version.includes('올라운더 2') && !p.version.includes('올라운더2') && !p.version.includes('기본 2')) || p.version.includes('기본 1') || p.version.includes('V4.0')) : (p.version.includes('올라운더 2') || p.version.includes('올라운더2') || p.version.includes('기본 2') || p.version.includes('수학 퀀트') || p.version.includes('수학퀀트') || p.version.includes('V3.0')))
            );
            if (!isMatchingVersion && purchases.length > 1) return;

            const combos = p.combos || [];
            const matchedCombo = combos[comboIndex] || combos.find(c => c.meta && comboObj.meta && c.meta.name === comboObj.meta.name);

            if (matchedCombo) {
                totalPurchasedRounds++;
                const nums = getComboNumbers(matchedCombo);
                const matches = nums.filter(n => winningSet.has(n));
                const matchCount = matches.length;
                const hasBonus = nums.includes(bonus);

                let rank = 0;
                let prize = 0;
                let rankLabel = '';

                if (matchCount === 6) {
                    rank = 1;
                    prize = actualDraw.rank1Prize || 2000000000;
                    rankLabel = '1등';
                } else if (matchCount === 5 && hasBonus) {
                    rank = 2;
                    prize = 50000000;
                    rankLabel = '2등';
                } else if (matchCount === 5) {
                    rank = 3;
                    prize = 1500000;
                    rankLabel = '3등';
                } else if (matchCount === 4) {
                    rank = 4;
                    prize = 50000;
                    rankLabel = '4등';
                } else if (matchCount === 3) {
                    rank = 5;
                    prize = 5000;
                    rankLabel = '5등';
                }

                if (rank >= 1 && rank <= 5) {
                    rankCounts[rank]++;
                    totalPrize += prize;
                    winningHistory.push({
                        round,
                        rank,
                        rankLabel,
                        prize,
                        matchCount,
                        hasBonus
                    });
                }
            }
        });
    }

    winningHistory.sort((a, b) => b.round - a.round);

    return {
        totalPurchasedRounds,
        hasWins: winningHistory.length > 0,
        winningHistory,
        rankCounts,
        totalPrize,
        topRank: winningHistory.length > 0 ? Math.min(...winningHistory.map(w => w.rank)) : null
    };
}

/**
 * Check if a 6-number combo is registered in the confirmed purchase list for the target round
 * (Requires exact 6/6 numbers match)
 */
export function isComboPurchasedInConfirmedLedger(nums, targetRound = null) {
    if (!Array.isArray(nums) || nums.length !== 6) return false;
    const round = targetRound || (state.latestDrawData ? state.latestDrawData.drwNo + 1 : (state.latestRoundNum ? state.latestRoundNum + 1 : 1239));
    const ledger = getLedger();
    const roundPurchases = ledger[round] || ledger[String(round)] || [];
    if (!Array.isArray(roundPurchases) || roundPurchases.length === 0) return false;

    const userKey = [...nums].sort((a, b) => a - b).join(',');

    for (const receipt of roundPurchases) {
        if (!receipt || !Array.isArray(receipt.combos)) continue;
        for (const combo of receipt.combos) {
            const cNums = getComboNumbers(combo);
            if (Array.isArray(cNums) && cNums.length === 6) {
                const cKey = [...cNums].sort((a, b) => a - b).join(',');
                if (cKey === userKey) {
                    return true;
                }
            }
        }
    }
    return false;
}

export async function renderTop5Combinations(isRollingAnimation = false) {
    try {
        let rawAuth = (typeof SafeAuth !== 'undefined' ? SafeAuth.get() : (typeof window !== 'undefined' && window.SafeAuth ? window.SafeAuth.get() : null)) || 'guest';
        if (typeof rawAuth === 'string' && rawAuth.startsWith('{')) {
            try {
                const parsed = JSON.parse(rawAuth);
                rawAuth = parsed.userid || parsed.userId || parsed.id || rawAuth;
            } catch(e) {}
        }
        const authId = (rawAuth || '').trim();
        const cleanAuth = authId.toLowerCase();
        const isAdmin = (cleanAuth === 'master' || cleanAuth === 'admin' || (typeof isAdminUser === 'function' && isAdminUser(cleanAuth)));
        const viewingUser = (typeof window !== 'undefined' && (window.selectedAdminViewingUser || window.generatorAdminViewingUser)) ? (window.selectedAdminViewingUser || window.generatorAdminViewingUser) : null;
        const effectiveUserId = getEffectiveGeneratorUserId();

        if (typeof render7AlgorithmsRealReviewSection === 'function') {
            setTimeout(() => {
                try {
                    render7AlgorithmsRealReviewSection();
                } catch(e) {
                    console.warn('[render7AlgorithmsRealReviewSection deferred error]', e);
                }
            }, 50);
        }

        // Non-blocking background fetch of user list for admin dropdown
        if (isAdmin && (!state.allRegisteredUsersList || state.allRegisteredUsersList.length === 0) && (window.db || db)) {
            const firestore = window.db || (db && typeof db.getFirestore === 'function' ? db.getFirestore() : null);
            if (firestore) {
                firestore.collection('lotto_users').get().then(uSnap => {
                    state.allRegisteredUsersList = [];
                    uSnap.forEach(d => {
                        const uId = d.id.trim().toLowerCase();
                        if (uId.startsWith('{') || uId.startsWith('test_') || uId.startsWith('notif_') || uId.startsWith('notifs_') || uId === 'app_latest_version' || uId === 'dashboard_summary_latest' || uId === 'user_alpha' || uId === 'user_beta' || uId === 'sample' || uId === 'hms' || uId === 'admin') return;
                        const uData = d.data() || {};
                        if (uData.isDeleted === true || uData.status === 'trash' || uData.status === 'deleted') return;
                        const isPerm = !!(uData.isPermanent === true || uData.isPermanent === 'true' || uData.userType === 'permanent' || uData.isAdmin === true || uData.role === 'admin' || d.id === 'master' || d.id === 'admin');
                        if (typeof window !== 'undefined' && typeof window.setIsPermanentCache === 'function') {
                            window.setIsPermanentCache(d.id, isPerm);
                        }
                        state.allRegisteredUsersList.push({
                            id: d.id,
                            name: uData.realName || d.id,
                            realName: uData.realName || d.id,
                            phone: uData.phoneNumber || '',
                            isAdmin: !!(uData.isAdmin === true || uData.role === 'admin' || d.id === 'master' || d.id === 'admin'),
                            isPermanent: isPerm,
                            userType: uData.userType || (isPerm ? 'permanent' : 'regular'),
                            createdAt: uData.createdAt || null
                        });
                    });
                }).catch(e => console.warn('[Background lotto_users fetch]', e));
            }
        }

        // Admin User Selector Injection for Generator View
        const adminBarContainer = document.getElementById('generatorAdminUserBarContainer') || (() => {
            const existing = document.getElementById('generatorAdminUserBarContainer');
            if (existing) return existing;
            const heroBanner = document.querySelector('.generator-hero') || document.querySelector('.hero-banner') || document.getElementById('combinationsContainer')?.parentElement;
            if (heroBanner && isAdmin) {
                const bar = document.createElement('div');
                bar.id = 'generatorAdminUserBarContainer';
                bar.style.marginBottom = '12px';
                heroBanner.parentElement.insertBefore(bar, heroBanner);
                return bar;
            }
            return null;
        })();

        if (isAdmin && adminBarContainer) {
            const rawUserList = (state.allRegisteredUsersList && state.allRegisteredUsersList.length > 0)
                ? state.allRegisteredUsersList
                : getAllUnifiedRegisteredUsers();
            const userList = (rawUserList || []).filter(u => u && u.id && !isSystemOrDummyUser(u.id) && u.isDeleted !== true && u.status !== 'trash' && u.status !== 'deleted');
            let userOptions = `<option value="${authId}" ${effectiveUserId === authId ? 'selected' : ''}>👑 관리자 본인 (${authId})</option>`;
            userOptions += `<option value="all" ${effectiveUserId === 'all' ? 'selected' : ''}>🌐 전체 회원 종합 실적</option>`;
            userList.forEach(u => {
                if ((u.id || '').toLowerCase().trim() !== cleanAuth) {
                    const uName = u.name || u.realName || u.id;
                    userOptions += `<option value="${u.id}" ${effectiveUserId.toLowerCase() === (u.id || '').toLowerCase().trim() ? 'selected' : ''}>👤 ${u.id} (${uName}${u.phone ? ` / ${u.phone}` : ''})</option>`;
                }
            });

            let currentLabel = '👑 관리자 본인';
            if (effectiveUserId === 'all') {
                currentLabel = '🌐 전체 회원 종합';
            } else if (effectiveUserId.toLowerCase() !== cleanAuth) {
                const foundU = userList.find(u => (u.id || '').toLowerCase().trim() === effectiveUserId.toLowerCase());
                currentLabel = foundU ? `👤 ${(foundU.name || foundU.realName || foundU.id)} (${foundU.id})` : `👤 ${effectiveUserId}`;
            }

            adminBarContainer.innerHTML = `
                <div class="generator-admin-bar" style="background: linear-gradient(135deg, rgba(245, 158, 11, 0.15) 0%, rgba(15, 23, 42, 0.95) 100%); border: 1.5px solid rgba(245, 158, 11, 0.45); border-radius: 12px; padding: 10px 14px; margin-bottom: 12px; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px; max-width: 100%; box-sizing: border-box; overflow: hidden;">
                    <div style="display: flex; align-items: center; gap: 8px; min-width: 0; flex: 1 1 220px;">
                        <i class="fa-solid fa-crown" style="color: #fbbf24; font-size: 1.1rem; flex-shrink: 0;"></i>
                        <div style="min-width: 0;">
                            <strong style="color: #fbbf24; font-size: 0.84rem; display: block; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">[관리자 전용] 회원별 AI 추천번호 실시간 확인</strong>
                            <div style="font-size: 0.72rem; color: #cbd5e1; word-break: break-all;">선택한 회원(<span style="color:#38bdf8; font-weight:700;">${effectiveUserId}</span>)에게 배정된 고유 AI 추천 조합 확인</div>
                        </div>
                    </div>
                    <div class="generator-admin-select-wrapper" style="display: flex; align-items: center; gap: 6px; min-width: 0; flex: 1 1 auto; max-width: 100%; box-sizing: border-box;">
                        <label style="font-size: 0.78rem; color: #fbbf24; font-weight: 700; white-space: nowrap; flex-shrink: 0;"><i class="fa-solid fa-users"></i> 회원 선택:</label>
                        <button type="button" id="btnGeneratorUserTrigger" class="slim-picker-trigger slim-picker-trigger-amber" onclick="window.openSlimMemberPickerForGenerator && window.openSlimMemberPickerForGenerator()" style="flex: 1; min-width: 0;">
                            <i class="fa-solid fa-user-check" style="color: #fbbf24; font-size: 0.75rem; flex-shrink: 0;"></i>
                            <span id="generatorUserDisplayLabel" style="overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 0.78rem; font-weight: 700;">${currentLabel}</span>
                            <i class="fa-solid fa-chevron-down" style="font-size: 0.65rem; color: #94a3b8; margin-left: auto; flex-shrink: 0;"></i>
                        </button>
                        <select id="generatorAdminUserSelect" onchange="window.changeGeneratorAdminViewingUser && window.changeGeneratorAdminViewingUser(this.value)" style="display: none;">
                            ${userOptions}
                        </select>
                    </div>
                </div>
            `;
        } else if (!isAdmin) {
            const existing = document.getElementById('generatorAdminUserBarContainer');
            if (existing) existing.remove();
        }

        const container = document.getElementById('combinationsContainer');
        if (!container) return;

        if (typeof isUserSuspended === 'function' && isUserSuspended(effectiveUserId)) {
            container.innerHTML = `
                <div style="background: linear-gradient(135deg, rgba(239,68,68,0.15) 0%, rgba(15, 23, 42, 0.95) 100%); border: 1.5px solid rgba(239,68,68,0.4); border-radius: 14px; padding: 36px 20px; text-align: center; margin: 20px 0;">
                    <div style="width: 60px; height: 60px; border-radius: 50%; background: rgba(239,68,68,0.2); border: 2px solid #ef4444; color: #ef4444; font-size: 1.8rem; display: inline-flex; align-items: center; justify-content: center; margin-bottom: 16px;">
                        <i class="fa-solid fa-user-slash"></i>
                    </div>
                    <h3 style="color: #fca5a5; font-size: 1.15rem; font-weight: 800; margin-bottom: 8px;">계정 이용 정지 상태 안내</h3>
                    <p style="color: #cbd5e1; font-size: 0.88rem; max-width: 480px; margin: 0 auto 18px; line-height: 1.6;">
                        회원(<strong style="color:#f87171;">${effectiveUserId}</strong>) 계정은 현재 <strong style="color:#ef4444;">이용 정지</strong> 상태입니다.<br>
                        정지 기간 동안에는 AI 추천번호 발급 및 실시간 조합 열람이 제한됩니다.
                    </p>
                    <div style="font-size: 0.78rem; color: #94a3b8; background: rgba(0,0,0,0.3); padding: 10px 16px; border-radius: 8px; display: inline-block;">
                        이용 문의 및 정지 해제 신청은 서비스 관리자에게 문의해 주세요.
                    </div>
                </div>
            `;
            return;
        }

        container.innerHTML = `
            <!-- 📱 10조합 뷰 모드 툴바 -->
            <div class="combo-view-toolbar" style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 14px; padding: 8px 14px; background: rgba(15, 23, 42, 0.7); border: 1px solid rgba(255,255,255,0.08); border-radius: 10px; flex-wrap: wrap; gap: 8px;">
                <span style="font-size: 0.78rem; color: #cbd5e1; display: inline-flex; align-items: center; gap: 6px;">
                    <i class="fa-solid fa-sparkles" style="color: #fbbf24;"></i>
                    <span>이번 주 AI 추천 조합: <strong>총 10게임 배정 완료</strong></span>
                    <span style="font-size: 0.68rem; color: #34d399; background: rgba(16, 185, 129, 0.15); border: 1px solid rgba(16, 185, 129, 0.3); padding: 1px 6px; border-radius: 4px; font-weight: 700;">실시간 배정됨</span>
                </span>
                <button type="button" id="btnToggleAllComboDetails" style="background: rgba(56, 189, 248, 0.12); border: 1px solid rgba(56, 189, 248, 0.4); color: #38bdf8; font-size: 0.74rem; font-weight: 800; padding: 4px 10px; border-radius: 6px; cursor: pointer; display: inline-flex; align-items: center; gap: 5px; transition: all 0.2s ease;">
                    <i class="fa-solid fa-layer-group"></i> <span id="lblToggleAllText">전체 10게임 상세 펼치기</span>
                </button>
            </div>
        `;

        state.comboChartInstances.forEach(c => c.destroy());
        state.comboChartInstances = [];

        const comboCount = getSelectedComboCountOption();
        const el_heroComboCountText = document.getElementById('heroComboCountText');
        if (el_heroComboCountText) el_heroComboCountText.textContent = `${comboCount}세트`;

        const curUpcomingRound = (typeof getUpcomingLottoRound === 'function' ? getUpcomingLottoRound() : (typeof window !== 'undefined' && window.getUpcomingLottoRound ? window.getUpcomingLottoRound() : (state.latestDrawData ? state.latestDrawData.drwNo + 1 : 1243)));
        const chkReportLogic = document.getElementById('chkUseV4ReportLogic');
        const localPref = localStorage.getItem('lotto_pref_v4');
        const currentAlgo = state.currentSelectedAlgoId || (localPref === 'ar3' || localPref === 'extra1' || localPref === 'v5' ? 'extra1' : (localPref === 'false' ? 'v3' : 'v4'));
        const isAr3 = (currentAlgo === 'extra1' || currentAlgo === 'ar3' || currentAlgo === 'v5');
        const isV4 = isAr3 ? false : (chkReportLogic ? chkReportLogic.checked : (localPref !== 'false'));

        // 🛡️ 포렌식 다이내믹 워터마크 (화면 캡처 유출 시 배정자 즉시 추적)
        const watermarkEl = document.createElement('div');
        watermarkEl.className = 'forensic-watermark-layer';
        watermarkEl.setAttribute('aria-hidden', 'true');
        watermarkEl.innerHTML = Array(16).fill(0).map(() => `
            <div class="forensic-watermark-item">
                <span>LUCKY777 · ${String(effectiveUserId || 'guest').toUpperCase()} · 제${curUpcomingRound}회 · 보안배정</span>
            </div>
        `).join('');
        container.appendChild(watermarkEl);

        let allCombos;
        if (isAr3) {
            allCombos = computeAbsoluteTop10Combinations(false, curUpcomingRound, 'ar3', true, effectiveUserId);
            if (!allCombos || !Array.isArray(allCombos) || allCombos.length === 0) {
                allCombos = computeAbsoluteTop10Combinations(true, curUpcomingRound, 'ar3', true, effectiveUserId);
            }
            state.fixedTop5Combinations_ar3 = allCombos;
            state.fixedTop5Combinations_ar3_userId = effectiveUserId;
            state.fixedTop5Combinations_ar3_round = curUpcomingRound;
        } else if (isV4) {
            allCombos = computeAbsoluteTop10Combinations(false, curUpcomingRound, 'v4', true, effectiveUserId);
            if (!allCombos || !Array.isArray(allCombos) || allCombos.length === 0) {
                allCombos = computeAbsoluteTop10Combinations(true, curUpcomingRound, 'v4', true, effectiveUserId);
            }
            state.fixedTop5Combinations_v4 = allCombos;
            state.fixedTop5Combinations_v4_userId = effectiveUserId;
            state.fixedTop5Combinations_v4_round = curUpcomingRound;
        } else {
            allCombos = computeAbsoluteTop10Combinations(false, curUpcomingRound, 'v3', true, effectiveUserId);
            if (!allCombos || !Array.isArray(allCombos) || allCombos.length === 0) {
                allCombos = computeAbsoluteTop10Combinations(true, curUpcomingRound, 'v3', true, effectiveUserId);
            }
            state.fixedTop5Combinations_v3 = allCombos;
            state.fixedTop5Combinations_v3_userId = effectiveUserId;
            state.fixedTop5Combinations_v3_round = curUpcomingRound;
        }

        if (!allCombos || !Array.isArray(allCombos) || allCombos.length === 0) {
            allCombos = computeAbsoluteTop10Combinations(true, curUpcomingRound, isAr3 ? 'ar3' : (isV4 ? 'v4' : 'v3'), true, effectiveUserId);
        }

        // 🔒 차기 회차에 대해 사용자별 7대 알고리즘 영구 불변 스냅샷 자동 생성/보존 (Write-Once)
        // 단, 직전 회차(curUpcomingRound - 1)가 아직 스크랩 전이라면 스크랩 완료 직후 저장하도록 대기
        const isPrevRoundSynced = (state.latestRoundNum || 0) >= (curUpcomingRound - 1);
        if (isPrevRoundSynced && typeof saveUserWeeklyRecommendationSnapshot === 'function' && effectiveUserId && effectiveUserId !== 'all' && !isSystemOrDummyUser(effectiveUserId)) {
            saveUserWeeklyRecommendationSnapshot(effectiveUserId, curUpcomingRound).catch(e => console.warn('[Auto Snapshot Error]', e));
        }

        if (!allCombos || !Array.isArray(allCombos) || allCombos.length === 0) {
            allCombos = computeAbsoluteTop10Combinations(true, curUpcomingRound, isV4 ? 'v4' : 'v3', true, effectiveUserId);
        }

        state.fixedTop5Combinations = allCombos;
        let activeCombinations = (Array.isArray(allCombos) && allCombos.length > 0) 
            ? allCombos.slice(0, comboCount) 
            : computeAbsoluteTop10Combinations(true, curUpcomingRound, 'v4', true, effectiveUserId).slice(0, comboCount);

        if (!activeCombinations || activeCombinations.length === 0) {
            allCombos = computeAbsoluteTop10Combinations(true, curUpcomingRound, 'v4', true, effectiveUserId);
            state.fixedTop5Combinations = allCombos;
            activeCombinations = allCombos.slice(0, comboCount);
        }

        activeCombinations.forEach((comboObj, index) => {
            const numbers = Array.isArray(comboObj.numbers) ? comboObj.numbers : [];
            const strat = comboObj.meta || {
                rankBadge: `TOP ${index + 1}`,
                rankClass: 'top-1-badge',
                badgeClass: 'strategy-a',
                name: comboObj.name || `추천 조합 #${index + 1}`,
                tag: 'AI 퀀트 앙상블',
                desc: '확률 모델 기반 추천 번호',
                lawName: 'AI 퀀트 모델',
                probRationale: '과거 당첨 통계 기반 추천',
                numReasons: ['통계 모델 기반 추출'],
                targetBenefit: '당첨 확률 극대화'
            };
            const stats = comboObj.stats || {
                evScore: 70,
                oddEvenRatio: '3:3',
                sum: numbers.reduce((a, b) => a + b, 0) || 135,
                highCount: numbers.filter(n => n >= 32).length || 0,
                neighborCount: 0,
                binomialWaveIndex: 89,
                payoutMultiplier: '1.00',
                probBalanceScore: 32,
                biasAvoidanceScore: 22
            };
            const winData = getEnsembleWinningHistory(comboObj, index);
            const isPurchased = isComboPurchasedInConfirmedLedger(numbers, curUpcomingRound);

            const cardEl = document.createElement('div');
            cardEl.className = 'combo-card is-compact';
            cardEl.setAttribute('data-combo-idx', String(index));
            cardEl.setAttribute('data-numbers', numbers.join(','));
            if (isPurchased) {
                cardEl.style.borderColor = 'rgba(16, 185, 129, 0.6)';
                cardEl.style.boxShadow = '0 0 15px rgba(16, 185, 129, 0.15)';
            }

            const isSaved = (state.savedCombinations || []).some(s => s.numbers && s.numbers.join(',') === numbers.join(','));

            const purchasedBadgeHtml = isPurchased ? `
                <span class="badge-purchased-tag" style="background: rgba(16, 185, 129, 0.2); border: 1.5px solid #10b981; color: #34d399; font-size: 0.72rem; padding: 2px 7px; border-radius: 6px; font-weight: 800; display: inline-flex; align-items: center; gap: 4px; box-shadow: 0 0 10px rgba(16, 185, 129, 0.35); vertical-align: middle;">
                    <i class="fa-solid fa-circle-check"></i> 구매
                </span>
            ` : '';

            // Build winning history badge & panel HTML
            let winHistoryHtml = '';
            if (winData && winData.hasWins) {
                const rankPills = Object.entries(winData.rankCounts || {})
                    .filter(([_, cnt]) => cnt > 0)
                    .map(([r, cnt]) => {
                        const color = r === '1' ? '#fbbf24' : r === '2' ? '#60a5fa' : r === '3' ? '#fb923c' : r === '4' ? '#4ade80' : '#cbd5e1';
                        return `<span style="display:inline-flex;align-items:center;gap:3px;padding:2px 8px;border-radius:12px;background:rgba(255,255,255,0.08);border:1px solid ${color};color:${color};font-size:0.75rem;font-weight:700;">${r}등: ${cnt}회</span>`;
                    }).join('');

                const recentWinsStr = (winData.winningHistory || []).slice(0, 3)
                    .map(w => `<strong style="color:#fbbf24;">${w.round}회(${w.rankLabel})</strong>`)
                    .join(', ');

                winHistoryHtml = `
                    <div style="background: linear-gradient(135deg, rgba(245, 158, 11, 0.12) 0%, rgba(16, 185, 129, 0.06) 100%); border: 1px solid rgba(245, 158, 11, 0.35); border-radius: 12px; padding: 10px 14px; margin-top: 10px; display: flex; flex-direction: column; gap: 6px;">
                        <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 6px;">
                            <div style="display: flex; align-items: center; gap: 6px; font-size: 0.82rem; font-weight: 800; color: #fbbf24;">
                                <i class="fa-solid fa-trophy"></i>
                                <span>실구매 검증 당첨 이력</span>
                                <span style="font-size: 0.72rem; padding: 1px 6px; border-radius: 10px; background: rgba(245,158,11,0.25); color: #fef08a;">최고 ${winData.topRank}등</span>
                            </div>
                            <div style="font-size: 0.8rem; font-weight: 800; color: #34d399;">
                                누적 당첨금: +${(winData.totalPrize || 0).toLocaleString()}원
                            </div>
                        </div>
                        <div style="display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 6px; font-size: 0.76rem; color: #cbd5e1;">
                            <div style="display: flex; gap: 4px; flex-wrap: wrap;">
                                ${rankPills}
                            </div>
                            <div style="color: #94a3b8;">
                                최근 당첨: ${recentWinsStr}
                            </div>
                        </div>
                    </div>
                `;
            } else {
                winHistoryHtml = `
                    <div style="background: rgba(0, 0, 0, 0.25); border: 1px dashed rgba(255, 255, 255, 0.08); border-radius: 10px; padding: 6px 12px; margin-top: 8px; display: flex; justify-content: space-between; align-items: center; font-size: 0.75rem; color: #94a3b8;">
                        <span><i class="fa-solid fa-chart-pie" style="color: #60a5fa;"></i> 실구매 분석 데이터: <strong>${(winData && winData.totalPurchasedRounds > 0) ? `누적 ${winData.totalPurchasedRounds}회차 추적` : '이번 회차 신규 포트폴리오'}</strong></span>
                        <span style="color: #cbd5e1;">🎯 1~3등 당첨 타겟</span>
                    </div>
                `;
            }

            const safeProbPct = typeof stats.probBalanceScore === 'number' ? (stats.probBalanceScore / 50 * 100).toFixed(0) : '60';
            const safeBiasPct = typeof stats.biasAvoidanceScore === 'number' ? (stats.biasAvoidanceScore / 50 * 100).toFixed(0) : '50';
            const safeWaveIndex = stats.binomialWaveIndex !== undefined ? stats.binomialWaveIndex : 89;
            const safePayoutMult = stats.payoutMultiplier !== undefined ? stats.payoutMultiplier : '1.00';

            cardEl.innerHTML = `
                <!-- 📱 모바일 컴팩트 요약 행 (1안: 48px 슬림 1열 리스트) -->
                <div class="combo-compact-row" data-index="${index}">
                    <div class="combo-compact-left">
                        <span class="combo-compact-num ${index < 3 ? 'num-gold' : ''}">#${(index + 1).toString().padStart(2, '0')}</span>
                        <div class="combo-compact-balls">
                            ${numbers.map(n => `<span data-ball-num="${n}" class="ball-mono lotto-ball lotto-ball-xs ${getBallColorClass(n)}">${n.toString().padStart(2, '0')}</span>`).join('')}
                        </div>
                        ${isPurchased ? `<span class="combo-compact-purchased"><i class="fa-solid fa-circle-check"></i> 구매</span>` : ''}
                    </div>
                    <div class="combo-compact-right">
                        <span class="combo-compact-ev">EV <strong>${stats.evScore || 70}</strong></span>
                        <span class="combo-compact-name">${strat.name || `조합 #${index + 1}`}</span>
                        <i class="fa-solid fa-chevron-down combo-expand-arrow"></i>
                    </div>
                </div>
                <!-- 📂 상세 내용 (기본 항상 표시) -->
                <div class="combo-detail-section">
                <div class="combo-header">
                    <div class="combo-title-group">
                        <span class="rank-badge ${strat.rankClass || 'top-1-badge'}">${strat.rankBadge || `TOP ${index + 1}`}</span>
                        <div class="combo-title-text-wrap">
                            <div class="combo-name">
                                <span class="combo-name-title">${strat.name || `추천 조합 #${index + 1}`}</span>
                                <span class="chart-tag">${strat.tag || 'AI 퀀트'}</span>
                                ${purchasedBadgeHtml}
                            </div>
                            <div class="combo-desc">${strat.desc || 'AI 퀀트 확률 모델 추천 번호'}</div>
                        </div>
                    </div>
                    <div class="combo-actions">
                        <button class="btn-icon btn-save ${isSaved ? 'saved-active' : ''}" title="보관함 저장" data-index="${index}">
                            <i class="fa-solid fa-bookmark"></i>
                        </button>
                    </div>
                </div>

                <div class="combo-body">
                    <div class="balls-row">
                        ${numbers.map(n => `
                            <div data-ball-num="${n}" class="ball-mono lotto-ball ${getBallColorClass(n)} ${isRollingAnimation ? 'ball-rolling' : ''}">${n.toString().padStart(2, '0')}</div>
                        `).join('')}
                    </div>
                    <div class="combo-stats">
                        <div class="stat-pill"><i class="fa-solid fa-scale-unbalanced-flip"></i> 홀짝 <strong>${stats.oddEvenRatio || '3:3'}</strong></div>
                        <div class="stat-pill"><i class="fa-solid fa-calculator"></i> 번호합 <strong>${stats.sum || 135}</strong></div>
                        <div class="stat-pill"><i class="fa-solid fa-arrow-up-1-9"></i> 고번대 <strong>${stats.highCount || 0}개</strong></div>
                        <div class="stat-pill"><i class="fa-solid fa-code-compare"></i> 이웃수(±1) <strong>${stats.neighborCount || 0}개</strong></div>
                        <div class="stat-pill ev-score"><i class="fa-solid fa-shield-halved"></i> EV지수 <strong>${stats.evScore || 70}점</strong></div>
                    </div>
                    ${winHistoryHtml}
                </div>

                <!-- 📱 모바일 사용성 극대화: 상세 퀀트 분석 & 차트 토글 버튼 -->
                <button type="button" class="btn-toggle-combo-details" data-index="${index}" style="width: 100%; margin-top: 10px; padding: 8px 12px; background: rgba(255,255,255,0.03); border: 1px dashed rgba(255,255,255,0.18); border-radius: 8px; color: #cbd5e1; font-size: 0.76rem; font-weight: 700; cursor: pointer; display: flex; align-items: center; justify-content: space-between; transition: all 0.2s ease;">
                    <span style="display: flex; align-items: center; gap: 6px;">
                        <i class="fa-solid fa-chart-pie" style="color: #fbbf24;"></i>
                        <span>상세 퀀트 분석 &amp; 레이더 차트</span>
                    </span>
                    <span class="toggle-status" style="font-size: 0.72rem; color: #94a3b8; display: inline-flex; align-items: center; gap: 5px;">
                        <span class="lbl-toggle">상세 분석 보기</span>
                        <i class="fa-solid fa-chevron-down toggle-arrow" style="transition: transform 0.25s ease;"></i>
                    </span>
                </button>

                <!-- 📂 접이식 상세 퀀트 분석 서랍 (기본 접힘) -->
                <div class="combo-deep-details-drawer" id="comboDeepDetails-${index}" style="display: none; margin-top: 12px; padding-top: 12px; border-top: 1px dashed rgba(255,255,255,0.1);">
                    <!-- EV Metric Panel -->
                    <div class="ev-metric-panel">
                        <div class="ev-panel-header">
                            <div class="ev-main-badge"><i class="fa-solid fa-chart-line-up"></i> 산정 기대가치 (EV Index): <strong>${stats.evScore || 70}점</strong> / 100점</div>
                            <div class="ev-payout-badge"><i class="fa-solid fa-wave-square"></i> 이항 모멘텀 지수: <strong>${safeWaveIndex}pt</strong> | 독점 수령: <strong>${safePayoutMult}배</strong></div>
                        </div>
                        <div class="ev-breakdown-row">
                            <div class="ev-bar-item">
                                <span class="ev-bar-label">통계적 출현 수렴도</span>
                                <div class="ev-bar-track"><div class="ev-bar-fill" style="width: ${safeProbPct}%;"></div></div>
                                <span class="ev-bar-val">${stats.probBalanceScore || 32} / 50pt</span>
                            </div>
                            <div class="ev-bar-item">
                                <span class="ev-bar-label">인지편향 회피 (독점율)</span>
                                <div class="ev-bar-track"><div class="ev-bar-fill gold-fill" style="width: ${safeBiasPct}%;"></div></div>
                                <span class="ev-bar-val">${stats.biasAvoidanceScore || 22} / 50pt</span>
                            </div>
                        </div>
                    </div>

                    <!-- Visual Recommendation Charts Box -->
                    <div class="combo-visual-chart-box">
                        <div class="chart-box-header" data-index="${index}">
                            <span><i class="fa-solid fa-chart-pie"></i> <strong>추출 번호별 누적 출현 빈도 &amp; 레이더 평가 차트</strong></span>
                            <button class="btn-chart-toggle"><i class="fa-solid fa-chevron-down"></i> Visual Graph</button>
                        </div>
                        <div class="chart-box-content" id="comboChartContent-${index}">
                            <div class="combo-charts-layout">
                                <div class="combo-chart-item">
                                    <span class="mini-chart-title">번호별 역대 출현 횟수 비교 (1100회+ 전수)</span>
                                    <div class="mini-chart-wrapper">
                                        <canvas id="comboBarChart-${index}"></canvas>
                                    </div>
                                </div>
                                <div class="combo-chart-item">
                                    <span class="mini-chart-title">5대 통계 평가 요소 레이더 (Radar)</span>
                                    <div class="mini-chart-wrapper">
                                        <canvas id="comboRadarChart-${index}"></canvas>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>

                    <!-- Detailed Probabilistic Rationale Box with Per-Number Reasons -->
                    <div class="rationale-box">
                        <div class="rationale-header" data-index="${index}">
                            <div class="rationale-title">
                                <i class="fa-solid fa-square-root-variable"></i>
                                <span>역대 전수 분석 확률적 추천 이유 (상세)</span>
                                <span class="law-tag">${strat.lawName || 'AI 퀀트 전략'}</span>
                            </div>
                            <button class="rationale-toggle-btn"><i class="fa-solid fa-chevron-down"></i></button>
                        </div>
                        <div class="rationale-content" id="rationaleContent-${index}">
                            <p class="rationale-text"><i class="fa-solid fa-circle-info"></i> ${strat.probRationale || '과거 당첨 통계 기반 추천'}</p>
                            
                            <div style="margin: 8px 0; padding-left: 4px;">
                                <strong style="font-size:0.78rem; color:var(--primary-light);"><i class="fa-solid fa-list-check"></i> 번호별 상세 추출 근거:</strong>
                                <ul style="list-style:none; padding: 4px 0 0 10px; font-size:0.75rem; color:var(--text-secondary); line-height:1.6;">
                                    ${(strat.numReasons || ['올라운더 1 및 올라운더 2 정밀 통계 기반 추출']).map(r => `<li>• ${r}</li>`).join('')}
                                </ul>
                            </div>

                            <div class="rationale-benefit">
                                <i class="fa-solid fa-bullseye"></i> <strong>기대 목표:</strong> ${strat.targetBenefit || '당첨 기댓값 극대화'}
                            </div>
                        </div>
                    </div>
                </div>
                </div>
            `;
            container.appendChild(cardEl);
        });

        if (isRollingAnimation) {
            setTimeout(() => {
                document.querySelectorAll('.lotto-ball').forEach(b => b.classList.remove('ball-rolling'));
            }, 600);
        }

        try { attachCardEvents(); } catch(e) { console.warn('[attachCardEvents Error]', e); }
        try { renderWeeklyCoreNumbersCard(effectiveUserId, curUpcomingRound, isAr3 ? 'extra1' : (isV4 ? 'v4' : 'v3')); } catch(e) { console.warn('[renderWeeklyCoreNumbersCard Error]', e); }
        try { applyWeeklyCoreHighlightFilter(); } catch(e) { console.warn('[applyWeeklyCoreHighlightFilter Error]', e); }
        try { renderAllComboCharts(activeCombinations); } catch(e) {}
        try { renderExtraAddonPacksSection(); } catch(e) { console.warn('[renderExtraAddonPacksSection Error]', e); }
        try { updateTop7AlgoUI(); } catch(e) { console.warn('[updateTop7AlgoUI Error]', e); }

    } catch (err) {
        console.error('Error in renderTop5Combinations:', err);
        const container = document.getElementById('combinationsContainer');
        if (container) {
            container.innerHTML = `
                <div style="background: rgba(239, 68, 68, 0.12); border: 1.5px solid rgba(239, 68, 68, 0.4); border-radius: 12px; padding: 16px; text-align: center; color: #fca5a5; margin: 12px 0;">
                    <div style="font-size: 0.95rem; font-weight: 800; margin-bottom: 6px; color: #f87171;">
                        <i class="fa-solid fa-triangle-exclamation"></i> 이번 주 추천 번호 표시 중 일시적 오류가 발생했습니다.
                    </div>
                    <p style="font-size: 0.78rem; color: #cbd5e1; margin-bottom: 12px;">아래 버튼을 터치하시면 회원님의 고유 AI 추천 10조합을 즉시 새로고침합니다.</p>
                    <button type="button" onclick="window.handleGenerateAllClick && window.handleGenerateAllClick()" style="background: linear-gradient(135deg, #ef4444 0%, #dc2626 100%); color: #fff; font-weight: 800; font-size: 0.84rem; border: none; padding: 8px 18px; border-radius: 8px; cursor: pointer; display: inline-flex; align-items: center; gap: 6px; box-shadow: 0 4px 12px rgba(239, 68, 68, 0.35);">
                        <i class="fa-solid fa-rotate"></i> 1초 번호 다시 불러오기
                    </button>
                </div>
            `;
        }
        try { updateTop7AlgoUI(); } catch(e) {}
    }
}

/**
 * 📊 Render single combo chart on-demand when expanded (Optimizes performance & mobile responsiveness)
 */
export function renderSingleComboChart(index, comboObj) {
    if (typeof window.Chart !== 'function' || !comboObj) return;
    try {
        const barCtx = document.getElementById(`comboBarChart-${index}`);
        const radarCtx = document.getElementById(`comboRadarChart-${index}`);
        if (!barCtx || !radarCtx || typeof barCtx.getContext !== 'function' || typeof radarCtx.getContext !== 'function') return;

        const numbers = comboObj.numbers || [];
        const stats = comboObj.stats || { evScore: 70, oddEvenRatio: '3:3', totalSum: 135, patternCount: 0 };

        // Check if chart instance already exists
        const existingBar = Chart.getChart(barCtx);
        if (existingBar) {
            existingBar.resize();
        } else {
            const barChart = new window.Chart(barCtx.getContext('2d'), {
                type: 'bar',
                data: {
                    labels: numbers.map(n => `${n}번`),
                    datasets: [{
                        label: '출현 횟수',
                        data: numbers.map(n => state.HISTORICAL_FREQUENCY[n] || 135),
                        backgroundColor: numbers.map(n => getBallHexColor(n)),
                        borderRadius: 6
                    }]
                },
                options: {
                    responsive: true,
                    maintainAspectRatio: false,
                    plugins: { legend: { display: false } },
                    scales: {
                        x: { ticks: { color: '#94a3b8', font: { size: 10 } }, grid: { display: false } },
                        y: { ticks: { color: '#94a3b8' }, grid: { color: 'rgba(255,255,255,0.05)' } }
                    }
                }
            });
            state.comboChartInstances.push(barChart);
        }

        const existingRadar = Chart.getChart(radarCtx);
        if (existingRadar) {
            existingRadar.resize();
        } else {
            const radarChart = new window.Chart(radarCtx.getContext('2d'), {
                type: 'radar',
                data: {
                    labels: ['빈도 모멘텀', '미출현 반등력', '고번대 독점', '구간 분산도', '홀짝 밸런스'],
                    datasets: [{
                        label: comboObj.name || `조합 #${index+1}`,
                        data: [
                            stats.freqIndex || 70,
                            stats.overdueIndex || 70,
                            Math.min(95, (stats.highCount || 3) * 28),
                            Math.min(95, (stats.sectionCount || 4) * 22),
                            (stats.probBalanceScore || 40) * 1.8
                        ],
                        backgroundColor: 'rgba(99, 102, 241, 0.25)',
                        borderColor: '#818cf8',
                        pointBackgroundColor: '#6366f1',
                        borderWidth: 2
                    }]
                },
                options: {
                    responsive: true,
                    maintainAspectRatio: false,
                    plugins: { legend: { display: false } },
                    scales: {
                        r: {
                            angleLines: { color: 'rgba(255,255,255,0.08)' },
                            grid: { color: 'rgba(255,255,255,0.08)' },
                            pointLabels: { color: '#cbd5e1', font: { size: 10 } },
                            ticks: { display: false, max: 100 }
                        }
                    }
                }
            });
            state.comboChartInstances.push(radarChart);
        }
    } catch(err) {
        console.warn('[renderSingleComboChart Warning]', err.message);
    }
}

export function renderAllComboCharts(activeCombinations) {
    // Left empty for lazy on-demand rendering when user clicks [상세 분석 펼치기]
    // Dramatically speeds up mobile page load and saves device battery!
}

export function attachCardEvents() {
    // 📱 모바일 컴팩트 행 클릭 → 카드 펼치기/접기
    document.querySelectorAll('.combo-compact-row').forEach(row => {
        row.addEventListener('click', (e) => {
            e.stopPropagation();
            const card = row.closest('.combo-card');
            if (!card) return;
            const isExpanded = card.classList.contains('combo-card-expanded');
            if (isExpanded) {
                card.classList.remove('combo-card-expanded');
                const arrow = row.querySelector('.combo-expand-arrow');
                if (arrow) arrow.style.transform = 'rotate(0deg)';
            } else {
                card.classList.add('combo-card-expanded');
                const arrow = row.querySelector('.combo-expand-arrow');
                if (arrow) arrow.style.transform = 'rotate(180deg)';
                // 차트도 지연 렌더
                const idx = parseInt(row.dataset.index);
                const combos = state.fixedTop5Combinations || [];
                if (combos[idx]) {
                    setTimeout(() => renderSingleComboChart(idx, combos[idx]), 40);
                }
            }
        });
    });

    // 📱 Individual Card Collapsible Details Toggle
    document.querySelectorAll('.btn-toggle-combo-details').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const idx = parseInt(btn.dataset.index);
            const drawer = document.getElementById(`comboDeepDetails-${idx}`);
            const lbl = btn.querySelector('.lbl-toggle');
            const arrow = btn.querySelector('.toggle-arrow');
            if (!drawer) return;

            const isCurrentlyHidden = (drawer.style.display === 'none' || !drawer.style.display);
            if (isCurrentlyHidden) {
                drawer.style.display = 'block';
                if (lbl) lbl.textContent = '상세 분석 접기';
                if (arrow) arrow.style.transform = 'rotate(180deg)';
                btn.style.background = 'rgba(251, 191, 36, 0.08)';
                btn.style.borderColor = 'rgba(251, 191, 36, 0.4)';

                const combos = state.fixedTop5Combinations || [];
                if (combos[idx]) {
                    setTimeout(() => renderSingleComboChart(idx, combos[idx]), 30);
                }
            } else {
                drawer.style.display = 'none';
                if (lbl) lbl.textContent = '상세 분석 보기';
                if (arrow) arrow.style.transform = 'rotate(0deg)';
                btn.style.background = 'rgba(255, 255, 255, 0.03)';
                btn.style.borderColor = 'rgba(255, 255, 255, 0.18)';
            }
        });
    });

    // ⚡ Master Toggle All Combinations (전체 10게임 컴팩트 요약 ↔ 상세 카드 전환)
    const btnToggleAll = document.getElementById('btnToggleAllComboDetails');
    if (btnToggleAll) {
        btnToggleAll.onclick = function() {
            const allCards = document.querySelectorAll('#combinationsContainer .combo-card');
            const lblAll = document.getElementById('lblToggleAllText');
            const iconAll = btnToggleAll.querySelector('i');
            if (allCards.length === 0) return;

            const isAnyFull = Array.from(allCards).some(c => !c.classList.contains('is-compact') || c.classList.contains('combo-card-expanded'));

            if (isAnyFull) {
                // Switch all to compact view
                allCards.forEach(c => {
                    c.classList.add('is-compact');
                    c.classList.remove('combo-card-expanded');
                    const arrow = c.querySelector('.combo-expand-arrow');
                    if (arrow) arrow.style.transform = 'rotate(0deg)';
                });
                if (lblAll) lblAll.textContent = '전체 10게임 상세 펼치기';
                if (iconAll) iconAll.className = 'fa-solid fa-layer-group';
                btnToggleAll.style.background = 'rgba(56, 189, 248, 0.12)';
                btnToggleAll.style.borderColor = 'rgba(56, 189, 248, 0.4)';
                btnToggleAll.style.color = '#38bdf8';
            } else {
                // Switch all to full cards view
                allCards.forEach((c, idx) => {
                    c.classList.remove('is-compact');
                    c.classList.add('combo-card-expanded');
                    const arrow = c.querySelector('.combo-expand-arrow');
                    if (arrow) arrow.style.transform = 'rotate(180deg)';
                    const combos = state.fixedTop5Combinations || [];
                    if (combos[idx]) {
                        setTimeout(() => renderSingleComboChart(idx, combos[idx]), 30);
                    }
                });
                if (lblAll) lblAll.textContent = '컴팩트 요약 보기';
                if (iconAll) iconAll.className = 'fa-solid fa-compress';
                btnToggleAll.style.background = 'rgba(251, 191, 36, 0.12)';
                btnToggleAll.style.borderColor = 'rgba(251, 191, 36, 0.4)';
                btnToggleAll.style.color = '#fbbf24';
            }
        };
    }

    document.querySelectorAll('.chart-box-header').forEach(header => {
        header.addEventListener('click', () => {
            const idx = header.dataset.index;
            const content = document.getElementById(`comboChartContent-${idx}`);
            const icon = header.querySelector('.btn-chart-toggle i');

            if (content.classList.contains('expanded')) {
                content.classList.remove('expanded');
                icon.style.transform = 'rotate(0deg)';
            } else {
                content.classList.add('expanded');
                icon.style.transform = 'rotate(180deg)';
            }
        });
    });

    document.querySelectorAll('.rationale-header').forEach(header => {
        header.addEventListener('click', () => {
            const idx = header.dataset.index;
            const content = document.getElementById(`rationaleContent-${idx}`);
            const icon = header.querySelector('.rationale-toggle-btn i');

            if (content.classList.contains('expanded')) {
                content.classList.remove('expanded');
                icon.style.transform = 'rotate(0deg)';
            } else {
                content.classList.add('expanded');
                icon.style.transform = 'rotate(180deg)';
            }
        });
    });

    document.querySelectorAll('.btn-save').forEach(btn => {
        btn.addEventListener('click', () => {
            const index = parseInt(btn.dataset.index);
            const combo = state.fixedTop5Combinations[index];

            if (!combo) return;

            const existsIndex = state.savedCombinations.findIndex(s => s.numbers.join(',') === combo.numbers.join(','));
            if (existsIndex >= 0) {
                state.savedCombinations.splice(existsIndex, 1);
                btn.classList.remove('saved-active');
                showToast('보관함에서 제거되었습니다.');
            } else {
                state.savedCombinations.push({
                    ...combo,
                    date: new Date().toLocaleDateString()
                });
                btn.classList.add('saved-active');
                showToast('보관함에 저장되었습니다.');
            }
            if (db) {
                const savedUserKey = (typeof SafeAuth !== 'undefined' ? SafeAuth.get() : null) || 'guest';
                db.collection('lotto_saved_combinations').doc(savedUserKey).set({ combos: state.savedCombinations }).catch(console.error);
            }
            updateSavedCount();
            renderSavedList();
        });
    });
}

export function updateSavedCount() {
    const el_savedCount = document.getElementById('savedCount');
    if (el_savedCount) el_savedCount.textContent = state.savedCombinations.length;
}

export function renderSavedList() {
    const container = document.getElementById('savedListContainer');
    if (!container) return;
    if (state.savedCombinations.length === 0) {
        container.innerHTML = `
            <div class="empty-saved">
                <i class="fa-regular fa-bookmark"></i>
                <p>아직 보관한 추천 조합이 없습니다.</p>
            </div>
        `;
        return;
    }

    const curUpcomingRound = (typeof getUpcomingLottoRound === 'function' ? getUpcomingLottoRound() : (typeof window !== 'undefined' && window.getUpcomingLottoRound ? window.getUpcomingLottoRound() : (state.latestDrawData ? state.latestDrawData.drwNo + 1 : 1243)));

    container.innerHTML = state.savedCombinations.map((item, idx) => {
        const nums = getComboNumbers(item);
        const oddEven = item.stats && item.stats.oddEvenRatio ? item.stats.oddEvenRatio : '-';
        const sumVal = item.stats && item.stats.sum ? item.stats.sum : '-';
        const isPurchased = isComboPurchasedInConfirmedLedger(nums, curUpcomingRound);
        const purchasedBadgeHtml = isPurchased ? `
            <span class="badge-purchased-tag" style="background: rgba(16, 185, 129, 0.2); border: 1.5px solid #10b981; color: #34d399; font-size: 0.72rem; padding: 2px 7px; border-radius: 6px; font-weight: 800; display: inline-flex; align-items: center; gap: 4px; box-shadow: 0 0 10px rgba(16, 185, 129, 0.35); vertical-align: middle;">
                <i class="fa-solid fa-circle-check"></i> 구매
            </span>
        ` : '';
        return `
        <div class="combo-card" style="${isPurchased ? 'border-color: rgba(16, 185, 129, 0.6); box-shadow: 0 0 15px rgba(16, 185, 129, 0.15);' : ''}">
            <div class="combo-header">
                <div class="combo-title-group">
                    <span class="rank-badge top-1-badge">${item.id || 'TOP'}</span>
                    <div>
                        <div class="combo-name">
                            ${item.name || '추천 조합'}
                            ${purchasedBadgeHtml}
                        </div>
                        <div class="combo-desc">저장일자: ${item.date || '-'}</div>
                    </div>
                </div>
                <div class="combo-actions">
                    <button class="btn-icon danger-btn btn-delete-saved" data-idx="${idx}">
                        <i class="fa-solid fa-trash"></i>
                    </button>
                </div>
            </div>
            <div class="combo-body">
                <div class="balls-row">
                    ${nums.map(n => `
                        <div class="lotto-ball ${getBallColorClass(n)}">${n}</div>
                    `).join('')}
                </div>
                <div class="combo-stats">
                    <div class="stat-pill">홀짝 <strong>${oddEven}</strong></div>
                    <div class="stat-pill">번호합 <strong>${sumVal}</strong></div>
                    <div class="stat-pill ev-score">EV지수 <strong>${item.stats && item.stats.evScore !== undefined ? item.stats.evScore : '-'}점</strong></div>
                </div>
            </div>
        </div>`;
    }).join('');

    container.querySelectorAll('.btn-delete-saved').forEach(btn => {
        btn.addEventListener('click', () => {
            const idx = parseInt(btn.dataset.idx);
            state.savedCombinations.splice(idx, 1);
            if (db) {
                const savedUserKey = (typeof SafeAuth !== 'undefined' ? SafeAuth.get() : null) || 'guest';
                db.collection('lotto_saved_combinations').doc(savedUserKey).set({ combos: state.savedCombinations }).catch(console.error);
            }
            updateSavedCount();
            renderSavedList();
            showToast('조합이 삭제되었습니다.');
        });
    });
}

export function handleGenerateAllClick() {
    const effectiveUserId = getEffectiveGeneratorUserId();
    if (typeof isUserSuspended === 'function' && isUserSuspended(effectiveUserId)) {
        alert('🚫 [계정 이용 정지]\n\n회원님의 계정은 현재 이용 정지 상태입니다.\n추천번호 발급 및 서비스 이용이 제한됩니다.\n관리자에게 문의해주세요.');
        return;
    }

    const chkReportLogic = document.getElementById('chkUseV4ReportLogic');
    const localPref = localStorage.getItem('lotto_pref_v4');
    const currentAlgo = state.currentSelectedAlgoId || (localPref === 'ar3' || localPref === 'extra1' || localPref === 'v5' ? 'extra1' : (localPref === 'false' ? 'v3' : 'v4'));
    const isAr3 = (currentAlgo === 'extra1' || currentAlgo === 'ar3' || currentAlgo === 'v5');
    const isV4 = isAr3 ? false : (chkReportLogic ? chkReportLogic.checked : true);
    const curUpcomingRound = (typeof getUpcomingLottoRound === 'function' ? getUpcomingLottoRound() : (typeof window !== 'undefined' && window.getUpcomingLottoRound ? window.getUpcomingLottoRound() : (state.latestDrawData ? state.latestDrawData.drwNo + 1 : 1243)));
    
    // 🔒 영구 불변 스냅샷 보호: 이미 해당 회차의 확정 스냅샷이 배정되어 있는 경우 불변 스냅샷 유지
    const existingSnap = (typeof getUserWeeklyRecommendationSnapshotSync === 'function' && effectiveUserId && effectiveUserId !== 'all' && !isSystemOrDummyUser(effectiveUserId))
        ? getUserWeeklyRecommendationSnapshotSync(effectiveUserId, curUpcomingRound)
        : null;

    if (existingSnap && Array.isArray(existingSnap.v4Combos) && existingSnap.v4Combos.length > 0 && Array.isArray(existingSnap.v3Combos) && existingSnap.v3Combos.length > 0 && !isRound1251UpgradePending(existingSnap, curUpcomingRound, effectiveUserId)) {
        state.fixedTop5Combinations_v3 = existingSnap.v3Combos;
        state.fixedTop5Combinations_v3_userId = effectiveUserId;
        state.fixedTop5Combinations_v3_round = curUpcomingRound;
        state.fixedTop5Combinations_v4 = existingSnap.v4Combos;
        state.fixedTop5Combinations_v4_userId = effectiveUserId;
        state.fixedTop5Combinations_v4_round = curUpcomingRound;
        const snapPack1 = existingSnap.ar3Combos || (existingSnap.extraPacks && (existingSnap.extraPacks[1] || existingSnap.extraPacks['1']));
        state.fixedTop5Combinations_ar3 = (snapPack1 && Array.isArray(snapPack1.combos)) ? snapPack1.combos : (Array.isArray(snapPack1) ? snapPack1 : computeAbsoluteTop10Combinations(false, curUpcomingRound, 'ar3', true, effectiveUserId));
        state.fixedTop5Combinations_ar3_userId = effectiveUserId;
        state.fixedTop5Combinations_ar3_round = curUpcomingRound;

        state.fixedTop5Combinations = isAr3 
            ? state.fixedTop5Combinations_ar3 
            : (isV4 ? state.fixedTop5Combinations_v4 : state.fixedTop5Combinations_v3);
        
        renderTop5Combinations(true);

        const compactModal = document.getElementById('compactViewModal');
        if (compactModal && (compactModal.classList.contains('active') || compactModal.style.display === 'flex')) {
            if (typeof renderQuickViewContent === 'function') {
                renderQuickViewContent();
            } else if (typeof window !== 'undefined' && typeof window.renderQuickViewContent === 'function') {
                window.renderQuickViewContent();
            }
        }

        showToast(`🔒 제${curUpcomingRound}회 불변 추천번호 스냅샷이 확정 보존되어 있습니다.`);
        return;
    }

    // Force recalculate v3, v4, and ar3 distinctly and explicitly for the current effective user & round
    state.fixedTop5Combinations_v3 = computeAbsoluteTop10Combinations(true, curUpcomingRound, 'v3', true, effectiveUserId);
    state.fixedTop5Combinations_v3_userId = effectiveUserId;
    state.fixedTop5Combinations_v3_round = curUpcomingRound;
    state.fixedTop5Combinations_v4 = computeAbsoluteTop10Combinations(true, curUpcomingRound, 'v4', true, effectiveUserId);
    state.fixedTop5Combinations_v4_userId = effectiveUserId;
    state.fixedTop5Combinations_v4_round = curUpcomingRound;
    state.fixedTop5Combinations_ar3 = computeAbsoluteTop10Combinations(true, curUpcomingRound, 'ar3', true, effectiveUserId);
    state.fixedTop5Combinations_ar3_userId = effectiveUserId;
    state.fixedTop5Combinations_ar3_round = curUpcomingRound;

    state.fixedTop5Combinations = isAr3 
        ? state.fixedTop5Combinations_ar3 
        : (isV4 ? state.fixedTop5Combinations_v4 : state.fixedTop5Combinations_v3);
    
    // 🔒 즉시 영구 불변 스냅샷으로 저장하여 이후 변경 방지
    if (typeof saveUserWeeklyRecommendationSnapshot === 'function' && effectiveUserId && effectiveUserId !== 'all' && !isSystemOrDummyUser(effectiveUserId)) {
        saveUserWeeklyRecommendationSnapshot(effectiveUserId, curUpcomingRound).catch(e => console.warn('[Auto Snapshot Error]', e));
    }

    renderTop5Combinations(true);

    const compactModal = document.getElementById('compactViewModal');
    if (compactModal && (compactModal.classList.contains('active') || compactModal.style.display === 'flex')) {
        if (typeof renderQuickViewContent === 'function') {
            renderQuickViewContent();
        } else if (typeof window !== 'undefined' && typeof window.renderQuickViewContent === 'function') {
            window.renderQuickViewContent();
        }
    }

    showToast('이번 주 추천 번호 10게임이 새롭게 생성되어 불변 저장되었습니다.');
}

export async function handleConfirmPurchaseHeroClick() {
    const chkReportLogic = document.getElementById('chkUseV4ReportLogic');
    const localPref = localStorage.getItem('lotto_pref_v4');
    const currentAlgo = state.currentSelectedAlgoId || (localPref === 'ar3' || localPref === 'extra1' || localPref === 'v5' ? 'extra1' : (localPref === 'false' ? 'v3' : 'v4'));
    const isAr3 = (currentAlgo === 'extra1' || currentAlgo === 'ar3' || currentAlgo === 'v5');
    const useV4 = isAr3 ? false : (chkReportLogic ? chkReportLogic.checked : false);
    const versionStr = isAr3 
        ? '기본 3: 올라운더 팩 3 (빈틈제로 10게임)'
        : (useV4 ? '기본 1: 올라운더 팩 (10게임)' : '기본 2: 올라운더 팩 2 (10게임)');
    
    const comboCount = (typeof getSelectedComboCountOption === 'function') ? getSelectedComboCountOption() : 10;
    const nextRound = (typeof getUpcomingLottoRound === 'function' ? getUpcomingLottoRound() : (typeof window !== 'undefined' && window.getUpcomingLottoRound ? window.getUpcomingLottoRound() : (state.latestDrawData ? state.latestDrawData.drwNo + 1 : 1243)));
    const effectiveUserId = getEffectiveGeneratorUserId();

    const isV4Valid = (state.fixedTop5Combinations_v4 && state.fixedTop5Combinations_v4.length === 10 &&
        state.fixedTop5Combinations_v4_userId === effectiveUserId && state.fixedTop5Combinations_v4_round === nextRound);
    const isV3Valid = (state.fixedTop5Combinations_v3 && state.fixedTop5Combinations_v3.length === 10 &&
        state.fixedTop5Combinations_v3_userId === effectiveUserId && state.fixedTop5Combinations_v3_round === nextRound);
    const isAr3Valid = (state.fixedTop5Combinations_ar3 && state.fixedTop5Combinations_ar3.length === 10 &&
        state.fixedTop5Combinations_ar3_userId === effectiveUserId && state.fixedTop5Combinations_ar3_round === nextRound);

    let rawCombos;
    if (isAr3) {
        rawCombos = isAr3Valid ? state.fixedTop5Combinations_ar3 : computeAbsoluteTop10Combinations(false, nextRound, 'ar3', true, effectiveUserId);
    } else if (useV4) {
        rawCombos = isV4Valid ? state.fixedTop5Combinations_v4 : computeAbsoluteTop10Combinations(false, nextRound, 'v4', true, effectiveUserId);
    } else {
        rawCombos = isV3Valid ? state.fixedTop5Combinations_v3 : computeAbsoluteTop10Combinations(false, nextRound, 'v3', true, effectiveUserId);
    }
    rawCombos = rawCombos || [];
    const currentCombos = rawCombos.length > 0 ? rawCombos.slice(0, comboCount) : [];
    if (!currentCombos || currentCombos.length === 0) {
        alert('구매 확정할 추천 번호 조합이 없습니다. 먼저 번호를 생성해주세요.');
        return;
    }

    const gameCount = currentCombos.length;
    const receiptCount = Math.ceil(gameCount / 5);

    if (confirm(`제 ${nextRound}회차 추천 번호 ${gameCount}게임을\n5게임 영수증 ${receiptCount}장 단위로 잠금하여 서버에 안전하게 자동 저장하시겠습니까?`)) {
        await saveToLedger(nextRound, currentCombos, versionStr);
        
        if (typeof window.switchLottoTab === 'function') {
            window.switchLottoTab('tab-confirmed-list');
        } else if (typeof window.switchTab === 'function') {
            window.switchTab('tab-confirmed-list');
        }
    }
}

export function setupGeneratorTabEvents() {
    const chkReportLogic = document.getElementById('chkUseV4ReportLogic');
    if (chkReportLogic) {
        const savedPref = localStorage.getItem('lotto_pref_v4');
        if (savedPref !== null) {
            chkReportLogic.checked = (savedPref === 'true');
        }

        chkReportLogic.onchange = function() {
            const isV4 = chkReportLogic.checked;
            localStorage.setItem('lotto_pref_v4', isV4 ? 'true' : 'false');
            
            const curUpcomingRound = (typeof getUpcomingLottoRound === 'function' ? getUpcomingLottoRound() : (typeof window !== 'undefined' && window.getUpcomingLottoRound ? window.getUpcomingLottoRound() : (state.latestDrawData ? state.latestDrawData.drwNo + 1 : 1243)));
            const effectiveUserId = getEffectiveGeneratorUserId();

            const isV4Valid = (state.fixedTop5Combinations_v4 && state.fixedTop5Combinations_v4.length === 10 &&
                state.fixedTop5Combinations_v4_userId === effectiveUserId && state.fixedTop5Combinations_v4_round === curUpcomingRound);
            const isV3Valid = (state.fixedTop5Combinations_v3 && state.fixedTop5Combinations_v3.length === 10 &&
                state.fixedTop5Combinations_v3_userId === effectiveUserId && state.fixedTop5Combinations_v3_round === curUpcomingRound);

            if (isV4) {
                state.fixedTop5Combinations_v4 = isV4Valid
                    ? state.fixedTop5Combinations_v4
                    : computeAbsoluteTop10Combinations(false, curUpcomingRound, 'v4', true, effectiveUserId);
                state.fixedTop5Combinations = state.fixedTop5Combinations_v4;
            } else {
                state.fixedTop5Combinations_v3 = isV3Valid
                    ? state.fixedTop5Combinations_v3
                    : computeAbsoluteTop10Combinations(false, curUpcomingRound, 'v3', true, effectiveUserId);
                state.fixedTop5Combinations = state.fixedTop5Combinations_v3;
            }

            renderTop5Combinations(false);
            updateSavedCount();
            renderSavedList();

            const compactModal = document.getElementById('compactViewModal');
            if (compactModal && (compactModal.classList.contains('active') || compactModal.style.display === 'flex')) {
                if (typeof openCompactView === 'function') {
                    openCompactView(isV4 ? 'v4' : 'v3');
                } else if (typeof window !== 'undefined' && typeof window.openCompactView === 'function') {
                    window.openCompactView(isV4 ? 'v4' : 'v3');
                }
            }

            showToast(isV4 ? '🎯 [올라운더 팩 1] 10게임이 적용되었습니다.' : '⚡ [올라운더 팩 2] 10게임이 적용되었습니다.');
        };
    }

    const btnGenerateAll = document.getElementById('btnGenerateAll');
    if (btnGenerateAll) {
        btnGenerateAll.addEventListener('click', handleGenerateAllClick);
    }

    const btnConfirmPurchaseHero = document.getElementById('btnConfirmPurchaseHero');
    if (btnConfirmPurchaseHero) {
        btnConfirmPurchaseHero.addEventListener('click', handleConfirmPurchaseHeroClick);
    }

    const btnClearSaved = document.getElementById('btnClearSaved');
    if (btnClearSaved) {
        btnClearSaved.addEventListener('click', () => {
            if (confirm('보관함을 모두 초기화하시겠습니까?')) {
                state.savedCombinations = [];
                if (db) {
                    const savedUserKey = (typeof SafeAuth !== 'undefined' ? SafeAuth.get() : null) || 'guest';
                    db.collection('lotto_saved_combinations').doc(savedUserKey).set({ combos: [] }).catch(console.error);
                }
                updateSavedCount();
                renderSavedList();
                showToast('보관함이 초기화되었습니다.');
            }
        });
    }
}



/**
 * Helper: Get active extra pack IDs for a specific user and round
 */
export function getUserActiveExtraPackIds(userId, round) {
    let effectiveUserId = null;
    let curRound = null;

    if (typeof userId === 'number' || (typeof userId === 'string' && !isNaN(parseInt(userId, 10)) && !isNaN(Number(userId)))) {
        curRound = parseInt(userId, 10);
        effectiveUserId = round;
    } else if (typeof round === 'number' || (typeof round === 'string' && !isNaN(parseInt(round, 10)) && !isNaN(Number(round)))) {
        effectiveUserId = userId;
        curRound = parseInt(round, 10);
    } else {
        effectiveUserId = userId;
        curRound = round;
    }

    if (!effectiveUserId || typeof effectiveUserId !== 'string') {
        effectiveUserId = (typeof SafeAuth !== 'undefined' ? SafeAuth.get() : null) || 'guest';
        if (typeof effectiveUserId === 'string' && effectiveUserId.startsWith('{')) {
            try {
                const parsed = JSON.parse(effectiveUserId);
                effectiveUserId = parsed.userid || parsed.userId || effectiveUserId;
            } catch(e) {}
        }
    }
    effectiveUserId = String(effectiveUserId || 'guest').toLowerCase().trim();

    if (!curRound || isNaN(curRound)) {
        curRound = (state.latestDrawData ? state.latestDrawData.drwNo + 1 : (state.latestRoundNum ? state.latestRoundNum + 1 : ((typeof window !== 'undefined' && window.getUpcomingLottoRound) ? window.getUpcomingLottoRound() : 1240)));
    }
    curRound = Number(curRound);

    const storageKey = `lotto_extra_pack_ids_${effectiveUserId}_${curRound}`;
    
    // 1. Check in-memory state
    if (state.userExtraPacksMap && state.userExtraPacksMap[`${effectiveUserId}_${curRound}`]) {
        return state.userExtraPacksMap[`${effectiveUserId}_${curRound}`];
    }

    // 2. Check localStorage
    try {
        const saved = localStorage.getItem(storageKey);
        if (saved) {
            const arr = JSON.parse(saved);
            if (Array.isArray(arr)) {
                if (!state.userExtraPacksMap) state.userExtraPacksMap = {};
                state.userExtraPacksMap[`${effectiveUserId}_${curRound}`] = arr;
                return arr;
            }
        }
    } catch(e) {}

    return [];
}

/**
 * ☁️ Cloud Sync: Fetch user's active extra packs from Firestore across all devices
 */
export async function syncUserActiveExtraPacksFromCloud(userId, round) {
    let effectiveUserId = null;
    let curRound = null;

    if (typeof userId === 'number' || (typeof userId === 'string' && !isNaN(parseInt(userId, 10)) && !isNaN(Number(userId)))) {
        curRound = parseInt(userId, 10);
        effectiveUserId = round;
    } else if (typeof round === 'number' || (typeof round === 'string' && !isNaN(parseInt(round, 10)) && !isNaN(Number(round)))) {
        effectiveUserId = userId;
        curRound = parseInt(round, 10);
    } else {
        effectiveUserId = userId;
        curRound = round;
    }

    if (!effectiveUserId || typeof effectiveUserId !== 'string') {
        effectiveUserId = (typeof SafeAuth !== 'undefined' ? SafeAuth.get() : null) || 'guest';
        if (typeof effectiveUserId === 'string' && effectiveUserId.startsWith('{')) {
            try {
                const parsed = JSON.parse(effectiveUserId);
                effectiveUserId = parsed.userid || parsed.userId || effectiveUserId;
            } catch(e) {}
        }
    }
    effectiveUserId = String(effectiveUserId || 'guest').toLowerCase().trim();

    if (!curRound || isNaN(curRound)) {
        curRound = (state.latestDrawData ? state.latestDrawData.drwNo + 1 : (state.latestRoundNum ? state.latestRoundNum + 1 : ((typeof window !== 'undefined' && window.getUpcomingLottoRound) ? window.getUpcomingLottoRound() : 1240)));
    }
    curRound = Number(curRound);

    const storageKey = `lotto_extra_pack_ids_${effectiveUserId}_${curRound}`;
    const firestore = window.db || (db && typeof db.getFirestore === 'function' ? db.getFirestore() : null);

    if (!firestore || effectiveUserId === 'guest') return [];

    try {
        let cloudPacks = null;

        // 1. Primary: fetch from writable lotto_users collection
        const uDoc = await firestore.collection('lotto_users').doc(effectiveUserId).get();
        if (uDoc && uDoc.exists) {
            const ud = uDoc.data();
            if (ud && ud.activeExtraPacks && Array.isArray(ud.activeExtraPacks[curRound])) {
                cloudPacks = ud.activeExtraPacks[curRound];
            } else if (ud && ud[`extra_packs_${curRound}`] && Array.isArray(ud[`extra_packs_${curRound}`])) {
                cloudPacks = ud[`extra_packs_${curRound}`];
            }
        }

        // 2. Secondary fallback
        if (!cloudPacks) {
            try {
                const cloudDoc = await firestore.collection('lotto_user_extra_packs').doc(`${effectiveUserId}_${curRound}`).get();
                if (cloudDoc && cloudDoc.exists) {
                    const d = cloudDoc.data();
                    if (d && Array.isArray(d.packIds)) cloudPacks = d.packIds;
                }
            } catch(e) {}
        }

        if (cloudPacks && Array.isArray(cloudPacks)) {
            if (!state.userExtraPacksMap) state.userExtraPacksMap = {};
            const prevPacks = state.userExtraPacksMap[`${effectiveUserId}_${curRound}`] || [];
            state.userExtraPacksMap[`${effectiveUserId}_${curRound}`] = cloudPacks;
            try { localStorage.setItem(storageKey, JSON.stringify(cloudPacks)); } catch(e) {}

            // Re-render UI if new packs detected from cloud
            if (JSON.stringify(prevPacks) !== JSON.stringify(cloudPacks)) {
                console.log(`[Cloud Extra Packs Sync] Synced ${cloudPacks.length} packs for ${effectiveUserId} R${curRound}`);
                renderExtraAddonPacksSection();
            }
            return cloudPacks;
        }
    } catch(err) {
        console.warn('[syncUserActiveExtraPacksFromCloud Warning]', err.message);
    }
    return [];
}

/**
 * Helper: Save active extra pack IDs for a specific user and round to both Local and Cloud
 */
export async function saveUserActiveExtraPackIds(userId, round, packIds) {
    let effectiveUserId = null;
    let curRound = null;

    if (typeof userId === 'number' || (typeof userId === 'string' && !isNaN(parseInt(userId, 10)) && !isNaN(Number(userId)))) {
        curRound = parseInt(userId, 10);
        effectiveUserId = round;
    } else if (typeof round === 'number' || (typeof round === 'string' && !isNaN(parseInt(round, 10)) && !isNaN(Number(round)))) {
        effectiveUserId = userId;
        curRound = parseInt(round, 10);
    } else {
        effectiveUserId = userId;
        curRound = round;
    }

    if (!effectiveUserId || typeof effectiveUserId !== 'string') {
        effectiveUserId = (typeof SafeAuth !== 'undefined' ? SafeAuth.get() : null) || 'guest';
        if (typeof effectiveUserId === 'string' && effectiveUserId.startsWith('{')) {
            try {
                const parsed = JSON.parse(effectiveUserId);
                effectiveUserId = parsed.userid || parsed.userId || effectiveUserId;
            } catch(e) {}
        }
    }
    effectiveUserId = String(effectiveUserId || 'guest').toLowerCase().trim();

    if (!curRound || isNaN(curRound)) {
        curRound = (state.latestDrawData ? state.latestDrawData.drwNo + 1 : (state.latestRoundNum ? state.latestRoundNum + 1 : ((typeof window !== 'undefined' && window.getUpcomingLottoRound) ? window.getUpcomingLottoRound() : 1240)));
    }
    curRound = Number(curRound);

    const storageKey = `lotto_extra_pack_ids_${effectiveUserId}_${curRound}`;
    
    if (!state.userExtraPacksMap) state.userExtraPacksMap = {};
    state.userExtraPacksMap[`${effectiveUserId}_${curRound}`] = packIds;

    try {
        localStorage.setItem(storageKey, JSON.stringify(packIds));
    } catch(e) {}

    // Cloud Persistence for seamless multi-device sync
    const firestore = window.db || (db && typeof db.getFirestore === 'function' ? db.getFirestore() : null);
    if (firestore && effectiveUserId !== 'guest') {
        try {
            // 1. Primary: Save inside lotto_users profile document (100% permitted in Firestore Rules)
            const updatePayload = {
                activeExtraPacks: {
                    [curRound]: packIds
                },
                lastExtraPacksSync: new Date().toISOString()
            };
            updatePayload[`extra_packs_${curRound}`] = packIds;
            
            await firestore.collection('lotto_users').doc(effectiveUserId).set(updatePayload, { merge: true });
        } catch(err) {
            console.warn('[Cloud lotto_users profile backup]', err.message);
        }

        try {
            // 2. Secondary fallback collection
            firestore.collection('lotto_user_extra_packs').doc(`${effectiveUserId}_${curRound}`).set({
                userId: effectiveUserId,
                round: curRound,
                packIds: packIds,
                updatedAt: new Date().toISOString()
            }, { merge: true }).catch(() => {});
        } catch(e) {}
    }
    return packIds;
}

/**
 * Helper: Get full extra packs objects for a specific user and round
 */
export function getEffectiveUserExtraPacks(userId, round) {
    let effectiveUserId = null;
    let curRound = null;

    if (typeof userId === 'number' || (typeof userId === 'string' && !isNaN(parseInt(userId, 10)) && !isNaN(Number(userId)))) {
        curRound = parseInt(userId, 10);
        effectiveUserId = round;
    } else if (typeof round === 'number' || (typeof round === 'string' && !isNaN(parseInt(round, 10)) && !isNaN(Number(round)))) {
        effectiveUserId = userId;
        curRound = parseInt(round, 10);
    } else {
        effectiveUserId = userId;
        curRound = round;
    }

    if (!effectiveUserId || typeof effectiveUserId !== 'string') {
        effectiveUserId = (typeof SafeAuth !== 'undefined' ? SafeAuth.get() : null) || 'guest';
        if (typeof effectiveUserId === 'string' && effectiveUserId.startsWith('{')) {
            try {
                const parsed = JSON.parse(effectiveUserId);
                effectiveUserId = parsed.userid || parsed.userId || effectiveUserId;
            } catch(e) {}
        }
    }
    effectiveUserId = String(effectiveUserId || 'guest').toLowerCase().trim();

    if (!curRound || isNaN(curRound)) {
        curRound = (state.latestDrawData ? state.latestDrawData.drwNo + 1 : (state.latestRoundNum ? state.latestRoundNum + 1 : ((typeof window !== 'undefined' && window.getUpcomingLottoRound) ? window.getUpcomingLottoRound() : 1240)));
    }
    curRound = Number(curRound);

    const packIds = getUserActiveExtraPackIds(effectiveUserId, curRound).filter(id => Number(id) === 1);
    const p1 = generateExtraAddonPack(1, curRound, effectiveUserId);
    return (packIds.length > 0 && p1) ? [p1] : (p1 ? [p1] : []);
}

/**
 * 🚀 Renders the Extra Add-on Packs Section (Hidden in All-Rounder 1·2·3 Unified Mode)
 */
export function renderExtraAddonPacksSection() {
    const secEl = document.getElementById('extraPacksSection');
    if (secEl) secEl.style.display = 'none';
    const listEl = document.getElementById('extraPacksList');
    const lblCount = document.getElementById('lblExtraPackCount');
    const headerActions = document.getElementById('extraPacksHeaderActions');
    if (headerActions) headerActions.style.display = 'none';
    if (lblCount) lblCount.textContent = '올라운더 1·2·3 (30G)';
    if (listEl) listEl.innerHTML = '';
}

export function toggleExtraPackCollapse(packId) {
    const bodyEl = document.getElementById(`extraPackBody-${packId}`);
    const iconEl = document.getElementById(`iconPackCollapse_${packId}`);
    if (!bodyEl) return;
    const isHidden = bodyEl.style.display === 'none';
    if (isHidden) {
        bodyEl.style.display = 'flex';
        if (iconEl) iconEl.className = 'fa-solid fa-chevron-up';
    } else {
        bodyEl.style.display = 'none';
        if (iconEl) iconEl.className = 'fa-solid fa-chevron-down';
    }
}
if (typeof window !== 'undefined') {
    window.toggleExtraPackCollapse = toggleExtraPackCollapse;
}

/**
 * Handle Toggle or Generate a Specific Extra Pack (1 to 5) (User-Isolated)
 */
export async function handleToggleSpecificExtraPack(packId) {
    const pIdx = parseInt(packId, 10);
    if (pIdx !== 1) return;

    const effectiveUserId = getEffectiveGeneratorUserId();
    const curUpcomingRound = (typeof window !== 'undefined' && typeof window.getUpcomingLottoRound === 'function')
        ? window.getUpcomingLottoRound()
        : (state.latestDrawData ? state.latestDrawData.drwNo + 1 : (state.latestRoundNum ? state.latestRoundNum + 1 : 1244));

    saveUserActiveExtraPackIds(effectiveUserId, curUpcomingRound, [1]);
    if (typeof selectGeneratorAlgo === 'function') selectGeneratorAlgo('extra1');
}

/**
 * Handle Remove Single Extra Pack (User-Isolated)
 */
export function handleRemoveSingleExtraPack(packId) {
    const pIdx = parseInt(packId);
    const effectiveUserId = getEffectiveGeneratorUserId();
    const curUpcomingRound = (typeof window !== 'undefined' && typeof window.getUpcomingLottoRound === 'function')
        ? window.getUpcomingLottoRound()
        : (state.latestDrawData ? state.latestDrawData.drwNo + 1 : (state.latestRoundNum ? state.latestRoundNum + 1 : 1244));

    let activePackIds = getUserActiveExtraPackIds(effectiveUserId, curUpcomingRound);
    if (!activePackIds.includes(pIdx)) return;

    if (confirm(`[추가 ${pIdx}팩] 10게임을 삭제하시겠습니까?`)) {
        activePackIds = activePackIds.filter(id => id !== pIdx);
        saveUserActiveExtraPackIds(effectiveUserId, curUpcomingRound, activePackIds);
        renderExtraAddonPacksSection();
        showToast(`[추가 ${pIdx}팩]이 삭제되었습니다.`);
    }
}

/**
 * Handle Generate All 5 Extra Packs at once (50 Games Total) (User-Isolated)
 */
export function handleGenerateAllExtraPacks() {
    const effectiveUserId = getEffectiveGeneratorUserId();
    if (typeof isUserSuspended === 'function' && isUserSuspended(effectiveUserId)) {
        alert('🚫 [계정 이용 정지]\n\n회원님의 계정은 현재 이용 정지 상태입니다.\n번호 발급이 제한됩니다.\n관리자에게 문의해주세요.');
        return;
    }
    const curUpcomingRound = (typeof window !== 'undefined' && typeof window.getUpcomingLottoRound === 'function')
        ? window.getUpcomingLottoRound()
        : (state.latestDrawData ? state.latestDrawData.drwNo + 1 : (state.latestRoundNum ? state.latestRoundNum + 1 : 1244));

    saveUserActiveExtraPackIds(effectiveUserId, curUpcomingRound, [1]);
    renderTop5Combinations(true);
    updateTop7AlgoUI();
    showToast(`🎉 [${effectiveUserId}] 님의 올라운더 1·2·3 (총 30게임)이 활성화되었습니다!`);
}

/**
 * Handle Add Extra Booster Pack (Sequential Fallback)
 */
export async function handleAddExtraPack() {
    const effectiveUserId = getEffectiveGeneratorUserId();
    const curUpcomingRound = (typeof window !== 'undefined' && typeof window.getUpcomingLottoRound === 'function')
        ? window.getUpcomingLottoRound()
        : (state.latestDrawData ? state.latestDrawData.drwNo + 1 : (state.latestRoundNum ? state.latestRoundNum + 1 : 1244));

    saveUserActiveExtraPackIds(effectiveUserId, curUpcomingRound, [1]);
    if (typeof selectGeneratorAlgo === 'function') selectGeneratorAlgo('extra1');
}

/**
 * Handle Clear All Extra Booster Packs (User-Isolated)
 */
export function handleClearExtraPacks() {
    const effectiveUserId = getEffectiveGeneratorUserId();
    const curUpcomingRound = (typeof window !== 'undefined' && typeof window.getUpcomingLottoRound === 'function')
        ? window.getUpcomingLottoRound()
        : (state.latestDrawData ? state.latestDrawData.drwNo + 1 : (state.latestRoundNum ? state.latestRoundNum + 1 : 1244));

    const activePackIds = getUserActiveExtraPackIds(effectiveUserId, curUpcomingRound);
    if (activePackIds.length === 0) {
        showToast('삭제할 추가 팩이 없습니다.');
        return;
    }

    if (confirm(`[${effectiveUserId}] 회원의 모든 추가 팩을 초기화하시겠습니까?\n(기본 추천 20게임(올라운더 1·2)은 전혀 영향을 받지 않습니다)`)) {
        saveUserActiveExtraPackIds(effectiveUserId, curUpcomingRound, []);
        renderExtraAddonPacksSection();
        showToast('모든 추가 팩이 초기화되었습니다.');
    }
}

/**
 * Admin: Reset Viewing User in Generator Tab to Self
 */
export function resetGeneratorAdminViewingUser(authId = null) {
    generatorAdminViewingUser = authId;
    if (typeof window !== 'undefined') {
        window.generatorAdminViewingUser = authId;
        window.selectedAdminViewingUser = authId;
    }
    try { updateTop7AlgoUI(); } catch(e) {}
}

/**
 * Admin: Change Viewing User in Generator Tab (User-Isolated)
 */
export function changeGeneratorAdminViewingUser(userId) {
    generatorAdminViewingUser = userId;
    if (typeof window !== 'undefined') {
        window.selectedAdminViewingUser = userId;
        window.generatorAdminViewingUser = userId;
    }
    const curUpcomingRound = (typeof getUpcomingLottoRound === 'function' ? getUpcomingLottoRound() : (typeof window !== 'undefined' && typeof window.getUpcomingLottoRound === 'function' ? window.getUpcomingLottoRound() : (state.latestDrawData ? state.latestDrawData.drwNo + 1 : 1243)));
    const targetCombosUser = getEffectiveGeneratorUserId(userId);
    
    // Recalculate deterministic recommendations for selected user
    state.fixedTop5Combinations_v4 = computeAbsoluteTop10Combinations(false, curUpcomingRound, 'v4', true, targetCombosUser);
    state.fixedTop5Combinations_v3 = computeAbsoluteTop10Combinations(false, curUpcomingRound, 'v3', true, targetCombosUser);
    
    renderTop5Combinations();
    renderExtraAddonPacksSection();
    render7AlgorithmsRealReviewSection();
    try { updateTop7AlgoUI(); } catch(e) {}
    // Prediction Report Modal update (if open or available)
    const reportModal = document.getElementById('predictionReportModal');
    if (reportModal && (reportModal.classList.contains('active') || reportModal.style.display === 'flex')) {
        if (typeof generatePredictionReport === 'function') {
            generatePredictionReport();
        } else if (typeof window !== 'undefined' && typeof window.generatePredictionReport === 'function') {
            window.generatePredictionReport();
        }
    }
    // If Quick View (간편보기) modal is currently open, dynamically refresh its content
    if (typeof renderQuickViewContent === 'function') {
        const compactModal = document.getElementById('compactViewModal');
        if (compactModal && (compactModal.classList.contains('active') || compactModal.style.display === 'flex')) {
            renderQuickViewContent();
        }
    } else if (typeof window !== 'undefined' && typeof window.renderQuickViewContent === 'function') {
        const compactModal = document.getElementById('compactViewModal');
        if (compactModal && (compactModal.classList.contains('active') || compactModal.style.display === 'flex')) {
            window.renderQuickViewContent();
        }
    }
    const labelEl = document.getElementById('generatorUserDisplayLabel');
    if (labelEl) {
        if (userId === 'all') {
            labelEl.innerText = '🌐 전체 회원 종합';
        } else {
            let uName = userId;
            if (Array.isArray(state.allRegisteredUsersList)) {
                const f = state.allRegisteredUsersList.find(u => (u.id || '').toLowerCase() === userId.toLowerCase());
                if (f) uName = `${f.name || f.realName || f.id} (${f.id})`;
            }
            labelEl.innerText = `👤 ${uName}`;
        }
    }
    showToast(`👑 [${userId === 'all' ? '전체 회원 종합' : userId}] 모드로 즉시 전환되었습니다.`);
}

export function openSlimMemberPickerForGenerator() {
    const rawAuth = (typeof SafeAuth !== 'undefined' ? SafeAuth.get() : (typeof window !== 'undefined' && window.SafeAuth ? window.SafeAuth.get() : null)) || 'guest';
    const cleanAuth = String(rawAuth || '').toLowerCase().trim();
    const isAdmin = (cleanAuth === 'master' || cleanAuth === 'admin' || (typeof isAdminUser === 'function' && isAdminUser(cleanAuth)));
    if (!isAdmin) return;

    if (typeof window.openSlimMemberPickerModal === 'function') {
        const curUser = (typeof selectedAdminViewingUser !== 'undefined' && selectedAdminViewingUser) || (typeof generatorAdminViewingUser !== 'undefined' && generatorAdminViewingUser) || rawAuth || 'all';
        window.openSlimMemberPickerModal({
            title: '추천번호 조회 대상 회원 선택',
            subtitle: 'AI 맞춤 추천번호(10조합)를 확인할 회원을 검색 및 선택하세요.',
            selectedUserId: curUser,
            includeAll: true,
            onSelect: (user) => {
                const uId = (typeof user === 'string') ? user : (user.id || user.userId || 'all');
                if (window.changeGeneratorAdminViewingUser) {
                    window.changeGeneratorAdminViewingUser(uId);
                }
            }
        });
    }
}

if (typeof window !== 'undefined') {
    window.openSlimMemberPickerForGenerator = openSlimMemberPickerForGenerator;
    window.render7AlgorithmsRealReviewSection = render7AlgorithmsRealReviewSection;
    window.compute7AlgorithmsRealStats = compute7AlgorithmsRealStats;
    window.toggleAlgoReviewMainCollapse = toggleAlgoReviewMainCollapse;
    window.toggleAlgoRealReviewAccordion = toggleAlgoRealReviewAccordion;
    window.toggleAllAlgoRealReviews = toggleAllAlgoRealReviews;
    window.renderExtraAddonPacksSection = renderExtraAddonPacksSection;
    window.handleToggleSpecificExtraPack = handleToggleSpecificExtraPack;
    window.handleRemoveSingleExtraPack = handleRemoveSingleExtraPack;
    window.handleGenerateAllExtraPacks = handleGenerateAllExtraPacks;
    window.handleAddExtraPack = handleAddExtraPack;
    window.handleClearExtraPacks = handleClearExtraPacks;
    window.changeGeneratorAdminViewingUser = changeGeneratorAdminViewingUser;
    window.resetGeneratorAdminViewingUser = resetGeneratorAdminViewingUser;
    window.getUserActiveExtraPackIds = getUserActiveExtraPackIds;
    window.getEffectiveUserExtraPacks = getEffectiveUserExtraPacks;
    window.applyTop3AlgoStarBadges = applyTop3AlgoStarBadges;
    window.updateTop7AlgoUI = updateTop7AlgoUI;
    window.selectGeneratorAlgo = selectGeneratorAlgo;
    window.handleGenerateAll70Games = handleGenerateAll70Games;
    window.handleGenerateAllClick = handleGenerateAllClick;
    window.handleConfirmPurchaseHeroClick = handleConfirmPurchaseHeroClick;
    window.copyGolden30Games = copyGolden30Games;
    window.renderWeeklyCoreNumbersCard = renderWeeklyCoreNumbersCard;
    window.toggleWeeklyCoreNumber = toggleWeeklyCoreNumber;
    window.clearWeeklyCoreSelection = clearWeeklyCoreSelection;
    window.toggleWeeklyCoreAccordion = toggleWeeklyCoreAccordion;
    window.switchWeeklyCoreCardMode = switchWeeklyCoreCardMode;
    window.applyWeeklyCoreHighlightFilter = applyWeeklyCoreHighlightFilter;
    window.renderTop5Combinations = renderTop5Combinations;
    window.renderGeneratorTab = renderTop5Combinations;
}

/**
 * 🎯 이번 주 올라운더 1·2·3 코어 핵심 숫자 카드 렌더링 (신규 회차 코어 16 ↔ 직전 추첨 회차 코어 적중 성적표 전환 지원)
 */
export function renderWeeklyCoreNumbersCard(effectiveUserId = null, curUpcomingRound = null, currentAlgoKey = 'v4') {
    const secEl = document.getElementById('weeklyCoreNumbersSection');
    if (!secEl) return;

    const uid = (effectiveUserId && effectiveUserId !== 'all') ? effectiveUserId : getEffectiveGeneratorUserId();
    const round = curUpcomingRound || (typeof getUpcomingLottoRound === 'function'
        ? getUpcomingLottoRound()
        : (state.latestDrawData ? state.latestDrawData.drwNo + 1 : 1251));

    const ctxKey = `${uid}_${round}`;
    if (_lastWeeklyCoreCtxKey !== ctxKey) {
        selectedWeeklyCoreNums.clear();
        _lastWeeklyCoreCtxKey = ctxKey;
    }
    _lastWeeklyCoreParams = { userId: uid, round, algoKey: currentAlgoKey };

    if (typeof getWeeklyCoreNumbersSummary !== 'function') {
        secEl.innerHTML = '';
        return;
    }

    const summary = getWeeklyCoreNumbersSummary(round, uid);
    if (!summary || !Array.isArray(summary.topAnchors) || summary.poolSize === 0) {
        secEl.innerHTML = '';
        return;
    }

    const latestDrawnRound = summary.maxKnownDrawnRound;
    const hitReport = (typeof evaluateRoundCoreHitReport === 'function' && latestDrawnRound)
        ? evaluateRoundCoreHitReport(latestDrawnRound, uid)
        : null;

    const packField = (currentAlgoKey === 'extra1' || currentAlgoKey === 'ar3')
        ? 'extra1Count'
        : (currentAlgoKey === 'v3' ? 'v3Count' : 'v4Count');
    const packShortName = (currentAlgoKey === 'extra1' || currentAlgoKey === 'ar3')
        ? '올라운더 3'
        : (currentAlgoKey === 'v3' ? '올라운더 2' : '올라운더 1');

    const selArr = Array.from(selectedWeeklyCoreNums).sort((a, b) => a - b);
    const hasSelection = selArr.length > 0;

    const buildChipHtml = (item, isTop6) => {
        const isSel = selectedWeeklyCoreNums.has(item.n);
        const inPackCnt = item[packField] || 0;
        const textColor = (item.n <= 10) ? '#0f172a' : '#ffffff';
        const reasonParts = [];
        if (item.isCarryover) reasonParts.push('직전 이월수');
        if (item.isHighEv) reasonParts.push('고배당 EV(32+)');
        if (item.missWeeks >= 10) reasonParts.push(`${item.missWeeks}주 결손`);
        const tooltip = `${item.n}번 · 동적점수 ${item.dynScore} · 30게임 중 ${item.freq30}회 · ${packShortName} ${inPackCnt}회${reasonParts.length ? ` (${reasonParts.join(', ')})` : ''}`;

        return `
            <button type="button"
                onclick="window.toggleWeeklyCoreNumber && window.toggleWeeklyCoreNumber(${item.n})"
                class="weekly-core-chip ${isTop6 ? 'is-top6' : ''} ${isSel ? 'is-selected' : ''}"
                title="${tooltip}"
                aria-pressed="${isSel ? 'true' : 'false'}">
                <span class="lotto-ball lotto-ball-sm ${getBallColorClass(item.n)} weekly-core-ball" style="color: ${textColor};">
                    ${item.n}
                </span>
                <span class="weekly-core-freq">
                    ${item.isHighEv ? '<span class="core-ev-dot" title="고배당 EV 32+"></span>' : ''}${item.freq30}/30G
                </span>
                <span class="weekly-core-pack-cnt">${packShortName} ${inPackCnt}</span>
            </button>
        `;
    };

    const top6Html = summary.topAnchors.map(item => buildChipHtml(item, true)).join('');
    const supportHtml = summary.supportPool.map(item => buildChipHtml(item, false)).join('');
    const badgeLabel = summary.is3BMode ? `제 ${summary.round}회 CORE ${summary.poolSize}` : `제 ${summary.round}회 TOP ${summary.poolSize}`;
    const descText = summary.is3BMode
        ? `최신 <strong>${summary.maxKnownDrawnRound}회</strong> 반영 동적 신호로 엄선된 <strong>${summary.poolSize}개 코어 수</strong>로 올라운더 1·2·3 총 ${summary.totalGamesCount}게임을 구성했습니다.`
        : `올라운더 1·2·3 총 ${summary.totalGamesCount}게임에서 가장 집중 배정된 상위 ${summary.poolSize}개 코어 번호입니다.`;

    const isReviewMode = (weeklyCoreCardMode === 'review' && hitReport);

    const buildReviewPaneHtml = () => {
        if (!hitReport) return '';
        const winSet = new Set(hitReport.winNums);
        const bonusNum = hitReport.bonusNum;

        const buildHitChip = (item) => {
            const isMain = item.hitType === 'main';
            const isBon = item.hitType === 'bonus';
            const textColor = (item.n <= 10) ? '#0f172a' : '#ffffff';
            const stateCls = isMain ? 'is-hit-main' : (isBon ? 'is-hit-bonus' : 'is-hit-miss');
            const badgeHtml = isMain
                ? '<span class="core-hit-tag tag-main">본번호 적중</span>'
                : (isBon
                    ? '<span class="core-hit-tag tag-bonus">보너스 적중</span>'
                    : '<span class="core-hit-tag tag-miss">미출현</span>');
            return `
                <div class="banner-core-hit-chip ${stateCls}">
                    <span class="lotto-ball lotto-ball-sm ${getBallColorClass(item.n)} banner-core-ball" style="color: ${textColor};">
                        ${item.n}
                    </span>
                    ${badgeHtml}
                </div>
            `;
        };

        const revTop6Html = hitReport.top6Items.map(buildHitChip).join('');
        const revSup10Html = hitReport.support10Items.map(buildHitChip).join('');

        const sampleGames = hitReport.winningGames.slice(0, 6);
        const gamesHtml = sampleGames.length > 0
            ? sampleGames.map(g => {
                const balls = g.numbers.map(n => {
                    const isMain = winSet.has(n);
                    const isBon = (n === bonusNum);
                    const textColor = (n <= 10) ? '#0f172a' : '#ffffff';
                    const cls = isMain ? 'core-win-ball-main' : (isBon ? 'core-win-ball-bonus' : 'core-win-ball-dim');
                    return `<span class="lotto-ball lotto-ball-sm ${getBallColorClass(n)} ${cls}" style="color: ${textColor};">${n}</span>`;
                }).join('');
                return `
                    <div class="core-win-game-card">
                        <div class="core-win-game-head">
                            <span class="core-win-game-lbl">${g.gameLabel}</span>
                            <span class="core-win-game-badge">${g.rank}등 (+${g.prize.toLocaleString()}원)</span>
                        </div>
                        <div class="core-win-game-balls">${balls}</div>
                    </div>
                `;
            }).join('')
            : `<div class="core-win-empty">제 ${hitReport.round}회 30게임 중 5등 이상 당첨 조합이 없습니다.</div>`;

        return `
            <div class="weekly-core-meta-bar">
                <span>
                    <strong>제 ${hitReport.round}회 코어 16 적중 성적:</strong>
                    핵심 코어 <strong>${hitReport.core6SummaryText}</strong> + 보조 코어 <strong>${hitReport.support10SummaryText}</strong>
                    (${hitReport.wheelDetailText})
                </span>
                <span class="weekly-core-filter-status">
                    ${hitReport.totalPrize > 0 ? `+${hitReport.totalPrize.toLocaleString()}원 당첨` : hitReport.wheelSummaryText}
                </span>
            </div>

            <div class="weekly-core-group">
                <div class="weekly-core-group-head">
                    <span class="group-label-top6"><i class="fa-solid fa-star"></i> 제 ${hitReport.round}회 핵심 코어 TOP ${hitReport.top6Items.length} 적중 대조 (1번 조합 직결)</span>
                    <span class="group-sub">적중 ${hitReport.core6MainHits.length + hitReport.core6BonusHits.length}수 / 총 ${hitReport.top6Items.length}수</span>
                </div>
                <div class="weekly-core-grid">${revTop6Html}</div>
            </div>

            <div class="weekly-core-group is-support">
                <div class="weekly-core-group-head">
                    <span class="group-label-support">제 ${hitReport.round}회 보조 코어 ${hitReport.support10Items.length}수 적중 대조</span>
                    <span class="group-sub">적중 ${hitReport.support10MainHits.length + hitReport.support10BonusHits.length}수 / 총 ${hitReport.support10Items.length}수</span>
                </div>
                <div class="weekly-core-grid">${revSup10Html}</div>
            </div>

            <div class="weekly-core-group is-support">
                <div class="weekly-core-group-head">
                    <span class="group-label-support">🎯 코어 17수 적중으로 배출된 상위 당첨 게임 (30게임 중)</span>
                    <span class="group-sub">노란 테두리 = 본번호 적중 · 하늘 테두리 = 보너스 적중</span>
                </div>
                <div class="core-win-games-grid">${gamesHtml}</div>
            </div>
        `;
    };

    const modeTabsHtml = hitReport ? `
        <div class="weekly-core-mode-tabs">
            <button type="button"
                onclick="window.switchWeeklyCoreCardMode && window.switchWeeklyCoreCardMode('next')"
                class="weekly-core-mode-btn ${!isReviewMode ? 'is-active' : ''}">
                ✨ 이번 주 ${summary.round}회 신규 코어 ${summary.poolSize} (${summary.maxKnownDrawnRound}회 반영)
            </button>
            <button type="button"
                onclick="window.switchWeeklyCoreCardMode && window.switchWeeklyCoreCardMode('review')"
                class="weekly-core-mode-btn ${isReviewMode ? 'is-active' : ''}">
                🏆 직전 ${hitReport.round}회 코어 적중 성적표 (총 ${hitReport.totalHits}/7 적중)
            </button>
        </div>
    ` : '';

    secEl.innerHTML = `
        <div class="weekly-core-card">
            <div class="weekly-core-header">
                <div class="weekly-core-title-wrap">
                    <span class="weekly-core-badge"><i class="fa-solid fa-crosshairs"></i> ${isReviewMode ? `제 ${hitReport.round}회 적중 성적` : badgeLabel}</span>
                    <h3 class="weekly-core-title">${isReviewMode ? `제 ${hitReport.round}회 핵심·보조 코어 적중 성적표` : '이번 주 올라운더 1·2·3 코어 핵심 숫자'}</h3>
                    <span class="weekly-core-sync-pill"><i class="fa-solid fa-circle-check"></i> ${summary.maxKnownDrawnRound}회 반영</span>
                </div>
                <div class="weekly-core-actions">
                    ${(!isReviewMode && hasSelection) ? `
                        <button type="button" onclick="window.clearWeeklyCoreSelection && window.clearWeeklyCoreSelection()" class="weekly-core-btn-clear">
                            <i class="fa-solid fa-rotate-left"></i> 선택 해제 (${selArr.length})
                        </button>
                    ` : ''}
                    <button type="button" onclick="window.toggleWeeklyCoreAccordion && window.toggleWeeklyCoreAccordion()" class="weekly-core-btn-toggle">
                        <span>${isWeeklyCoreExpanded ? '접기' : '펼치기'}</span>
                        <i class="fa-solid ${isWeeklyCoreExpanded ? 'fa-chevron-up' : 'fa-chevron-down'}"></i>
                    </button>
                </div>
            </div>

            ${modeTabsHtml}

            <div class="weekly-core-body" style="display: ${isWeeklyCoreExpanded ? 'flex' : 'none'};">
                ${isReviewMode ? buildReviewPaneHtml() : `
                    <div class="weekly-core-meta-bar">
                        <span>${descText}</span>
                        <span id="weeklyCoreFilterStatus" class="weekly-core-filter-status">
                            ${hasSelection ? `선택 [${selArr.join(', ')}] 포함 조합 강조 중` : '코어 공을 탭하면 아래 10게임에서 위치를 표시합니다'}
                        </span>
                    </div>

                    <div class="weekly-core-group">
                        <div class="weekly-core-group-head">
                            <span class="group-label-top6"><i class="fa-solid fa-star"></i> 핵심 코어 ${summary.topAnchors.length}수 (1등 100% 직결)</span>
                            <span class="group-sub">상단 30G 빈도 · 하단 현재 팩 출현수</span>
                        </div>
                        <div class="weekly-core-grid">${top6Html}</div>
                    </div>

                    ${summary.supportPool.length > 0 ? `
                        <div class="weekly-core-group is-support">
                            <div class="weekly-core-group-head">
                                <span class="group-label-support">보조 코어 ${summary.supportPool.length}수 (총 ${summary.poolSize}수)</span>
                                <span class="group-sub">오름차순 정렬</span>
                            </div>
                            <div class="weekly-core-grid">${supportHtml}</div>
                        </div>
                    ` : ''}

                    <div class="weekly-core-legend">
                        <span><i class="core-dot is-gold"></i> 핵심 ${summary.topAnchors.length}수 앵커</span>
                        <span><i class="core-dot is-green"></i> 32번+ 고배당 EV 우대</span>
                        <span><i class="core-dot is-blue"></i> 번호 클릭 시 아래 조합 하이라이트</span>
                    </div>
                `}
            </div>
        </div>
    `;
}

export function switchWeeklyCoreCardMode(mode) {
    weeklyCoreCardMode = (mode === 'review') ? 'review' : 'next';
    isWeeklyCoreExpanded = true;
    renderWeeklyCoreNumbersCard(_lastWeeklyCoreParams.userId, _lastWeeklyCoreParams.round, _lastWeeklyCoreParams.algoKey);
}

export function toggleWeeklyCoreNumber(num) {
    const n = parseInt(num, 10);
    if (isNaN(n) || n < 1 || n > 45) return;
    if (selectedWeeklyCoreNums.has(n)) selectedWeeklyCoreNums.delete(n);
    else selectedWeeklyCoreNums.add(n);
    renderWeeklyCoreNumbersCard(_lastWeeklyCoreParams.userId, _lastWeeklyCoreParams.round, _lastWeeklyCoreParams.algoKey);
    applyWeeklyCoreHighlightFilter();
}

export function clearWeeklyCoreSelection() {
    selectedWeeklyCoreNums.clear();
    renderWeeklyCoreNumbersCard(_lastWeeklyCoreParams.userId, _lastWeeklyCoreParams.round, _lastWeeklyCoreParams.algoKey);
    applyWeeklyCoreHighlightFilter();
}

export function toggleWeeklyCoreAccordion() {
    isWeeklyCoreExpanded = !isWeeklyCoreExpanded;
    renderWeeklyCoreNumbersCard(_lastWeeklyCoreParams.userId, _lastWeeklyCoreParams.round, _lastWeeklyCoreParams.algoKey);
}

export function applyWeeklyCoreHighlightFilter() {
    const cards = document.querySelectorAll('#combinationsContainer .combo-card');
    if (!cards || cards.length === 0) return;

    const selArr = Array.from(selectedWeeklyCoreNums);
    let exactMatchCount = 0;

    cards.forEach(card => {
        const raw = card.getAttribute('data-numbers') || '';
        const nums = raw.split(',').map(Number).filter(n => !isNaN(n));
        card.classList.remove('core-matched', 'core-partial', 'core-dimmed');

        card.querySelectorAll('[data-ball-num]').forEach(ball => {
            const bNum = parseInt(ball.getAttribute('data-ball-num'), 10);
            if (selectedWeeklyCoreNums.has(bNum)) ball.classList.add('core-ball-highlight');
            else ball.classList.remove('core-ball-highlight');
        });

        if (selArr.length > 0) {
            const hitCount = selArr.filter(n => nums.includes(n)).length;
            if (hitCount === selArr.length) {
                card.classList.add('core-matched');
                exactMatchCount++;
            } else if (hitCount > 0) {
                card.classList.add('core-partial');
            } else {
                card.classList.add('core-dimmed');
            }
        }
    });

    const statusEl = document.getElementById('weeklyCoreFilterStatus');
    if (statusEl) {
        if (selArr.length > 0) {
            statusEl.textContent = `선택 [${selArr.sort((a, b) => a - b).join(', ')}] 모두 포함: ${exactMatchCount} / ${cards.length}게임`;
        } else {
            statusEl.textContent = '코어 공을 탭하면 아래 10게임에서 위치를 표시합니다';
        }
    }
}

/**
 * 📋 황금 30게임 코어 (올라운더 1 + 2 + 3 = 30게임) 원클릭 복사
 */
export async function copyGolden30Games() {
    try {
        const curUpcomingRound = (typeof getUpcomingLottoRound === 'function' ? getUpcomingLottoRound() : (typeof window !== 'undefined' && window.getUpcomingLottoRound ? window.getUpcomingLottoRound() : (state.latestDrawData ? state.latestDrawData.drwNo + 1 : 1243)));
        const effectiveUserId = getEffectiveGeneratorUserId();

        const v4 = computeAbsoluteTop10Combinations(false, curUpcomingRound, 'v4', true, effectiveUserId) || [];
        const v3 = computeAbsoluteTop10Combinations(false, curUpcomingRound, 'v3', true, effectiveUserId) || [];
        const pack1 = generateExtraAddonPack(1, curUpcomingRound, effectiveUserId);
        const ar3 = (pack1 && pack1.combos) ? pack1.combos : (computeAbsoluteTop10Combinations(false, curUpcomingRound, 'ar3', true, effectiveUserId) || []);

        let text = `[LUCKY777] 제${curUpcomingRound}회 황금 30게임 코어 추천 (올라운더 1·2·3)\n`;
        text += `배정 회원: ${effectiveUserId} | 1~45번 100% 완전 전수 커버 (빈틈 0%)\n\n`;

        text += `■ [기본 1: 올라운더 팩 1 (10게임)]\n`;
        v4.forEach((c, i) => {
            const nums = (c.numbers || c).map(n => String(n).padStart(2, '0')).join(', ');
            text += `${(i + 1).toString().padStart(2, '0')}. ${nums}\n`;
        });

        text += `\n■ [기본 2: 올라운더 팩 2 (10게임)]\n`;
        v3.forEach((c, i) => {
            const nums = (c.numbers || c).map(n => String(n).padStart(2, '0')).join(', ');
            text += `${(i + 1).toString().padStart(2, '0')}. ${nums}\n`;
        });

        text += `\n■ [기본 3: 올라운더 팩 3 - 빈틈제로 (10게임)]\n`;
        ar3.forEach((c, i) => {
            const nums = (c.numbers || c).map(n => String(n).padStart(2, '0')).join(', ');
            text += `${(i + 1).toString().padStart(2, '0')}. ${nums}\n`;
        });

        if (navigator.clipboard && navigator.clipboard.writeText) {
            await navigator.clipboard.writeText(text);
            showToast(`📋 제${curUpcomingRound}회 황금 30게임 코어가 클립보드에 복사되었습니다!`);
        } else {
            showToast('클립보드 복사를 지원하지 않는 환경입니다.');
        }
    } catch (e) {
        console.warn('[copyGolden30Games error]', e);
        showToast('황금 30게임 복사 중 오류가 발생했습니다.');
    }
}




/**
 * 🎛️ Updates the Top 7 Algorithms Selection Grid and Purchase Status Banner
 */
/**
 * ⭐ 추천번호 메뉴: 회원별 실제 추천번호 당첨이력 기반 적중률 TOP 3 알고리즘 별표시 UI 적용
 * @param {string|null} targetUserId
 */
export async function applyTop3AlgoStarBadges(targetUserId = null) {
    try {
        const effectiveUserId = targetUserId || getEffectiveGeneratorUserId();
        const cleanEffUser = String(effectiveUserId || '').toLowerCase().trim();

        // 1. 해당 회원의 실제 추천번호 당첨 실데이터 집계 (1235회차부터)
        let statsData = await compute7AlgorithmsRealStats(1235, effectiveUserId);
        let results = statsData && Array.isArray(statsData.results) ? statsData.results : [];

        // 회원의 실제 게임 이력 및 당첨 이력이 전혀 없는 경우 전체 회원('all') 데이터로 graceful fallback
        const hasUserActivity = results.some(r => (r.totalGames || 0) > 0 && (r.totalWins || 0) > 0);
        let isFallbackToAll = false;

        if (!hasUserActivity && cleanEffUser !== 'all') {
            const allStatsData = await compute7AlgorithmsRealStats(1235, 'all');
            if (allStatsData && Array.isArray(allStatsData.results) && allStatsData.results.length > 0) {
                results = allStatsData.results;
                isFallbackToAll = true;
            }
        }

        // 2. 적중률(winRate) 내림차순 정렬 (동률 시 누적 당첨금, 당첨 횟수 순)
        const sortedAlgos = [...results].sort((a, b) => {
            const rateA = parseFloat(a.winRate) || 0;
            const rateB = parseFloat(b.winRate) || 0;
            if (rateB !== rateA) return rateB - rateA;
            const prizeA = a.totalPrize || 0;
            const prizeB = b.totalPrize || 0;
            if (prizeB !== prizeA) return prizeB - prizeA;
            return (b.totalWins || 0) - (a.totalWins || 0);
        });

        // 3대 올라운더 알고리즘 목록 정의
        const ALL_ALGO_IDS = ['v4', 'v3', 'extra1'];

        // Top 3 매핑 (rank: 1, 2, 3)
        const top3Map = new Map();
        const top3Slice = sortedAlgos.slice(0, 3);
        top3Slice.forEach((algo, index) => {
            if (algo && algo.id) {
                top3Map.set(algo.id, {
                    rank: index + 1,
                    winRate: algo.winRate || '0.0',
                    totalWins: algo.totalWins || 0,
                    totalPrize: algo.totalPrize || 0,
                    name: algo.name || algo.shortName || algo.id
                });
            }
        });

        if (typeof window !== 'undefined') {
            window._currentTop3AlgosMap = top3Map;
        }

        // 3. 각 7개 알고리즘 카드 상단 별표시 배지 및 카드 테두리 하이라이트 적용
        ALL_ALGO_IDS.forEach(id => {
            const starElem = document.getElementById(`topAlgoStar_${id}`);
            const cardElem = document.getElementById(`topAlgoCard_${id}`);

            // 기존 순위 클래스 초기화
            if (cardElem) {
                cardElem.classList.remove('is-top-algo-1');
                cardElem.classList.remove('is-top-algo-2');
                cardElem.classList.remove('is-top-algo-3');
            }

            if (top3Map.has(id)) {
                const info = top3Map.get(id);
                const rank = info.rank; // 1, 2, 3
                const prizeStr = formatPrizeCompact(info.totalPrize);
                const winRateVal = (typeof info.winRate === 'number') ? info.winRate.toFixed(1) : info.winRate;

                if (starElem) {
                    starElem.className = `algo-top-star-badge rank-${rank}`;
                    starElem.style.display = 'inline-flex';
                    starElem.setAttribute('title', `실제 적중률 ${winRateVal}% (${info.totalWins}회 적중 / 누적 +${prizeStr})`);
                    starElem.innerHTML = `<i class="fa-solid fa-star"></i> <span>${rank}위 ${winRateVal}%</span>`;
                }
                if (cardElem) {
                    cardElem.classList.add(`is-top-algo-${rank}`);
                }
            } else {
                if (starElem) {
                    starElem.style.display = 'none';
                    starElem.innerHTML = '';
                    starElem.className = 'algo-top-star-badge';
                }
            }
        });

        // 4. 상단 안내 배너 텍스트 업데이트
        const noticeElem = document.getElementById('userTop3AlgoNotice');
        const noticeText = document.getElementById('userTop3AlgoNoticeText');
        if (noticeElem && noticeText && top3Slice.length > 0) {
            let userLabel = '';
            if (cleanEffUser === 'all') {
                userLabel = '전체 회원 누적 실데이터';
            } else if (isFallbackToAll) {
                userLabel = '신규 회원 맞춤(전체 누적 실데이터 기준)';
            } else {
                const realName = (typeof getUserRealName === 'function' ? getUserRealName(effectiveUserId) : '') || '';
                const userDisplay = realName || (cleanEffUser === 'master' ? '최고관리자' : (cleanEffUser.startsWith('kakao_') ? `카카오회원(${cleanEffUser.slice(-4)})` : cleanEffUser));
                userLabel = `[${userDisplay}] 회원님의 실제 당첨 이력`;
            }

            const top1 = top3Slice[0] ? `${top3Slice[0].shortName || top3Slice[0].name}(${top3Slice[0].winRate}%)` : '';
            const top2 = top3Slice[1] ? `${top3Slice[1].shortName || top3Slice[1].name}(${top3Slice[1].winRate}%)` : '';
            const top3 = top3Slice[2] ? `${top3Slice[2].shortName || top3Slice[2].name}(${top3Slice[2].winRate}%)` : '';
            const top3Summary = [top1, top2, top3].filter(Boolean).join(', ');

            noticeText.innerHTML = `<strong>${userLabel}</strong> 기반 최고 적중률 TOP 3 알고리즘: <span style="color:#fef08a; font-weight:700;">${top3Summary}</span>에 ⭐ 별표시가 적용되었습니다.`;
            noticeElem.style.display = 'flex';
        }

        // 5. 스페셜 추가팩 퀵 버튼(추가 1~5)에도 TOP 3 별표시 인디케이터 반영
        for (let p = 1; p <= 5; p++) {
            const btn = document.getElementById(`btnQuickPack_${p}`);
            if (btn) {
                const pAlgoId = (p === 1) ? 'extra1' : `extra${p}`;
                const existingStar = btn.querySelector('.btn-star-mark');
                if (existingStar) existingStar.remove();
                if (top3Map.has(pAlgoId)) {
                    const info = top3Map.get(pAlgoId);
                    const starSpan = document.createElement('span');
                    starSpan.className = 'btn-star-mark';
                    starSpan.style.cssText = 'color: #fbbf24; font-size: 0.75rem; margin-right: 4px; display: inline-flex; align-items: center;';
                    starSpan.setAttribute('title', `실제 적중률 ${info.rank}위 (${info.winRate}%)`);
                    starSpan.innerHTML = `<i class="fa-solid fa-star"></i>`;
                    btn.insertBefore(starSpan, btn.firstChild);
                }
            }
        }
    } catch (err) {
        console.warn('[applyTop3AlgoStarBadges error]', err);
    }
}

export function updateTop7AlgoUI() {
    try {
        let rawAuth = (typeof SafeAuth !== 'undefined' ? SafeAuth.get() : (typeof window !== 'undefined' && window.SafeAuth ? window.SafeAuth.get() : null)) || 'guest';
        if (typeof rawAuth === 'string' && rawAuth.startsWith('{')) {
            try {
                const parsed = JSON.parse(rawAuth);
                rawAuth = parsed.userid || parsed.userId || parsed.id || rawAuth;
            } catch(e) {}
        }
        const authId = (rawAuth || '').trim();
        const cleanAuth = authId.toLowerCase();
        const isAdmin = (cleanAuth === 'master' || cleanAuth === 'admin' || (typeof isAdminUser === 'function' && isAdminUser(cleanAuth)));
        const effectiveUserId = getEffectiveGeneratorUserId();
        const curUpcomingRound = (typeof window !== 'undefined' && typeof window.getUpcomingLottoRound === 'function')
            ? window.getUpcomingLottoRound()
            : (state.latestDrawData ? state.latestDrawData.drwNo + 1 : (state.latestRoundNum ? state.latestRoundNum + 1 : 1244));

        const cleanEffUser = String(effectiveUserId || '').toLowerCase().trim();
        const isViewerAdmin = (cleanAuth === 'master' || cleanAuth === 'admin' || (typeof isAdminUser === 'function' && isAdminUser(cleanAuth)));
        const isTargetAdmin = (cleanEffUser === 'master' || cleanEffUser === 'admin' || (typeof isAdminUser === 'function' && isAdminUser(cleanEffUser)));
        const isTargetPermanent = (typeof isPermanentUser === 'function' && isPermanentUser(cleanEffUser));
        const isExempt = isViewerAdmin || isTargetAdmin || isTargetPermanent;

        const confirmedGameCount = (typeof window.getUserConfirmedGameCountForRound === 'function')
            ? window.getUserConfirmedGameCountForRound(effectiveUserId, curUpcomingRound)
            : 0;

        const isEligible = isExempt || (typeof window.isUserEligibleForExtraPacks === 'function'
            ? window.isUserEligibleForExtraPacks(effectiveUserId, curUpcomingRound)
            : (confirmedGameCount >= 5));

        // 1. Update Weekly Purchase Status & Inducement Banner
        const statusBanner = document.getElementById('userWeeklyPurchaseStatusBanner');
        const txtStatus = document.getElementById('txtWeeklyPurchaseStatus');
        const btnStatusBanner = document.getElementById('btnWeeklyPurchaseStatusBanner');

        if (statusBanner && txtStatus) {
            if (isEligible) {
                statusBanner.className = 'purchase-status-banner verified';
                if (isViewerAdmin && cleanEffUser !== cleanAuth && cleanEffUser !== 'master' && cleanEffUser !== 'admin') {
                    const targetRealName = (typeof getUserRealName === 'function' ? getUserRealName(effectiveUserId) : '') || effectiveUserId;
                    txtStatus.innerHTML = `<strong><i class="fa-solid fa-crown" style="color:#fbbf24;"></i> [👑 관리자 조회 모드 - 실구매 면제]</strong> [제 ${curUpcomingRound}회차] <strong>[${targetRealName}]</strong> 회원의 3대 올라운더 30게임 전수가 활성화되어 있습니다.`;
                } else if (isViewerAdmin || isTargetAdmin || cleanEffUser === 'master' || cleanEffUser === 'admin' || cleanAuth === 'master' || cleanAuth === 'admin') {
                    txtStatus.innerHTML = `<strong><i class="fa-solid fa-crown" style="color:#fbbf24;"></i> [👑 최고관리자 실구매 면제]</strong> [제 ${curUpcomingRound}회차] 3대 올라운더 30게임 전수 상시 무료 이용이 활성화되어 있습니다.`;
                } else if (isTargetPermanent) {
                    txtStatus.innerHTML = `<strong><i class="fa-solid fa-gem" style="color:#60a5fa;"></i> [💎 영구회원 실구매 면제]</strong> [제 ${curUpcomingRound}회차] 3대 올라운더 30게임 전수 상시 무료 이용이 활성화되어 있습니다.`;
                } else {
                    txtStatus.innerHTML = `<strong><i class="fa-solid fa-circle-check" style="color:#10b981;"></i> [제 ${curUpcomingRound}회차] 실구매 인증 완료!</strong> 올라운더 1·2·3 (30게임) 및 AI 시뮬레이터가 활성화되어 있습니다.`;
                }
                if (btnStatusBanner) {
                    btnStatusBanner.style.background = 'linear-gradient(135deg, #10b981 0%, #059669 100%)';
                    btnStatusBanner.style.color = '#ffffff';
                    btnStatusBanner.style.boxShadow = '0 2px 8px rgba(16, 185, 129, 0.35)';
                    btnStatusBanner.innerHTML = '<i class="fa-solid fa-qrcode"></i> 실구매 영수증(QR) 추가 등록';
                }
            } else {
                statusBanner.className = 'purchase-status-banner unverified';
                const countMsg = (confirmedGameCount > 0) ? ` (${confirmedGameCount}/5게임 등록)` : '';
                txtStatus.innerHTML = `<strong><i class="fa-solid fa-triangle-exclamation" style="color:#f59e0b;"></i> [제 ${curUpcomingRound}회차] 실구매 미등록${countMsg}</strong> 올라운더 1·2·3 (30게임)은 상시 무료! 5게임 실구매 등록 시 AI 시뮬레이터가 무료 활성화됩니다.`;
                if (btnStatusBanner) {
                    btnStatusBanner.style.background = 'linear-gradient(135deg, #fbbf24 0%, #d97706 100%)';
                    btnStatusBanner.style.color = '#0f172a';
                    btnStatusBanner.style.boxShadow = '0 2px 8px rgba(245, 158, 11, 0.35)';
                    btnStatusBanner.innerHTML = '<i class="fa-solid fa-qrcode"></i> 실구매 영수증(5게임) 등록하기';
                }
            }
        }

        // 2. Update Active V4 / V3 / AR3(extra1) State
        const savedPref = localStorage.getItem('lotto_pref_v4');
        const currentAlgo = state.currentSelectedAlgoId || (savedPref === 'ar3' || savedPref === 'extra1' || savedPref === 'v5' ? 'extra1' : (savedPref === 'false' ? 'v3' : 'v4'));

        const cardV4 = document.getElementById('topAlgoCard_v4');
        const badgeV4 = document.getElementById('topAlgoBadge_v4');
        const cardV3 = document.getElementById('topAlgoCard_v3');
        const badgeV3 = document.getElementById('topAlgoBadge_v3');
        const cardExtra1 = document.getElementById('topAlgoCard_extra1');
        const badgeExtra1 = document.getElementById('topAlgoBadge_extra1');

        if (cardV4 && badgeV4) {
            if (currentAlgo === 'v4') {
                cardV4.classList.add('active');
                badgeV4.className = 'algo-status-badge active';
                badgeV4.innerHTML = '<i class="fa-solid fa-circle-check"></i> <span>선택됨 (10G)</span>';
            } else {
                cardV4.classList.remove('active');
                badgeV4.className = 'algo-status-badge';
                badgeV4.innerHTML = '<i class="fa-regular fa-circle"></i> <span>선택하기</span>';
            }
        }

        if (cardV3 && badgeV3) {
            if (currentAlgo === 'v3') {
                cardV3.classList.add('active');
                badgeV3.className = 'algo-status-badge active';
                badgeV3.innerHTML = '<i class="fa-solid fa-circle-check"></i> <span>선택됨 (10G)</span>';
            } else {
                cardV3.classList.remove('active');
                badgeV3.className = 'algo-status-badge';
                badgeV3.innerHTML = '<i class="fa-regular fa-circle"></i> <span>선택하기</span>';
            }
        }

        if (cardExtra1 && badgeExtra1) {
            cardExtra1.classList.remove('locked');
            if (currentAlgo === 'extra1' || currentAlgo === 'ar3' || currentAlgo === 'v5') {
                cardExtra1.classList.add('active');
                badgeExtra1.className = 'algo-status-badge active';
                badgeExtra1.innerHTML = '<i class="fa-solid fa-circle-check"></i> <span>선택됨 (10G)</span>';
            } else {
                cardExtra1.classList.remove('active');
                badgeExtra1.className = 'algo-status-badge';
                badgeExtra1.innerHTML = '<i class="fa-regular fa-circle"></i> <span>선택하기</span>';
            }
        }

        // 3. 회원별 실제 추천번호 당첨 이력 기반 적중률 TOP 3 알고리즘 별표시 UI 적용
        applyTop3AlgoStarBadges(effectiveUserId).catch(e => console.warn('[applyTop3AlgoStarBadges error]', e));
    } catch (e) {
        console.warn('[updateTop7AlgoUI error]', e);
    }
}

/**
 * 🎛️ Select/Toggle Generator Algorithm from Top Hero Panel
 * @param {'v4'|'v3'|'extra1'|'extra2'|'extra3'|'extra4'|'extra5'} algoId
 */
export async function selectGeneratorAlgo(algoId) {
    const effectiveUserId = getEffectiveGeneratorUserId();
    const curUpcomingRound = (typeof getUpcomingLottoRound === 'function' ? getUpcomingLottoRound() : (typeof window !== 'undefined' && typeof window.getUpcomingLottoRound === 'function' ? window.getUpcomingLottoRound() : (state.latestDrawData ? state.latestDrawData.drwNo + 1 : 1243)));

    // V4.0 Selected
    if (algoId === 'v4') {
        state.currentSelectedAlgoId = 'v4';
        const chkReportLogic = document.getElementById('chkUseV4ReportLogic');
        if (chkReportLogic) chkReportLogic.checked = true;
        localStorage.setItem('lotto_pref_v4', 'true');
        const isV4Valid = (state.fixedTop5Combinations_v4 && state.fixedTop5Combinations_v4.length === 10 &&
            state.fixedTop5Combinations_v4_userId === effectiveUserId && state.fixedTop5Combinations_v4_round === curUpcomingRound);
        state.fixedTop5Combinations = isV4Valid
            ? state.fixedTop5Combinations_v4
            : computeAbsoluteTop10Combinations(false, curUpcomingRound, 'v4', true, effectiveUserId);
        renderTop5Combinations(true);
        updateTop7AlgoUI();
        const compactModal = document.getElementById('compactViewModal');
        if (compactModal && (compactModal.classList.contains('active') || compactModal.style.display === 'flex')) {
            if (typeof openCompactView === 'function') openCompactView('v4');
            else if (typeof window !== 'undefined' && window.openCompactView) window.openCompactView('v4');
        }
        showToast('🎯 기본 1: 올라운더 팩 (10게임)이 선택되었습니다.');
        return;
    }

    // V3.0 Selected
    if (algoId === 'v3') {
        state.currentSelectedAlgoId = 'v3';
        const chkReportLogic = document.getElementById('chkUseV4ReportLogic');
        if (chkReportLogic) chkReportLogic.checked = false;
        localStorage.setItem('lotto_pref_v4', 'false');
        const isV3Valid = (state.fixedTop5Combinations_v3 && state.fixedTop5Combinations_v3.length === 10 &&
            state.fixedTop5Combinations_v3_userId === effectiveUserId && state.fixedTop5Combinations_v3_round === curUpcomingRound);
        state.fixedTop5Combinations = isV3Valid
            ? state.fixedTop5Combinations_v3
            : computeAbsoluteTop10Combinations(false, curUpcomingRound, 'v3', true, effectiveUserId);
        renderTop5Combinations(true);
        updateTop7AlgoUI();
        const compactModal = document.getElementById('compactViewModal');
        if (compactModal && (compactModal.classList.contains('active') || compactModal.style.display === 'flex')) {
            if (typeof openCompactView === 'function') openCompactView('v3');
            else if (typeof window !== 'undefined' && window.openCompactView) window.openCompactView('v3');
        }
        showToast('⚡ 기본 2: 올라운더 팩 2 (10게임)이 선택되었습니다.');
        return;
    }

    // AR3 (Extra 1) Selected - Basic 30-game core, Always Unlocked!
    if (algoId === 'extra1' || algoId === 'ar3' || algoId === 'v5') {
        state.currentSelectedAlgoId = 'extra1';
        localStorage.setItem('lotto_pref_v4', 'ar3');
        const pack1 = generateExtraAddonPack(1, curUpcomingRound, effectiveUserId);
        const p1Combos = (pack1 && Array.isArray(pack1.combos) && pack1.combos.length > 0)
            ? pack1.combos
            : computeAbsoluteTop10Combinations(false, curUpcomingRound, 'ar3', true, effectiveUserId);
        state.fixedTop5Combinations_ar3 = p1Combos;
        state.fixedTop5Combinations_ar3_userId = effectiveUserId;
        state.fixedTop5Combinations_ar3_round = curUpcomingRound;
        state.fixedTop5Combinations = p1Combos;

        // Ensure pack 1 is registered in active packs
        const currentActive = getUserActiveExtraPackIds(effectiveUserId, curUpcomingRound);
        if (!currentActive.includes(1)) {
            saveUserActiveExtraPackIds(effectiveUserId, curUpcomingRound, [...currentActive, 1]);
        }

        renderTop5Combinations(true);
        updateTop7AlgoUI();
        const compactModal = document.getElementById('compactViewModal');
        if (compactModal && (compactModal.classList.contains('active') || compactModal.style.display === 'flex')) {
            if (typeof openCompactView === 'function') openCompactView('extra_1');
            else if (typeof window !== 'undefined' && window.openCompactView) window.openCompactView('extra_1');
        }
        showToast('🛡️ 기본 3: 올라운더 팩 3 (빈틈제로 10게임)이 선택되었습니다.');
        return;
    }

    // Extra Packs (extra2 ~ extra5 removed; keep only All-Rounder 1, 2, 3)
    if (algoId.startsWith('extra')) {
        return;
    }
}

/**
 * ⚡ Generate All 7 Algorithms (70 Games Total: V4 + V3 + Extra 1~5)
 */
export async function handleGenerateAll70Games() {
    const effectiveUserId = getEffectiveGeneratorUserId();
    const curUpcomingRound = (typeof getUpcomingLottoRound === 'function' ? getUpcomingLottoRound() : (typeof window !== 'undefined' && typeof window.getUpcomingLottoRound === 'function' ? window.getUpcomingLottoRound() : (state.latestDrawData ? state.latestDrawData.drwNo + 1 : 1243)));

    // 🔒 영구 불변 스냅샷 보호
    const existingSnap = (typeof getUserWeeklyRecommendationSnapshotSync === 'function' && effectiveUserId && effectiveUserId !== 'all' && !isSystemOrDummyUser(effectiveUserId))
        ? getUserWeeklyRecommendationSnapshotSync(effectiveUserId, curUpcomingRound)
        : null;

    if (existingSnap && Array.isArray(existingSnap.v4Combos) && existingSnap.v4Combos.length > 0 && Array.isArray(existingSnap.v3Combos) && existingSnap.v3Combos.length > 0 && !isRound1251UpgradePending(existingSnap, curUpcomingRound, effectiveUserId)) {
        state.fixedTop5Combinations_v3 = existingSnap.v3Combos;
        state.fixedTop5Combinations_v3_userId = effectiveUserId;
        state.fixedTop5Combinations_v3_round = curUpcomingRound;
        state.fixedTop5Combinations_v4 = existingSnap.v4Combos;
        state.fixedTop5Combinations_v4_userId = effectiveUserId;
        state.fixedTop5Combinations_v4_round = curUpcomingRound;
        const snapPack1 = existingSnap.ar3Combos || (existingSnap.extraPacks && (existingSnap.extraPacks[1] || existingSnap.extraPacks['1']));
        state.fixedTop5Combinations_ar3 = (snapPack1 && Array.isArray(snapPack1.combos)) ? snapPack1.combos : (Array.isArray(snapPack1) ? snapPack1 : computeAbsoluteTop10Combinations(false, curUpcomingRound, 'ar3', true, effectiveUserId));
        state.fixedTop5Combinations_ar3_userId = effectiveUserId;
        state.fixedTop5Combinations_ar3_round = curUpcomingRound;
        state.fixedTop5Combinations = state.fixedTop5Combinations_v4;
    } else {
        // 1. Force compute V4, V3 and AR3 (30 Games Core)
        state.fixedTop5Combinations_v3 = computeAbsoluteTop10Combinations(true, curUpcomingRound, 'v3', true, effectiveUserId);
        state.fixedTop5Combinations_v4 = computeAbsoluteTop10Combinations(true, curUpcomingRound, 'v4', true, effectiveUserId);
        state.fixedTop5Combinations_ar3 = computeAbsoluteTop10Combinations(true, curUpcomingRound, 'ar3', true, effectiveUserId);
        state.fixedTop5Combinations = state.fixedTop5Combinations_v4;

        if (typeof saveUserWeeklyRecommendationSnapshot === 'function' && effectiveUserId && effectiveUserId !== 'all' && !isSystemOrDummyUser(effectiveUserId)) {
            saveUserWeeklyRecommendationSnapshot(effectiveUserId, curUpcomingRound).catch(e => console.warn('[Auto Snapshot Error]', e));
        }
    }

    // Always ensure pack 1 (올라운더 3) is active
    const curActive = getUserActiveExtraPackIds(effectiveUserId, curUpcomingRound);
    if (!curActive.includes(1)) {
        saveUserActiveExtraPackIds(effectiveUserId, curUpcomingRound, [...curActive, 1]);
    }

    // Ensure core Pack 1 (AR3) is active (Total 30 Games)
    saveUserActiveExtraPackIds(effectiveUserId, curUpcomingRound, [1]);
    renderTop5Combinations(true);
    renderExtraAddonPacksSection();
    updateTop7AlgoUI();
    showToast(existingSnap
        ? `🔒 제${curUpcomingRound}회 확정 불변 30게임(올라운더 1+2+3)이 유지되었습니다!`
        : `🎉 3대 올라운더 알고리즘 30게임(올라운더 1+2+3) 전수가 생성되어 불변 저장되었습니다!`);
}
