import { removeUndefined } from '../../shared/utils.js';
import { db } from '../../shared/db.js';

let initialCachedUsers = [];
try {
    const raw = (typeof localStorage !== 'undefined') ? localStorage.getItem('lotto_all_users_list_cache') : null;
    if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) {
            initialCachedUsers = parsed;
        }
    }
} catch(e) {}

export const state = {
    allNumbers: Array.from({ length: 45 }, (_, i) => i + 1),
    allRegisteredUsersList: initialCachedUsers,
    lottoExtraHistory: {},
    mergedHistory: {},
    HISTORICAL_FREQUENCY: {},
    EWMA_FREQUENCY: {},
    DYNAMIC_ROUND_SCORE: {},
    HEDGE8_EXPERT_WEIGHTS: {},
    CROWD_EV_RATIO: 1.07,
    CROWD_AVOIDANCE_SCORE: {},
    MISSING_WEEKS: {},
    PAIR_FREQUENCIES: {},
    TRANSITION_MATRIX: {},
    HISTORICAL_WINNING_SETS: new Set(),
    RECENT_BONUS_NUMBERS: [],
    HOT_GROUP: [],
    COLD_FREQ_GROUP: [],
    COLD_OVERDUE_GROUP: [],
    savedCombinations: [],
    fixedTop5Combinations: [],
    fixedTop5Combinations_v3: [],
    fixedTop5Combinations_v3_userId: null,
    fixedTop5Combinations_v3_round: null,
    fixedTop5Combinations_v4: [],
    fixedTop5Combinations_v4_userId: null,
    fixedTop5Combinations_v4_round: null,
    extraPacks: [], // Up to 5 additional 10-combo packs: [{ packId: 1, name: '추가 1', combos: [...] }]
    editingLedgerInfo: null,
    selectedWheelingPool: [3, 7, 12, 18, 21, 27, 34, 38, 42, 45],
    comboChartInstances: [],
    latestDrawData: null,
    PREVIOUS_DRAW: [],
    globalLedger: {},
    latestRoundNum: 0,
    nextRoundNum: 0,
    localComboCache: {},
    extraPackCache: {},
    ar3bPortfolioCache: {},
    aiState: {
        generation: 1,
        fitnessScore: 95.0,
        hotColdRatio: '70 : 30',
        coldThreshold: 10,
        highWeight: 35
    },
    simPieChartInstance: null,
    simLineChartInstance: null,
    reviewPrizeChartInstance: null,
    reviewAlgoBarChartInstance: null,
    confirmedPrizeChartInstance: null,
    confirmedTrendChartInstance: null,
};

const VERIFIED_RECENT_DRAWS = {
    1250: { numbers: [1, 5, 18, 23, 27, 28], bonus: 8, rank1Winners: 9, rank1Prize: 3103164459, rank2Winners: 100, rank2Prize: 46547467, rank3Winners: 3120, rank3Prize: 1491906, rank4Winners: 156721, rank4Prize: 50000, rank5Winners: 2658318, rank5Prize: 5000, date: '2026-11-14' },
    1251: { numbers: [14, 18, 19, 29, 40, 45], bonus: 1, rank1Winners: 14, rank1Prize: 2068843286, rank2Winners: 96, rank2Prize: 50284386, rank3Winners: 2851, rank3Prize: 1693196, rank4Winners: 146963, rank4Prize: 50000, rank5Winners: 2505977, rank5Prize: 5000, date: '2026-11-21' },
    1252: { numbers: [9, 19, 23, 28, 33, 44], bonus: 43, rank1Winners: 16, rank1Prize: 1759099758, rank2Winners: 84, rank2Prize: 55844437, rank3Winners: 3704, rank3Prize: 1266451, rank4Winners: 166907, rank4Prize: 50000, rank5Winners: 2692452, rank5Prize: 5000, date: '2026-11-28' },
    1253: { numbers: [6, 12, 16, 20, 32, 41], bonus: 18, rank1Winners: 16, rank1Prize: 1681434985, rank2Winners: 89, rank2Prize: 50380075, rank3Winners: 3799, rank3Prize: 1180265, rank4Winners: 167446, rank4Prize: 50000, rank5Winners: 2664568, rank5Prize: 5000, date: '2026-12-05' }
};

/**
 * Initialize LOTTO_HISTORY reference
 */
export function initHistory() {
    if (typeof LOTTO_HISTORY !== 'undefined') {
        state.mergedHistory = { ...LOTTO_HISTORY, ...VERIFIED_RECENT_DRAWS, ...state.lottoExtraHistory };
    } else {
        state.mergedHistory = { ...VERIFIED_RECENT_DRAWS, ...state.lottoExtraHistory };
    }
}

/**
 * Save global state to database
 * (User recommendations are strictly personalized per user/round and never persisted to shared global_state)
 */
export function saveGlobalState() {
    const currentRound = state.latestDrawData ? state.latestDrawData.drwNo + 1 : (state.latestRoundNum ? state.latestRoundNum + 1 : 1239);
    db.set('lotto_app_state', 'global_state', removeUndefined({
        round: currentRound,
        aiState: state.aiState,
        extraPacks: state.extraPacks || [],
        updatedAt: new Date().toISOString()
    }));
    try {
        localStorage.setItem('lotto_extra_packs', JSON.stringify(state.extraPacks || []));
    } catch(e) {}
}

/**
 * Retrieve historical draw data
 * @param {number} round
 */
export function getHistoricalDrawData(round) {
    if (state.mergedHistory && state.mergedHistory[round]) {
        return {
            drwNo: round,
            drwNoDate: state.mergedHistory[round].date || '',
            numbers: state.mergedHistory[round].numbers,
            bonus: state.mergedHistory[round].bonus
        };
    }
    return null;
}

/**
 * Apply new draw data and update state
 * @param {Object} drawObj
 */
export function applyNewDrawData(drawObj) {
    state.latestDrawData = drawObj;
    state.PREVIOUS_DRAW = [...drawObj.numbers];

    drawObj.numbers.forEach(n => {
        state.HISTORICAL_FREQUENCY[n] = (state.HISTORICAL_FREQUENCY[n] || 135) + 1;
    });

    state.allNumbers.forEach(n => {
        if (drawObj.numbers.includes(n) || n === drawObj.bonus) {
            state.MISSING_WEEKS[n] = 0;
        } else {
            state.MISSING_WEEKS[n] = (state.MISSING_WEEKS[n] || 0) + 1;
        }
    });

    state.aiState.generation += 1;
    state.aiState.fitnessScore += 1.2;

    saveGlobalState();

    if (typeof recalculateGroups === 'function') recalculateGroups();
    if (typeof invalidateRecommendationRuntimeCaches === 'function') {
        invalidateRecommendationRuntimeCaches();
    } else if (typeof window !== 'undefined' && typeof window.invalidateRecommendationRuntimeCaches === 'function') {
        window.invalidateRecommendationRuntimeCaches();
    } else {
        state.localComboCache = {};
        state.extraPackCache = {};
        state.ar3bPortfolioCache = {};
    }
    if (typeof renderLatestDrawBanner === 'function') renderLatestDrawBanner();
    
    if (typeof computeAbsoluteTop10Combinations === 'function') {
        const newRound = drawObj.drwNo + 1;
        state.fixedTop5Combinations_v3 = computeAbsoluteTop10Combinations(false, newRound, 'v3');
        state.fixedTop5Combinations_v4 = computeAbsoluteTop10Combinations(false, newRound, 'v4');
        state.extraPacks = []; // Reset extra packs when new draw comes in (new round)
        state.fixedTop5Combinations = state.fixedTop5Combinations_v4; // Default to V4.0
    }
    saveGlobalState();

    if (typeof renderTop5Combinations === 'function') renderTop5Combinations(true);

    const tabVerifyEl2 = document.getElementById('tab-verify-evolution'); 
    if (tabVerifyEl2 && tabVerifyEl2.classList.contains('active')) {
        if (typeof renderVerificationTab === 'function') renderVerificationTab();
    }
    const tabSimEl = document.getElementById('tab-simulation'); 
    if (tabSimEl && tabSimEl.classList.contains('active')) {
        if (typeof renderSimulationTab === 'function') renderSimulationTab();
    }
    const tabDashEl = document.getElementById('tab-dashboard'); 
    if (tabDashEl && tabDashEl.classList.contains('active')) {
        if (typeof renderDashboardCharts === 'function') renderDashboardCharts();
    }
}
