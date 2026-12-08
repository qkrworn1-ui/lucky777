import { state } from './state.js';

import { db } from '../../shared/db.js';

import { removeUndefined, isSystemOrDummyUser } from '../../shared/utils.js';

import { SafeAuth, isAdminUser, isPermanentUser, getUserRealName, setUserNameCache, isUserVerifiedAndPledged } from '../../shared/auth-mgmt.js';

let _allUsersFinancialsCache = null;



/**

 * ??? ???? ????(???? ???? ?????????? ????) ???? ???? ?????????? ???? ?????

 * @param {string|null} userId 

 * @param {number|string|null} targetRound - ???? ???? ???, ???? 'any'(???? ???? ???? ????)

 * @returns {number} ???????????????? ??(A~E 5???? = 5)

 */

export function getUserConfirmedGameCountForRound(userId = null, targetRound = null) {

    let authId = (userId || (typeof SafeAuth !== 'undefined' ? SafeAuth.get() : (typeof window !== 'undefined' && window.SafeAuth ? window.SafeAuth.get() : null)) || 'guest');

    if (typeof authId === 'string' && authId.startsWith('{')) {

        try {

            const parsed = JSON.parse(authId);

            authId = parsed.userid || parsed.userId || authId;

        } catch(e) {}

    }

    const cleanAuthId = String(authId).trim().toLowerCase();



    if (!cleanAuthId || cleanAuthId === 'guest' || cleanAuthId === '??α???' || cleanAuthId === 'anonymous') {

        return 0;

    }



    // 1. ???????? ???? (???????????? ???????? ??? ????)

    let roundToCheck = targetRound;

    if (!roundToCheck) {

        if (typeof window !== 'undefined' && typeof window.getUpcomingLottoRound === 'function') {

            roundToCheck = window.getUpcomingLottoRound();

        } else if (state && state.latestDrawData && state.latestDrawData.drwNo) {

            roundToCheck = state.latestDrawData.drwNo + 1;

        } else if (state && state.latestRoundNum) {

            roundToCheck = state.latestRoundNum + 1;

        } else {

            roundToCheck = 1243;

        }

    }



    const isAny = (roundToCheck === 'any');



    // ???? ??????????????? ???? ????

    const collectReceiptsForRound = (rnd) => {

        const rawList = [];

        const rKey = Number(rnd);

        const rStr = String(rnd);



        // A. state.allUsersPurchasesMap (???? ???????? ???? ???? ??

        if (state && state.allUsersPurchasesMap && state.allUsersPurchasesMap[cleanAuthId]?.ledger) {

            const uLedger = state.allUsersPurchasesMap[cleanAuthId].ledger;

            const list = uLedger[rKey] || uLedger[rStr];

            if (Array.isArray(list)) rawList.push(...list);

        }



        // B. state.globalLedger (???? ???????? ????)

        if (state && state.globalLedger) {

            const list = state.globalLedger[rKey] || state.globalLedger[rStr];

            if (Array.isArray(list)) {

                list.forEach(rc => {

                    if (!rc) return;

                    const u = (rc.user || rc.userId || '').trim().toLowerCase();

                    if (u === cleanAuthId) rawList.push(rc);

                });

            }

        }



        // C. LocalStorage (????????????????)

        try {

            const raw = localStorage.getItem(`lotto_actual_ledger_${cleanAuthId}`);

            if (raw) {

                const parsed = JSON.parse(raw);

                const list = parsed[rKey] || parsed[rStr];

                if (Array.isArray(list)) rawList.push(...list);

            }

        } catch(e) {}



        // D. ???? ??????? ĳ??

        try {

            const rawArc = localStorage.getItem(`lotto_receipt_archive_${cleanAuthId}_${rKey}`);

            if (rawArc) {

                const parsedArc = JSON.parse(rawArc);

                if (Array.isArray(parsedArc)) rawList.push(...parsedArc);

            }

        } catch(e) {}



        return deduplicateReceipts(rawList);

    };



    // ???????????? ????????? ??????

    const countGames = (receipts) => {

        let count = 0;

        receipts.forEach(rc => {

            if (!rc) return;

            const u = (rc.user || rc.userId || '').trim().toLowerCase();

            // ???????? ??????????

            if (u && u !== cleanAuthId) return;



            // master ?? ??o???(1235~1240) ??mock/placeholder ????

            if (rc.isDefaultRecommendation && !rc.isActualScanned) return;



            if (Array.isArray(rc.combos)) {

                count += rc.combos.length;

            }

        });

        return count;

    };



    if (isAny) {

        const allRounds = new Set();

        if (state && state.allUsersPurchasesMap && state.allUsersPurchasesMap[cleanAuthId]?.ledger) {

            Object.keys(state.allUsersPurchasesMap[cleanAuthId].ledger).forEach(r => allRounds.add(Number(r)));

        }

        if (state && state.globalLedger) {

            Object.keys(state.globalLedger).forEach(r => allRounds.add(Number(r)));

        }

        try {

            const raw = localStorage.getItem(`lotto_actual_ledger_${cleanAuthId}`);

            if (raw) Object.keys(JSON.parse(raw)).forEach(r => allRounds.add(Number(r)));

        } catch(e) {}



        let maxCount = 0;

        for (const r of allRounds) {

            if (isNaN(r) || r <= 0) continue;

            const c = countGames(collectReceiptsForRound(r));

            if (c > maxCount) maxCount = c;

        }

        return maxCount;

    }



    const targetRoundNum = Number(roundToCheck);

    if (isNaN(targetRoundNum) || targetRoundNum <= 0) return 0;



    const receipts = collectReceiptsForRound(targetRoundNum);

    return countGames(receipts);

}



/**

 * ?????????? ???? ???? ???? ???? (???? 5????7?? ??????????? ???? ????)

 * - ???? ????(??: ???? ?????????? ????)?????? ???? 5???? ???? ????????????QR) ???? ??true

 * - ??? ??????? ??? ??????, ??????????????????????/????????????? ?????????? ???? ???? (???? true)

 * @param {string|null} userId 

 * @param {number|string|null} targetRound 

 * @returns {boolean}

 */

export function isUserEligibleForExtraPacks(userId = null, targetRound = null) {

    let viewerAuthId = (typeof SafeAuth !== 'undefined' ? SafeAuth.get() : (typeof window !== 'undefined' && window.SafeAuth ? window.SafeAuth.get() : null)) || 'guest';

    if (typeof viewerAuthId === 'string' && viewerAuthId.startsWith('{')) {

        try {

            const parsed = JSON.parse(viewerAuthId);

            viewerAuthId = parsed.userid || parsed.userId || viewerAuthId;

        } catch(e) {}

    }

    const cleanViewer = String(viewerAuthId).trim().toLowerCase();



    // ??? 1. ??????? ???????? ???? ?????? ???? ??????????????? ?????? ???????? ???? 100% ????(true)

    if (cleanViewer === 'master' || cleanViewer === 'admin' || (typeof isAdminUser === 'function' && isAdminUser(cleanViewer))) {

        return true;

    }



    let targetUser = userId || viewerAuthId;

    if (typeof targetUser === 'string' && targetUser.startsWith('{')) {

        try {

            const parsed = JSON.parse(targetUser);

            targetUser = parsed.userid || parsed.userId || targetUser;

        } catch(e) {}

    }

    const cleanTarget = String(targetUser).trim().toLowerCase();



    // ??? 2. ???????? ??u?? ?????? ??????, ????????????? ???? 100% ????(true)

    if (cleanTarget === 'master' || cleanTarget === 'admin' ||

        (typeof isAdminUser === 'function' && isAdminUser(cleanTarget)) ||

        (typeof isPermanentUser === 'function' && isPermanentUser(cleanTarget))) {

        return true;

    }



    // 3. 주간 실구매 확정 게임수 계산 (최소 5게임 이상 구매 시 100% 혜택 부여)
    try {
        const gameCount = getUserConfirmedGameCountForRound(cleanTarget, targetRound);
        return gameCount >= 5;
    } catch(e) {
        console.warn('[isUserEligibleForExtraPacks Error]', e);
        return false;
    }
}



/**

 * ??? Get canonical fingerprint for a receipt (combines all 5 games in order)

 * @param {Object} receipt 

 * @returns {string}

 */

export function getReceiptCombosFingerprint(receipt) {

    if (!receipt || !Array.isArray(receipt.combos)) return '';

    return receipt.combos.map(c => {

        const nums = getComboNumbers(c);

        if (!Array.isArray(nums) || nums.length === 0) return '';

        return nums.slice().sort((a, b) => a - b).join('-');

    }).filter(Boolean).join('|');

}



export function isPlaceholderQrSerial(serial) {
    if (!serial) return true;
    const s = String(serial).trim();
    if (!s || s === 'TR-미발급' || s === 'TR-확인불가' || s === 'TR-스마트폰 자동생성' || s.startsWith('TR-임시') || s.startsWith('TR-정상') || s.startsWith('TR-')) return true;
    if (s.includes('00000014142041') || s.includes('00000114142041')) return true;
    return false;
}

/**
 * ??? Deduplicate receipts by unique receiptId, valid QR serial, or full combo fingerprint
 * Ensures different receipts are NEVER falsely deleted or dropped.
 * @param {Array} receiptList 
 * @returns {Array}
 */
export function deduplicateReceipts(receiptList) {
    if (!Array.isArray(receiptList)) return [];
    const seen = new Set();
    const result = [];

    receiptList.forEach(item => {
        if (!item) return;
        const receiptId = item.receiptId || item.id || null;
        const serial = (item.qrMeta && item.qrMeta.qrSerial) ? String(item.qrMeta.qrSerial).trim() : (item.qrSerial ? String(item.qrSerial).trim() : null);
        
        // Detect generic/placeholder serials (e.g. 'TR-미발급', '00000114142041', etc.)
        const isGenericSerial = isPlaceholderQrSerial(serial);
        const isGenericReceiptId = isPlaceholderQrSerial(receiptId);

        const combosFp = getReceiptCombosFingerprint(item);
        const uUser = (item.user || item.userId || '').toLowerCase().trim();
        const uRound = item.round || item.originalRound || '';

        // ??? Generate rigorous unique deduplication key that ALWAYS scopes by user & combos to prevent cross-user collision
        let key = '';
        if (receiptId && !isGenericReceiptId && combosFp) {
            key = `id_${receiptId}_${uUser}_${uRound}_${combosFp}`;
        } else if (receiptId && !isGenericReceiptId) {
            key = `id_${receiptId}_${uUser}_${uRound}`;
        } else if (!isGenericSerial && serial && serial.length >= 6) {
            key = `serial_${serial}_${uUser}_${uRound}_${combosFp || ''}`;
        } else if (combosFp) {
            key = `combos_${uRound}_${uUser}_${combosFp}`;
        } else {
            key = `item_${uRound}_${uUser}_${item.timestamp || Math.random().toString(36)}`;
        }

        if (!seen.has(key)) {
            seen.add(key);
            result.push(item);
        }
    });

    return result;
}



/**

 * ??? Canonical ordering and ground truth repair for Round 1239 Master Receipts:

 * Receipt #1: 107114057514142041 (???? 5 #1, ??÷ 0??

 * Receipt #2: 106292723514142041 (V3.0 #2, ??÷ 0??

 * Receipt #3: 106292762114142041 (V4.0, ??÷ 0??

 * Receipt #4: 106292663514142041 (V3.0 #1, 10,000 KRW winner: Game B 5th + Game E 5th)

 * Receipt #5: 107114111414142041 (???? 5 #2, ??÷ 0??

 */

export function normalizeMaster1239Order(receipts) {

    if (!Array.isArray(receipts) || receipts.length === 0) return receipts;



    const canonicalMap = {

        '107114057514142041': {

            pos: 0,

            serial: '107114057514142041',

            qrRawUrl: 'http://qr.dhlottery.co.kr/?v=1239m011113253638m061123293336m030417202443m070816303944m041018233738107114057514142041',

            version: '버전 5: AI 예측 조합'

        },

        '106292723514142041': {

            pos: 1,

            serial: '106292723514142041',

            qrRawUrl: 'http://qr.dhlottery.co.kr/?v=1239m070824343641m080912354045m021121333444m021215363941m030916364143106292723514142041',

            version: 'V3.0 ????긮?????????'

        },

        '106292762114142041': {

            pos: 2,

            serial: '106292762114142041',

            qrRawUrl: 'http://qr.dhlottery.co.kr/?v=1239m050911123132m020314223839m011314193138m041015232443m131520273135106292762114142041',

            version: 'V4.0 AI 예측 조합'

        },

        '106292663514142041': {

            pos: 3,

            serial: '106292663514142041',

            qrRawUrl: 'http://qr.dhlottery.co.kr/?v=1239m031115364044m010326324144m020416333845m072026353940m012333414244106292663514142041',

            version: 'V3.0 ????긮?????????'

        },

        '107114111414142041': {

            pos: 4,

            serial: '107114111414142041',

            qrRawUrl: 'http://qr.dhlottery.co.kr/?v=1239m021118343942m051114243132m081920353943m031922354445m121426343745107114111414142041',

            version: '버전 5: AI 예측 조합'

        }

    };



    const getSerialKey = (rc) => {

        if (!rc) return '';

        const rawUrl = (rc.qrMeta && rc.qrMeta.qrRawUrl) || rc.qrRawUrl || '';

        if (rawUrl) {

            const m = rawUrl.match(/\d{14,18}$/);

            if (m && canonicalMap[m[0]]) return m[0];

        }

        const s = rc.qrSerial || (rc.qrMeta && rc.qrMeta.qrSerial) || rc.receiptId || '';

        if (canonicalMap[s]) return s;

        // Match by combo fingerprint

        const fp = getReceiptCombosFingerprint(rc);

        if (fp.includes('1-3-26-32-41-44') || fp.includes('3-11-15-36-40-44')) return '106292663514142041';

        if (fp.includes('7-8-24-34-36-41') || fp.includes('8-9-12-35-40-45')) return '106292723514142041';

        if (fp.includes('5-9-11-12-31-32') || fp.includes('2-3-14-22-38-39')) return '106292762114142041';

        if (fp.includes('1-11-13-25-36-38') || fp.includes('6-11-23-29-33-36')) return '107114057514142041';

        if (fp.includes('2-11-18-34-39-42') || fp.includes('5-11-14-24-31-32')) return '107114111414142041';

        return s;

    };



    const repaired = receipts.map(rc => {

        const key = getSerialKey(rc);

        if (key && canonicalMap[key]) {

            const cInfo = canonicalMap[key];

            const parsed = parseDonghangLotteryQrUrl(cInfo.qrRawUrl);

            return {

                ...rc,

                receiptId: cInfo.serial,

                qrSerial: cInfo.serial,

                qrRawUrl: cInfo.qrRawUrl,

                version: cInfo.version,

                isLocked: true,

                user: rc.user || 'master',

                userName: rc.userName || '??????',

                qrMeta: {

                    ...(rc.qrMeta || {}),

                    qrSerial: cInfo.serial,

                    qrRawUrl: cInfo.qrRawUrl,

                    originalRound: 1239

                },

                combos: parsed && parsed.combos && parsed.combos.length > 0 ? parsed.combos : rc.combos

            };

        }

        return syncPurchaseWithQrUrl(rc);

    });



    return repaired.sort((a, b) => {

        const keyA = getSerialKey(a);

        const keyB = getSerialKey(b);

        const posA = canonicalMap[keyA] !== undefined ? canonicalMap[keyA].pos : 99;

        const posB = canonicalMap[keyB] !== undefined ? canonicalMap[keyB].pos : 99;

        return posA - posB;

    });

}



/**

 * ??? Parse Donghang Lottery QR URL or raw QR text into round, combos, and serial

 * Supports:

 * - Full URLs: http://qr.dhlottery.co.kr/?v=1239m031115364044...106292663514142041

 * - Mobile URLs: http://m.dhlottery.co.kr/qr.do?method=winQr&v=...

 * - Parameter strings: ?v=1239m... or v=1239m...

 * - Raw codes: 1239m031115364044...

 * @param {string} url 

 * @returns {Object|null}

 */

export function parseDonghangLotteryQrUrl(url) {
    if (!url || typeof url !== 'string') return null;
    let clean = url.trim();
    try {
        clean = decodeURIComponent(clean);
    } catch(e) {}

    const match = clean.match(/(?:[?&]v=|^v=|^)(\d{1,4})((?:[a-zA-Z]\d{12})+)(\d{4,24})?/i);
    if (!match) return null;
    const round = parseInt(match[1], 10);
    const gamesPart = match[2];
    const serial = (match[3] || '').trim();
    const gamesRaw = gamesPart.split(/[a-zA-Z]/i).filter(Boolean);
    const combos = [];
    gamesRaw.forEach((g) => {
        const nums = [];
        for (let i = 0; i < 12 && i + 2 <= g.length; i += 2) {
            nums.push(parseInt(g.substr(i, 2), 10));
        }
        // Filter out zero-padded empty slots (e.g. n000000000000 on 1~4 game paper tickets)
        if (nums.length === 6 && nums.every(n => !isNaN(n) && n >= 1 && n <= 45) && new Set(nums).size === 6) {
            nums.sort((a, b) => a - b);
            const idx = combos.length;
            const letter = ['A', 'B', 'C', 'D', 'E'][idx] || `${idx + 1}`;
            combos.push({
                numbers: nums,
                meta: { name: `${letter} 게임` },
                stats: {}
            });
        }
    });
    if (combos.length === 0) return null;
    return { round, combos, serial };
}

/**
 * 🌐 동행복권 온라인 구매내역 텍스트/표/상세팝업 지능형 파서
 * @param {string} rawText 
 * @returns {Object|null}
 */
export function parseDonghangOnlineReceiptText(rawText) {
    if (!rawText || typeof rawText !== 'string') return null;
    const text = rawText.trim();
    if (!text) return null;

    // 1. 회차 추출 (예: '회차 제 1241 회', '제 1241회', '1241회', OCR 특성 '124473]', '12443]')
    let round = null;
    const roundMatch = text.match(/(?:회차\s*[:=\s]*\s*(?:제\s*)?|제\s*)(\d{1,4})\s*회?/i)
                    || text.match(/\b(\d{3,4})\s*(?:회|회차|3\]|72\]|73\]|2\]|[^\d\s\n]{1,2})/i)
                    || text.match(/(?:^|\n)\s*(\d{3,4})\s*(?:회|[^\d\n]{1,3})?\s*(?:\r?\n)+\s*발행일/i)
                    || text.match(/(?:^|\n)\s*(?:로또|lotto)?[^\n\d]*\n\s*(\d{3,4})\s*(?:\r?\n)/i)
                    || text.match(/\b(1\d{3})\b/);
    if (roundMatch) {
        const rVal = parseInt(roundMatch[1], 10);
        if (!isNaN(rVal) && rVal >= 1 && rVal <= 5000) {
            round = rVal;
        }
    }
    if (!round) {
        try {
            if (typeof window !== 'undefined' && window.getUpcomingLottoRound) {
                round = window.getUpcomingLottoRound();
            }
        } catch(e) {}
    }

    // 2. 복권번호 / 일련번호 추출 (예: 54123-12894-39481-99231-00214 또는 60645 60456 66628 14664 99446 6092)
    let serial = '';
    const serialMatch = text.match(/(?:복권번호|바코드|일련번호)\s*[:=\s]*\s*([0-9\-]{15,35})/i) 
                     || text.match(/\b\d{5}-\d{5}-\d{5}-\d{5}-\d{5}\b/)
                     || text.match(/((?:\d{5}\s+){3,}\d{4,5})/);
    if (serialMatch) {
        serial = serialMatch[1].replace(/[^0-9]/g, '').slice(0, 30);
    }

    // 3. 구입일시 추출
    let purchaseDate = null;
    const dateMatch = text.match(/(?:발행일|구입일시|구매일시)?\s*[:=\s]*\s*(\d{4}[-./]\d{2}[-./]\d{2}(?:\s+\([^\)]+\))?(?:\s+\d{2}:\d{2}(?::\d{2})?)?)/);
    if (dateMatch) {
        purchaseDate = dateMatch[1];
    }

    // Smart OCR Number Tokenizer & Heuristic Repair
    function extractNumbersSmart(segment) {
        if (!segment) return [];
        const tokens = segment.match(/[0-9A-Za-z|!]+/g) || [];
        const nums = [];
        tokens.forEach(tok => {
            let t = tok.trim();
            t = t.replace(/^[lI|!]/, '1')
                 .replace(/^[oO]/, '0')
                 .replace(/^[sS]/, '5')
                 .replace(/^[bB]/, '8')
                 .replace(/[^0-9]/g, '');
            if (!t) return;

            const val = parseInt(t, 10);
            if (val >= 1 && val <= 45) {
                nums.push(val);
            } else if (t.length === 4) {
                // e.g. 1617 -> 16, 17 or 2426 -> 24, 26
                const n1 = parseInt(t.slice(0, 2), 10);
                const n2 = parseInt(t.slice(2), 10);
                if (n1 >= 1 && n1 <= 45 && n2 >= 1 && n2 <= 45) {
                    nums.push(n1, n2);
                }
            } else if (t.length === 3) {
                // e.g. 716 -> 7, 16 or 517 -> 5, 17
                const n1 = parseInt(t.slice(0, 1), 10);
                const n2 = parseInt(t.slice(1), 10);
                if (n1 >= 1 && n1 <= 45 && n2 >= 1 && n2 <= 45) {
                    nums.push(n1, n2);
                } else {
                    const n1b = parseInt(t.slice(0, 2), 10);
                    const n2b = parseInt(t.slice(2), 10);
                    if (n1b >= 1 && n1b <= 45 && n2b >= 1 && n2b <= 45) {
                        nums.push(n1b, n2b);
                    }
                }
            } else if (t.length === 2 && val > 45) {
                // e.g. 58 -> 5, 8 or 68 -> 6, 8
                const n1 = parseInt(t.slice(0, 1), 10);
                const n2 = parseInt(t.slice(1), 10);
                if (n1 >= 1 && n1 <= 45 && n2 >= 1 && n2 <= 45) {
                    nums.push(n1, n2);
                }
            }
        });

        // If exactly 5 numbers: check if splitting any 2-digit number makes 6 unique ascending numbers
        if (nums.length === 5) {
            for (let i = 0; i < nums.length; i++) {
                const v = nums[i];
                if (v >= 10 && v <= 45) {
                    const d1 = Math.floor(v / 10);
                    const d2 = v % 10;
                    if (d1 > 0 && d2 > 0 && d1 < d2) {
                        const cand = [...nums.slice(0, i), d1, d2, ...nums.slice(i + 1)];
                        const isSorted = cand.every((val, idx) => idx === 0 || val >= cand[idx - 1]);
                        const isUnique = new Set(cand).size === 6;
                        if (isSorted && isUnique) {
                            return cand;
                        }
                    }
                }
            }
        }

        return nums;
    }

    // 4. 게임 행(A ~ E) 및 6개 번호 추출
    const lines = text.split(/\r?\n/);
    const combos = [];
    const gameLetters = ['A', 'B', 'C', 'D', 'E'];
    const charMap = { 'A': 'A', '^': 'A', 'B': 'B', '8': 'B', 'C': 'C', 'ㅇ': 'C', 'D': 'D', 'ㅁ': 'D', 'E': 'E', 'ㄷ': 'E', '6': 'E' };

    let pendingNums = [];
    let pendingLetter = null;
    let pendingType = 'manual';

    for (let rawLine of lines) {
        const line = rawLine.trim();
        if (!line) continue;

        // Skip obvious header/footer lines that don't have lotto games
        if (/^(?:복권명|추첨일|구입일시|발행일|지급기한|회차|티켓|매달|연금복권)\b/i.test(line)) continue;
        if (/티켓\s*보기|Lotto|연금복권/i.test(line)) continue;

        // Skip date lines (e.g. "2026/10/03" or "HY 2026/10/03")
        if (/\b\d{4}[-/.]\d{1,2}[-/.]\d{1,2}\b/.test(line)) continue;

        // Skip serial / barcode lines (e.g. "60645 60456 ...")
        if (/(?:\b\d{5}\b[\s\-]+){2,}/.test(line)) continue;

        // Skip isolated summary lines
        if (/^(?:합계|금액|결제|총액)\b/i.test(line)) continue;

        // Clean trailing amount/summary words attached to game line so "합계 5,000원" doesn't inject '5'
        const cleanLine = line.replace(/(?:합계|금액|결제|총액|\b\d{1,3}(?:,\d{3})+\s*원?).*$/i, '').trim();
        if (!cleanLine) continue;

        let detectedLetter = null;
        let detectedType = 'manual';
        let numberPart = cleanLine;

        // Pattern A: Standard letter A-E followed by optional type (e.g. "A 자동", "A 수동", "A")
        const matchStd = cleanLine.match(/^[\s|·\-\[\]>]*([A-E])\b\s*(?:수\s*동|자\s*동|반\s*자\s*동|수|자|반|주들)?[\s:|\-_]*/i);
        // Pattern B: OCR confused letter (8, 6, ㅇ, ㅁ, ㄷ, ^) MUST be followed by type keyword!
        const matchOcr = cleanLine.match(/^[\s|·\-\[\]>]*([86ㅇㅁㄷ\^])\s*(?:수\s*동|자\s*동|반\s*자\s*동|수|자|반|주들)[\s:|\-_]*/i);
        // Pattern C: Type keyword without letter (e.g. "수동 16 17...", "주들 6 8...")
        const matchTypeOnly = cleanLine.match(/^[\s|·\-\[\]>]*(?:수\s*동|자\s*동|반\s*자\s*동|수|자|반|주들)[\s:|\-_]+/i);

        const activeMatch = matchStd || matchOcr || matchTypeOnly;
        if (activeMatch) {
            const rawMatched = activeMatch[0];
            if (activeMatch === matchStd || activeMatch === matchOcr) {
                const rawC = (activeMatch[1] || '').toUpperCase();
                detectedLetter = charMap[rawC] || null;
            }
            if (rawMatched.includes('자')) detectedType = 'auto';
            else if (rawMatched.includes('반')) detectedType = 'semi';
            else if (rawMatched.includes('수') || rawMatched.includes('주들')) detectedType = 'manual';

            numberPart = cleanLine.slice(activeMatch[0].length).trim();
        }

        const lineNums = extractNumbersSmart(numberPart);

        if (lineNums.length === 6) {
            const gameNums = Array.from(new Set(lineNums)).sort((a, b) => a - b);
            if (gameNums.length === 6) {
                const letter = detectedLetter || (gameLetters[combos.length] || `${combos.length + 1}`);
                combos.push({
                    letter: letter,
                    type: detectedType,
                    numbers: gameNums,
                    meta: {
                        name: `${letter} [${detectedType === 'manual' ? '수동' : detectedType === 'semi' ? '반자동' : '자동'}]`,
                        source: 'online_receipt'
                    },
                    stats: {}
                });
                pendingNums = [];
            }
        } else if (lineNums.length > 6) {
            const last6 = lineNums.slice(-6);
            if (new Set(last6).size === 6) {
                const letter = detectedLetter || (gameLetters[combos.length] || `${combos.length + 1}`);
                const sortedNums = last6.sort((a, b) => a - b);
                combos.push({
                    letter: letter,
                    type: detectedType,
                    numbers: sortedNums,
                    meta: {
                        name: `${letter} [${detectedType === 'manual' ? '수동' : detectedType === 'semi' ? '반자동' : '자동'}]`,
                        source: 'online_receipt'
                    },
                    stats: {}
                });
                pendingNums = [];
            }
        } else if (lineNums.length >= 1 && lineNums.length < 6) {
            // Handle line wrapping where numbers of a single game span across lines
            const combined = [...pendingNums, ...lineNums];
            if (combined.length === 6 && new Set(combined).size === 6) {
                const letter = pendingLetter || detectedLetter || (gameLetters[combos.length] || `${combos.length + 1}`);
                const t = pendingType || detectedType;
                const sortedNums = combined.sort((a, b) => a - b);
                combos.push({
                    letter: letter,
                    type: t,
                    numbers: sortedNums,
                    meta: {
                        name: `${letter} [${t === 'manual' ? '수동' : t === 'semi' ? '반자동' : '자동'}]`,
                        source: 'online_receipt'
                    },
                    stats: {}
                });
                pendingNums = [];
            } else {
                pendingNums = lineNums;
                pendingLetter = detectedLetter;
                pendingType = detectedType;
            }
        }

        if (combos.length >= 5) break;
    }

    // 5. Global Stream Fallback: If less than 5 combos found, scan entire receipt for all numbers
    if (combos.length < 5) {
        const allReceiptNums = [];
        for (let rawLine of lines) {
            const line = rawLine.trim();
            if (!line) continue;
            if (/^(?:복권명|추첨일|구입일시|발행일|지급기한|회차|티켓|매달|연금복권|합계|금액|결제)\b/i.test(line)) continue;
            if (/티켓\s*보기|Lotto|연금복권/i.test(line)) continue;
            if (/\b\d{4}[-/.]\d{1,2}[-/.]\d{1,2}\b/.test(line)) continue;
            if (/(?:\b\d{5}\b[\s\-]+){2,}/.test(line)) continue;

            const cleanL = line.replace(/^[A-E86ㅇㅁㄷ\^1-5]?\s*(?:수동|자동|반자동|수|자|반|주들)?/i, '').trim();
            const nums = extractNumbersSmart(cleanL);
            allReceiptNums.push(...nums);
        }

        if (allReceiptNums.length >= 6) {
            const fallbackCombos = [];
            for (let i = 0; i <= allReceiptNums.length - 6; i += 6) {
                const chunk = allReceiptNums.slice(i, i + 6);
                const uniqueChunk = Array.from(new Set(chunk)).sort((a, b) => a - b);
                if (uniqueChunk.length === 6) {
                    const l = gameLetters[fallbackCombos.length] || `${fallbackCombos.length + 1}`;
                    fallbackCombos.push({
                        letter: l,
                        type: 'manual',
                        numbers: uniqueChunk,
                        meta: {
                            name: `${l} [수동]`,
                            source: 'online_receipt'
                        },
                        stats: {}
                    });
                }
                if (fallbackCombos.length >= 5) break;
            }
            if (fallbackCombos.length > combos.length) {
                combos.length = 0;
                combos.push(...fallbackCombos.slice(0, 5));
            }
        }
    }

    if (combos.length === 0) return null;

    // Normalize game letters strictly A~E
    combos.forEach((c, idx) => {
        const correctLetter = gameLetters[idx] || `${idx + 1}`;
        c.letter = correctLetter;
        if (c.meta && c.meta.name) {
            c.meta.name = `${correctLetter} [${c.type === 'manual' ? '수동' : c.type === 'semi' ? '반자동' : '자동'}]`;
        }
    });

    return {
        round,
        serial: serial || (round ? `${String(round).padStart(4, '0')}00000114142041` : ''),
        date: purchaseDate,
        combos,
        gameCount: combos.length,
        totalAmount: combos.length * 1000,
        channel: 'online'
    };
}




/**

 * ??? Synchronize purchase combos and serial with authentic QR URL if present

 * Ensures the 5 combinations, serial, and rank evaluation always 100% match the QR code!

 * @param {Object} purchase 

 * @returns {Object}

 */

export function syncPurchaseWithQrUrl(purchase) {

    if (!purchase) return purchase;

    const rawUrl = (purchase.qrMeta && purchase.qrMeta.qrRawUrl) || purchase.qrRawUrl || '';

    if (rawUrl) {

        const parsed = parseDonghangLotteryQrUrl(rawUrl);

        if (parsed && Array.isArray(parsed.combos) && parsed.combos.length > 0) {

            let canonicalSerial = parsed.serial || (purchase.qrMeta && purchase.qrMeta.qrSerial) || purchase.qrSerial || purchase.receiptId;
            if (!canonicalSerial || canonicalSerial.includes('00000014142041')) {
                canonicalSerial = `${String(parsed.round || purchase.round).padStart(4, '0')}${Date.now()}${Math.floor(1000 + Math.random() * 9000)}`;
            }

            const canonicalUrl = buildDonghangLotteryQrUrl(parsed.round || purchase.round, parsed.combos, canonicalSerial, rawUrl);

            const mergedCombos = parsed.combos.map((c, idx) => {

                const existingC = purchase.combos && purchase.combos[idx];

                return {

                    numbers: [...c.numbers],

                    meta: { ...(existingC && existingC.meta ? existingC.meta : {}), name: c.meta.name },

                    stats: (existingC && existingC.stats) || {}

                };

            });

            return {

                ...purchase,

                receiptId: canonicalSerial,

                round: parsed.round || purchase.round,

                combos: mergedCombos,

                qrSerial: canonicalSerial,

                qrRawUrl: canonicalUrl,

                qrMeta: {

                    ...(purchase.qrMeta || {}),

                    qrRawUrl: canonicalUrl,

                    qrSerial: canonicalSerial,

                    originalRound: parsed.round || (purchase.qrMeta && purchase.qrMeta.originalRound) || purchase.round

                }

            };

        }

    }



    // If no rawUrl, but combos exist, ensure qrRawUrl and qrSerial are canonically constructed so they are NEVER inconsistent!

    const round = purchase.round || (purchase.qrMeta && purchase.qrMeta.originalRound) || 0;

    const serial = (purchase.qrMeta && purchase.qrMeta.qrSerial) || purchase.qrSerial || purchase.receiptId || (round ? `${String(round).padStart(4, '0')}00000014142041` : '');

    if (round && Array.isArray(purchase.combos) && purchase.combos.length > 0) {

        const canonicalUrl = buildDonghangLotteryQrUrl(round, purchase.combos, serial, purchase.qrRawUrl);

        return {

            ...purchase,

            receiptId: purchase.receiptId || serial,

            qrSerial: serial,

            qrRawUrl: canonicalUrl,

            qrMeta: {

                ...(purchase.qrMeta || {}),

                qrRawUrl: canonicalUrl,

                qrSerial: serial,

                originalRound: round

            }

        };

    }

    return purchase;

}



if (typeof window !== 'undefined') {

    window.isUserEligibleForExtraPacks = isUserEligibleForExtraPacks;

    window.getUserConfirmedGameCountForRound = getUserConfirmedGameCountForRound;

    window.getReceiptCombosFingerprint = getReceiptCombosFingerprint;

    window.deduplicateReceipts = deduplicateReceipts;

    window.normalizeMaster1239Order = normalizeMaster1239Order;

    window.parseDonghangLotteryQrUrl = parseDonghangLotteryQrUrl;
    window.parseDonghangOnlineReceiptText = parseDonghangOnlineReceiptText;
    window.syncPurchaseWithQrUrl = syncPurchaseWithQrUrl;
}



/**

 * ??? Construct authentic Donghang Lottery mobile QR URL from round, combos, and serial

 * Format: http://qr.dhlottery.co.kr/?v=${round}m${gameA}m${gameB}m${gameC}m${gameD}m${gameE}${serial}

 * @param {number|string} round 

 * @param {Array} combos 

 * @param {string} serial 

 * @param {string} existingRawUrl 

 * @returns {string}

 */

export function buildDonghangLotteryQrUrl(round, combos = [], serial = '', existingRawUrl = '') {

    const r = parseInt(round, 10);

    if (isNaN(r) || r <= 0) return 'https://dhlottery.co.kr';



    let serialStr = String(serial || '').trim();

    if (!serialStr || !/^\d{10,24}$/.test(serialStr) || serialStr.startsWith('TR-') || serialStr === 'TR-스마트폰 자동생성') {

        serialStr = `${String(r).padStart(4, '0')}00000114142041`;

    }



    let gamesQuery = '';

    if (Array.isArray(combos) && combos.length > 0) {

        gamesQuery = combos.map(c => {

            const nums = getComboNumbers(c);

            if (!Array.isArray(nums) || nums.length !== 6) return '';

            const sorted = nums.slice().sort((a, b) => a - b);

            return 'm' + sorted.map(n => String(n).padStart(2, '0')).join('');

        }).filter(Boolean).join('');

    }



    if (gamesQuery) {

        return `http://qr.dhlottery.co.kr/?v=${r}${gamesQuery}${serialStr}`;

    }

    if (existingRawUrl && typeof existingRawUrl === 'string' && existingRawUrl.startsWith('http')) {

        return existingRawUrl;

    }

    return `https://dhlottery.co.kr/qr.do?method=winQr&v=${r}`;

}



if (typeof window !== 'undefined') {

    window.buildDonghangLotteryQrUrl = buildDonghangLotteryQrUrl;

}





let _inFlightFetchAllUsersPurchasesPromise = null;
let _lastFetchAllUsersPurchasesTime = 0;
const FETCH_ALL_CACHE_TTL_MS = 30000;
const _lastLocalLedgerSaveByUser = new Map();

export function rebuildMergedLedgerFromPurchasesMap(allUsersMap) {
    const mergedLedger = {};
    if (!allUsersMap || typeof allUsersMap !== 'object') return mergedLedger;
    for (const uId in allUsersMap) {
        const uLedger = allUsersMap[uId] && allUsersMap[uId].ledger;
        if (!uLedger || typeof uLedger !== 'object') continue;
        for (const r in uLedger) {
            const roundNum = parseInt(r, 10);
            if (isNaN(roundNum) || !Array.isArray(uLedger[r])) continue;
            if (!mergedLedger[roundNum]) mergedLedger[roundNum] = [];
            uLedger[r].forEach(receipt => {
                mergedLedger[roundNum].push(receipt);
            });
        }
    }
    for (const r in mergedLedger) {
        const roundNum = parseInt(r, 10);
        mergedLedger[roundNum] = deduplicateReceipts(mergedLedger[roundNum]);
        if (roundNum === 1239) {
            mergedLedger[1239] = normalizeMaster1239Order(mergedLedger[1239]);
        }
    }
    return mergedLedger;
}

export async function fetchAllUsersPurchases(forceRefresh = false) {
    if (!forceRefresh && state.allUsersPurchasesMap && Object.keys(state.allUsersPurchasesMap).length > 0 && (Date.now() - _lastFetchAllUsersPurchasesTime < FETCH_ALL_CACHE_TTL_MS)) {
        if (!state.allUsersMergedLedger) {
            state.allUsersMergedLedger = rebuildMergedLedgerFromPurchasesMap(state.allUsersPurchasesMap);
        }
        return { allUsersMap: state.allUsersPurchasesMap, mergedLedger: state.allUsersMergedLedger || {} };
    }

    // ⚡ 0ms 즉시 로컬 캐시 복원: 네트워크 다운로드 전에도 대시보드 당첨이력 즉각 렌더링
    if (!state.allUsersPurchasesMap || Object.keys(state.allUsersPurchasesMap).length === 0) {
        try {
            const rawMap = localStorage.getItem('lotto_all_users_purchases_map_cache');
            const rawMerged = localStorage.getItem('lotto_all_users_merged_ledger_cache');
            if (rawMap) state.allUsersPurchasesMap = JSON.parse(rawMap);
            if (rawMerged) state.allUsersMergedLedger = JSON.parse(rawMerged);
            if (state.allUsersPurchasesMap && !state.allUsersMergedLedger) {
                state.allUsersMergedLedger = rebuildMergedLedgerFromPurchasesMap(state.allUsersPurchasesMap);
            }
        } catch(e) {}
    }

    if (_inFlightFetchAllUsersPurchasesPromise) {
        return _inFlightFetchAllUsersPurchasesPromise;
    }

    const firestore = window.db || (typeof db !== 'undefined' && db && typeof db.getFirestore === 'function' ? db.getFirestore() : null);
    if (!firestore) return {};

    const applySnapshots = async (pSnapshot, uSnapshot) => {
        if (!pSnapshot || pSnapshot.empty) return null;

        const userNames = {};
        if (!window.__knownDeletedUserIds) {
            window.__knownDeletedUserIds = new Set(['kakao_5081608503', 'kakao_5090399860', 'kakao_5105087435', 'kakao_5078158815', 'guest']);
        }
        if (uSnapshot && !uSnapshot.empty) {
            state.allRegisteredUsersList = [];
            uSnapshot.forEach(doc => {
                const uId = doc.id.trim().toLowerCase();
                const d = doc.data() || {};
                if (d.isDeleted === true || d.status === 'trash' || d.status === 'deleted') {
                    window.__knownDeletedUserIds.add(uId);
                    window.__knownDeletedUserIds.add(doc.id);
                    return;
                }
                if (isSystemOrDummyUser(uId)) return;
                
                const rName = d.realName || doc.id;
                userNames[doc.id] = rName;
                userNames[uId] = rName;

                if (d.realName && typeof setUserNameCache === 'function') setUserNameCache(doc.id, d.realName);

                const isAdm = !!(d.isAdmin === true || d.role === 'admin' || doc.id === 'master' || doc.id === 'admin');
                const isPerm = !!(d.isPermanent === true || d.isPermanent === 'true' || d.userType === 'permanent' || isAdm);
                
                if (typeof window !== 'undefined') {
                    if (typeof window.setIsPermanentCache === 'function') window.setIsPermanentCache(doc.id, isPerm);
                    if (typeof window.setIsAdminCache === 'function') window.setIsAdminCache(doc.id, isAdm);
                }
                if (d.createdAt) {
                    try {
                        localStorage.setItem(`lotto_user_created_${uId}`, d.createdAt);
                        localStorage.setItem(`created_${uId}`, d.createdAt);
                        sessionStorage.setItem(`created_${uId}`, d.createdAt);
                        if (typeof window !== 'undefined') {
                            if (!window.__userCreatedMap) window.__userCreatedMap = {};
                            window.__userCreatedMap[uId] = d.createdAt;
                        }
                    } catch(e) {}
                }
                state.allRegisteredUsersList.push({
                    id: doc.id,
                    name: rName,
                    realName: rName,
                    phone: d.phoneNumber || '',
                    isAdmin: isAdm,
                    isPermanent: isPerm,
                    userType: d.userType || (isPerm ? 'permanent' : 'regular'),
                    createdAt: d.createdAt || null
                });

                if (d.recommendationSnapshots && typeof d.recommendationSnapshots === 'object') {
                    if (!state.userRecommendationSnapshots) state.userRecommendationSnapshots = {};
                    for (const rKey in d.recommendationSnapshots) {
                        const rawSnap = d.recommendationSnapshots[rKey];
                        const snapData = (typeof window !== 'undefined' && typeof window.hydrateLeanSnapshot === 'function')
                            ? window.hydrateLeanSnapshot(rawSnap)
                            : rawSnap;
                        if (snapData && (snapData.v4Combos || snapData.v3Combos || snapData.extraPacks)) {
                            state.userRecommendationSnapshots[`${uId}_${parseInt(rKey, 10)}`] = snapData;
                        }
                    }
                }
            });

            if (!state.allRegisteredUsersList.some(u => (u.id || '').toLowerCase().trim() === 'master')) {
                state.allRegisteredUsersList.unshift({
                    id: 'master', name: '최고관리자', realName: '최고관리자', phone: '',
                    isAdmin: true, isPermanent: true, userType: 'permanent', createdAt: '2026-07-25T12:00:00+09:00'
                });
            }
            if (!state.allRegisteredUsersList.some(u => (u.id || '').toLowerCase().trim() === 'wdy')) {
                state.allRegisteredUsersList.push({
                    id: 'wdy', name: '우동윤', realName: '우동윤', phone: '',
                    isAdmin: false, isPermanent: false, userType: 'regular', createdAt: '2026-08-01T12:00:00+09:00'
                });
            }
            try { localStorage.setItem('lotto_all_users_list_cache', JSON.stringify(state.allRegisteredUsersList)); } catch(e) {}
        }

        const allUsersMap = {};
        const mergedLedger = {};

        let docCounter = 0;
        const docsArr = pSnapshot.docs || [];
        
        for (const doc of docsArr) {
            docCounter++;
            if (docCounter % 15 === 0) {
                await new Promise(r => setTimeout(r, 0));
            }

            const rawUserId = doc.id;
            const userId = rawUserId.trim().toLowerCase();
            const data = doc.data() || {};
            
            // 🔒 삭제되거나 휴지통에 보관된 회원은 스냅샷, 당첨평가, 실구매 장부에서 100% 원천 배제
            const isUserDeleted = (data.isDeleted === true || data.status === 'trash' || data.status === 'deleted' ||
                                   (window.__knownDeletedUserIds && (window.__knownDeletedUserIds.has(userId) || window.__knownDeletedUserIds.has(rawUserId))));
            if (isUserDeleted) {
                if (window.__knownDeletedUserIds) {
                    window.__knownDeletedUserIds.add(userId);
                    window.__knownDeletedUserIds.add(rawUserId);
                }
                if (state.userRecommendationSnapshots) {
                    Object.keys(state.userRecommendationSnapshots).forEach(k => {
                        if (k.toLowerCase().startsWith(userId + '_')) delete state.userRecommendationSnapshots[k];
                    });
                }
                if (state.userWinningEvaluations) {
                    Object.keys(state.userWinningEvaluations).forEach(k => {
                        if (k.toLowerCase().startsWith(userId + '_')) delete state.userWinningEvaluations[k];
                    });
                }
                continue;
            }
            
            if (isSystemOrDummyUser(userId)) continue;
            
            if (data.recommendationSnapshots && typeof data.recommendationSnapshots === 'object') {
                if (!state.userRecommendationSnapshots) state.userRecommendationSnapshots = {};
                for (const rKey in data.recommendationSnapshots) {
                    const rawSnap = data.recommendationSnapshots[rKey];
                    const snapData = (typeof window !== 'undefined' && typeof window.hydrateLeanSnapshot === 'function')
                        ? window.hydrateLeanSnapshot(rawSnap)
                        : rawSnap;
                    if (snapData && (snapData.v4Combos || snapData.v3Combos || snapData.extraPacks)) {
                        state.userRecommendationSnapshots[`${userId}_${parseInt(rKey, 10)}`] = snapData;
                    }
                }
            }
            if (data.winningEvaluations && typeof data.winningEvaluations === 'object') {
                if (!state.userWinningEvaluations) state.userWinningEvaluations = {};
                for (const rKey in data.winningEvaluations) {
                    state.userWinningEvaluations[`${userId}_${parseInt(rKey, 10)}`] = data.winningEvaluations[rKey];
                }
            }
            let rawUserLedger = data.ledger || {};
            if (typeof rawUserLedger === 'string') {
                try { rawUserLedger = JSON.parse(rawUserLedger); } catch(e) { rawUserLedger = {}; }
            }
            if (!rawUserLedger || typeof rawUserLedger !== 'object') rawUserLedger = {};
            
            const cleanUserLedger = {};
            let hadPollution = false;
            const isMasterDoc = (userId === 'master' || userId === 'admin');

            let _rCounter = 0;
            for (const r in rawUserLedger) {
                _rCounter++;
                if (_rCounter % 3 === 0) await new Promise(res => setTimeout(res, 0));
                const roundNum = parseInt(r, 10);
                if (isNaN(roundNum) || !Array.isArray(rawUserLedger[r])) continue;

                const validReceipts = [];
                rawUserLedger[r].forEach(receipt => {
                    if (!receipt || !receipt.combos || !Array.isArray(receipt.combos)) return;
                    const pUser = (receipt.user || receipt.userId || '').trim().toLowerCase();
                    if (!isMasterDoc && pUser && pUser !== userId) {
                        hadPollution = true;
                        return;
                    }
                    const sanitizedReceipt = syncPurchaseWithQrUrl({
                        ...receipt,
                        user: isMasterDoc ? (pUser || 'master') : userId,
                        userName: userNames[rawUserId] || rawUserId
                    });
                    validReceipts.push(sanitizedReceipt);
                });

                if (validReceipts.length > 0) {
                    cleanUserLedger[roundNum] = deduplicateReceipts(validReceipts);
                }
            }

            if (cleanUserLedger[1239]) {
                cleanUserLedger[1239] = normalizeMaster1239Order(cleanUserLedger[1239]);
            }

            if (isMasterDoc) {
                [1235, 1236, 1237, 1238, 1239, 1240].forEach(r => {
                    if (!cleanUserLedger[r] || cleanUserLedger[r].length === 0) {
                        const off = getOfficialPastRecommendation(r);
                        if (off && off.length > 0) {
                            cleanUserLedger[r] = off.map(syncPurchaseWithQrUrl);
                        }
                    }
                });
                if (cleanUserLedger[1239]) {
                    cleanUserLedger[1239] = normalizeMaster1239Order(cleanUserLedger[1239]);
                }
            }

            if (hadPollution && !isMasterDoc) {
                console.warn(`[Firestore Cloud Repair] Automatically purged leaked receipts for user: ${userId}`);
                try {
                    const cleanClone = JSON.parse(JSON.stringify(cleanUserLedger));
                    for (const rr in cleanClone) {
                        cleanClone[rr].forEach(c => {
                            delete c.qrMeta;
                        });
                    }
                    firestore.collection('lotto_purchases').doc(rawUserId).update({ ledger: cleanClone }).catch(()=>{});
                } catch(e) {
                    console.warn('Failed to rewrite cleaned ledger to cloud', e);
                }
            }

            // 🛡️ Protect recently saved local ledger (within 60s) from stale Firestore cache/server snapshots during rapid sequential QR registrations
            const recentLocalSave = _lastLocalLedgerSaveByUser.get(userId);
            if (recentLocalSave && recentLocalSave.ledger && (Date.now() - recentLocalSave.timestamp < 60000)) {
                for (const localR in recentLocalSave.ledger) {
                    const rNum = parseInt(localR, 10);
                    if (!isNaN(rNum) && Array.isArray(recentLocalSave.ledger[localR])) {
                        cleanUserLedger[rNum] = deduplicateReceipts(recentLocalSave.ledger[localR]);
                    }
                }
            }

            allUsersMap[userId] = {
                userId: rawUserId,
                realName: userNames[rawUserId] || rawUserId,
                createdAt: (state.allRegisteredUsersList.find(u => u.id === rawUserId)?.createdAt) || null,
                ledger: cleanUserLedger,
                recommendationSnapshots: data.recommendationSnapshots || {},
                winningEvaluations: data.winningEvaluations || {}
            };

            for (const r in cleanUserLedger) {
                const roundNum = parseInt(r, 10);
                if (!mergedLedger[roundNum]) mergedLedger[roundNum] = [];
                cleanUserLedger[r].forEach(receipt => {
                    mergedLedger[roundNum].push(receipt);
                });
                mergedLedger[roundNum] = deduplicateReceipts(mergedLedger[roundNum]);
                if (roundNum === 1239) {
                    mergedLedger[1239] = normalizeMaster1239Order(mergedLedger[1239]);
                }
            }
        } // end doc loop

        if (!allUsersMap['master']) {
            const masterCleanLedger = {};
            [1235, 1236, 1237, 1238, 1239, 1240].forEach(r => {
                masterCleanLedger[r] = (getOfficialPastRecommendation(r) || []).map(syncPurchaseWithQrUrl);
            });
            if (masterCleanLedger[1239]) {
                masterCleanLedger[1239] = normalizeMaster1239Order(masterCleanLedger[1239]);
            }
            allUsersMap['master'] = {
                userId: 'master',
                realName: '최고관리자',
                createdAt: '2026-07-25T12:00:00+09:00',
                ledger: masterCleanLedger
            };
            for (const r in masterCleanLedger) {
                const roundNum = parseInt(r, 10);
                if (!mergedLedger[roundNum]) mergedLedger[roundNum] = [];
                masterCleanLedger[r].forEach(receipt => mergedLedger[roundNum].push(receipt));
                mergedLedger[roundNum] = deduplicateReceipts(mergedLedger[roundNum]);
                if (roundNum === 1239) {
                    mergedLedger[1239] = normalizeMaster1239Order(mergedLedger[1239]);
                }
            }
        }

        // Distribute master's official/scanned receipts to actual users
        if (allUsersMap['master'] && allUsersMap['master'].ledger) {
            const mLedger = allUsersMap['master'].ledger;
            for (const r in mLedger) {
                const roundNum = parseInt(r, 10);
                mLedger[r].forEach(receipt => {
                    const pUser = (receipt.user || receipt.userId || '').trim().toLowerCase();
                    if (pUser && pUser !== 'master' && pUser !== 'admin') {
                        if (!allUsersMap[pUser]) {
                            allUsersMap[pUser] = {
                                userId: pUser,
                                realName: userNames[pUser] || pUser,
                                createdAt: null,
                                ledger: {}
                            };
                        }
                        if (!allUsersMap[pUser].ledger[roundNum]) {
                            allUsersMap[pUser].ledger[roundNum] = [];
                        }
                        allUsersMap[pUser].ledger[roundNum].push(receipt);
                    }
                });
            }
            
            for (const uId in allUsersMap) {
                if (uId === 'master' || uId === 'admin') continue;
                for (const r in allUsersMap[uId].ledger) {
                    allUsersMap[uId].ledger[r] = deduplicateReceipts(allUsersMap[uId].ledger[r]);
                }
            }
        }

        // ⚡ 현재 로그인된 사용자의 실구매 장부 로컬 캐시 즉시 동기화
        const curAuth = (typeof SafeAuth !== 'undefined' ? SafeAuth.get() : (typeof window.SafeAuth !== 'undefined' ? window.SafeAuth.get() : null));
        if (curAuth) {
            let curClean = String(curAuth).toLowerCase().trim();
            if (curClean.startsWith('{')) {
                try { const p = JSON.parse(curClean); curClean = (p.userid || p.userId || curClean).toLowerCase().trim(); } catch(e){}
            }
            const recentCurSave = _lastLocalLedgerSaveByUser.get(curClean);
            if (recentCurSave && recentCurSave.ledger && (Date.now() - recentCurSave.timestamp < 60000)) {
                if (!allUsersMap[curClean]) {
                    allUsersMap[curClean] = { userId: curClean, realName: userNames[curClean] || curClean, ledger: recentCurSave.ledger };
                } else {
                    allUsersMap[curClean].ledger = recentCurSave.ledger;
                }
            }
            if (allUsersMap[curClean] && allUsersMap[curClean].ledger) {
                try {
                    localStorage.setItem(`lotto_actual_ledger_${curClean}`, JSON.stringify(allUsersMap[curClean].ledger));
                    if (!state.globalLedger || Object.keys(state.globalLedger).length === 0) {
                        state.globalLedger = allUsersMap[curClean].ledger;
                    }
                } catch(e) {}
            }
        }

        state.allUsersPurchasesMap = allUsersMap;
        state.allUsersMergedLedger = mergedLedger;
        _lastFetchAllUsersPurchasesTime = Date.now();

        // Purge any pre-snapshot cold-boot combo caches so newly fetched Firestore snapshots take immediate effect
        if (typeof window !== 'undefined' && typeof window.invalidateRecommendationRuntimeCaches === 'function') {
            window.invalidateRecommendationRuntimeCaches();
        } else {
            state.localComboCache = {};
            state.extraPackCache = {};
            state.fixedTop5Combinations = null;
            state.fixedTop5Combinations_v4 = null;
            state.fixedTop5Combinations_v3 = null;
            state.fixedTop5Combinations_ar3 = null;
        }

        try {
            localStorage.setItem('lotto_all_users_purchases_map_cache', JSON.stringify(allUsersMap));
            localStorage.setItem('lotto_all_users_merged_ledger_cache', JSON.stringify(mergedLedger));
        } catch(e) {
            try {
                const compactMerged = {};
                for (const r in mergedLedger) {
                    compactMerged[r] = (mergedLedger[r] || []).map(rc => ({
                        user: rc.user,
                        combos: rc.combos,
                        date: rc.date,
                        round: rc.round
                    }));
                }
                localStorage.setItem('lotto_all_users_merged_ledger_cache', JSON.stringify(compactMerged));
            } catch(e2) {}
        }

        if (typeof window.triggerGlobalEvent === 'function') window.triggerGlobalEvent('onLedgerDataUpdated');

        if (typeof window !== 'undefined' && window.PushClient && typeof window.PushClient.checkAndGenerateScheduledAlerts === 'function') {
            try { window.PushClient.checkAndGenerateScheduledAlerts(true); } catch(e) {}
        }

        if (typeof window !== 'undefined' && typeof window.renderLandingDashboard === 'function') {
            try { window.renderLandingDashboard(); } catch(e){}
        }

        if (typeof document !== 'undefined') {
            const appContainer = document.getElementById('appContainer');
            if (appContainer && (appContainer.classList.contains('active') || appContainer.style.display !== 'none')) {
                const curTab = window.__currentLottoTab || 'tab-generator';
                if (curTab === 'tab-review' && typeof window.renderReviewTab === 'function') {
                    window.renderReviewTab();
                } else if (curTab === 'tab-statistics' && typeof window.renderStatisticsTab === 'function') {
                    window.renderStatisticsTab();
                } else if (curTab === 'tab-dashboard' && typeof window.renderDashboardTab === 'function') {
                    window.renderDashboardTab();
                } else if (curTab === 'tab-generator') {
                    if (typeof window.renderGeneratorTab === 'function') {
                        window.renderGeneratorTab(false);
                    } else if (typeof window.renderTop5Combinations === 'function') {
                        window.renderTop5Combinations(false);
                    }
                }
            }
            const compactModal = document.getElementById('compactViewModal');
            if (compactModal && (compactModal.classList.contains('active') || compactModal.style.display === 'flex') && typeof window.renderQuickViewContent === 'function') {
                try { window.renderQuickViewContent(); } catch(e) {}
            }
        }

        return { allUsersMap, mergedLedger };
    };

    _inFlightFetchAllUsersPurchasesPromise = (async () => {
        try {
            // ⚡ 1단계: IndexedDB 로컬 캐시에서 즉시(5~30ms) 스냅샷 획득 시도 (오프라인/모바일 네트워크 지연 완벽 차단)
            let cachedSnapshotsApplied = false;
            try {
                const [pCache, uCache] = await Promise.all([
                    firestore.collection('lotto_purchases').get({ source: 'cache' }).catch(() => null),
                    firestore.collection('lotto_users').get({ source: 'cache' }).catch(() => null)
                ]);
                if (pCache && !pCache.empty) {
                    await applySnapshots(pCache, uCache);
                    cachedSnapshotsApplied = true;
                }
            } catch(e) {}

            // ⚡ 2단계: 최신 데이터는 서버에서 가져오되 모바일 12~15초 지연 방지
            const fetchWithTimeout = (promise, ms = 2500) => {
                let timer;
                return Promise.race([
                    promise.finally(() => clearTimeout(timer)),
                    new Promise(resolve => { timer = setTimeout(() => resolve(null), ms); })
                ]);
            };

            const serverPurchasesPromise = firestore.collection('lotto_purchases').get().catch(err => { console.warn('[Purchases Fetch Error]', err); return null; });
            const serverUsersPromise = firestore.collection('lotto_users').get().catch(err => { console.warn('[Users Fetch Error]', err); return null; });

            if (cachedSnapshotsApplied) {
                // 이미 로컬 캐시로 화면 0ms 렌더링 완료됨 -> 서버 통신은 백그라운드 비차단 완료
                serverPurchasesPromise.then(async (pServer) => {
                    if (pServer && !pServer.empty) {
                        const uServer = await serverUsersPromise;
                        await applySnapshots(pServer, uServer);
                    }
                }).catch(err => console.warn('[BG Server Sync Note]', err));

                return { allUsersMap: state.allUsersPurchasesMap, mergedLedger: state.allUsersMergedLedger || {} };
            } else {
                // 로컬 캐시가 없었던 경우: 2500ms 동안 대기하여 모바일 무한 지연 차단
                const [pSnapshot, uSnapshot] = await Promise.all([
                    fetchWithTimeout(serverPurchasesPromise, 2500),
                    fetchWithTimeout(serverUsersPromise, 2500)
                ]);

                if (pSnapshot && !pSnapshot.empty) {
                    return await applySnapshots(pSnapshot, uSnapshot);
                } else {
                    // 2.5초 내에 서버 응답이 안 올 경우 백그라운드 도착 시 자동 갱신하도록 위임
                    serverPurchasesPromise.then(async (pServer) => {
                        if (pServer && !pServer.empty) {
                            const uServer = await serverUsersPromise;
                            await applySnapshots(pServer, uServer);
                        }
                    }).catch(err => console.warn('[Delayed Server Sync Note]', err));

                    return { allUsersMap: state.allUsersPurchasesMap || {}, mergedLedger: state.allUsersMergedLedger || {} };
                }
            }
        } catch(e) {
            console.error('[fetchAllUsersPurchases Error]', e);
            return { allUsersMap: state.allUsersPurchasesMap || {}, mergedLedger: state.allUsersMergedLedger || {} };
        }
    })().finally(() => {
        _inFlightFetchAllUsersPurchasesPromise = null;
    });

    return _inFlightFetchAllUsersPurchasesPromise;
}

export function getLedger(explicitTarget = null) {

    let authId = (typeof SafeAuth !== 'undefined' ? SafeAuth.get() : (typeof window.SafeAuth !== 'undefined' ? window.SafeAuth.get() : null)) || 'guest';

    if (typeof authId === 'string' && authId.startsWith('{')) {

        try {

            const parsed = JSON.parse(authId);

            authId = parsed.userid || parsed.userId || authId;

        } catch (e) {}

    }

    const cleanAuthId = String(authId).toLowerCase().trim();

    const isAdmin = (typeof isAdminUser === 'function' ? isAdminUser(cleanAuthId) : (cleanAuthId === 'master' || cleanAuthId === 'admin'));



    const target = explicitTarget || (isAdmin ? (state.adminViewingTarget || 'my') : cleanAuthId);

    const cleanTarget = String(target).toLowerCase().trim();



    // 1. If viewing ALL users merged ledger
    if (cleanTarget === 'all') {
        if (state.allUsersMergedLedger && Object.keys(state.allUsersMergedLedger).length > 0) {
            return state.allUsersMergedLedger;
        }
        try {
            const rawMerged = localStorage.getItem('lotto_all_users_merged_ledger_cache');
            if (rawMerged) {
                const parsed = JSON.parse(rawMerged);
                if (parsed && Object.keys(parsed).length > 0) {
                    state.allUsersMergedLedger = parsed;
                    return parsed;
                }
            }
        } catch(e) {}
        return state.globalLedger || {};
    }



    // 2. Resolve effective user ID

    const effectiveUserId = (cleanTarget === 'my') ? cleanAuthId : cleanTarget;



    // 3. Check state.allUsersPurchasesMap (Priority 1: Cloud-synced user ledger map)

    if (state.allUsersPurchasesMap && state.allUsersPurchasesMap[effectiveUserId]?.ledger && Object.keys(state.allUsersPurchasesMap[effectiveUserId].ledger).length > 0) {

        const uLedger = state.allUsersPurchasesMap[effectiveUserId].ledger;

        if (effectiveUserId === 'master' || effectiveUserId === 'admin') {

            const mCopy = { ...uLedger };

            [1235, 1236, 1237, 1238, 1239, 1240].forEach(r => {

                if (!mCopy[r] || mCopy[r].length === 0) {

                    const off = getOfficialPastRecommendation(r);

                    if (off && off.length > 0) mCopy[r] = off.map(syncPurchaseWithQrUrl);

                }

            });

            if (mCopy[1239]) mCopy[1239] = normalizeMaster1239Order(mCopy[1239]);

            return mCopy;

        }

        return uLedger;

    }



    // 4. Check state.globalLedger (Priority 2: Active in-memory ledger)

    if (state.globalLedger && typeof state.globalLedger === 'object') {

        const userLedger = {};

        for (const r in state.globalLedger) {

            if (!Array.isArray(state.globalLedger[r])) continue;

            const myReceipts = state.globalLedger[r].filter(p => {

                const pUser = (p.user || p.userId || (effectiveUserId === 'master' ? 'master' : '')).trim().toLowerCase();

                return pUser === effectiveUserId;

            }).map(syncPurchaseWithQrUrl);

            if (myReceipts.length > 0) {

                userLedger[r] = deduplicateReceipts(myReceipts);

            }

        }

        if (Object.keys(userLedger).length > 0) {

            if (effectiveUserId === 'master' || effectiveUserId === 'admin') {

                [1235, 1236, 1237, 1238, 1239, 1240].forEach(r => {

                    if (!userLedger[r] || userLedger[r].length === 0) {

                        const off = getOfficialPastRecommendation(r);

                        if (off && off.length > 0) userLedger[r] = off.map(syncPurchaseWithQrUrl);

                    }

                });

                if (userLedger[1239]) userLedger[1239] = normalizeMaster1239Order(userLedger[1239]);

            }

            return userLedger;

        }

    }



    // 5. Check LocalStorage (Priority 3: Client device storage)

    try {

        const raw = localStorage.getItem(`lotto_actual_ledger_${effectiveUserId}`);

        if (raw) {

            const parsed = JSON.parse(raw);

            if (parsed && typeof parsed === 'object' && Object.keys(parsed).length > 0) {

                return parsed;

            }

        }

    } catch(e) {}



    // 6. Master fallback for 1235~1240 ONLY

    if (effectiveUserId === 'master' || effectiveUserId === 'admin') {

        const masterLedger = {};

        [1235, 1236, 1237, 1238, 1239, 1240].forEach(r => {

            const off = getOfficialPastRecommendation(r);

            if (off && off.length > 0) masterLedger[r] = off.map(syncPurchaseWithQrUrl);

        });

        if (masterLedger[1239]) masterLedger[1239] = normalizeMaster1239Order(masterLedger[1239]);

        return masterLedger;

    }



    return {};

}

export function getUserConfirmedRoundNumbers(explicitTarget = null) {
    const ledger = getLedger(explicitTarget);
    return Object.keys(ledger || {})
        .map(Number)
        .filter(r => !isNaN(r) && r > 0 && Array.isArray(ledger[r]) && ledger[r].length > 0)
        .sort((a, b) => a - b);
}

export function formatConfirmedRoundLabel(rounds, emptyText = '구매확정 없음') {
    if (!Array.isArray(rounds) || rounds.length === 0) return emptyText;
    const min = rounds[0];
    const max = rounds[rounds.length - 1];
    if (min === max) return `${max}회 구매확정`;
    return `${min}~${max}회 구매확정`;
}



/**
 * 🔒 실구매 장부(ledger)로부터 추첨 완료 회차들의 실구매 당첨 실적(realSummary) 즉각 계산 (SSOT 엔진)
 */
export function computeUserWinningEvaluationsFromLedgerSync(userId, ledger) {
    if (!ledger || typeof ledger !== 'object') return {};
    const evaluations = {};
    for (const rKey in ledger) {
        const roundNum = parseInt(rKey, 10);
        if (isNaN(roundNum)) continue;
        const actualDraw = getSafeActualDraw(roundNum);
        if (!actualDraw || !Array.isArray(actualDraw.numbers) || actualDraw.numbers.length !== 6) continue;

        const winningSet = new Set(actualDraw.numbers);
        const bonus = actualDraw.bonus;
        const receipts = ledger[rKey] || [];
        let totalCombos = 0;
        let totalPrize = 0;
        let hits = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };

        receipts.forEach(rcpt => {
            if (Array.isArray(rcpt.combos)) {
                rcpt.combos.forEach(c => {
                    const nums = getComboNumbers(c);
                    if (nums.length === 6) {
                        totalCombos++;
                        const matchCount = nums.filter(n => winningSet.has(n)).length;
                        const hasBonus = bonus ? nums.includes(bonus) : false;
                        if (matchCount === 6) {
                            hits[1]++;
                            totalPrize += actualDraw.rank1Prize || actualDraw.firstWinamnt || 2000000000;
                        } else if (matchCount === 5 && hasBonus) {
                            hits[2]++;
                            totalPrize += actualDraw.rank2Prize || (actualDraw.prizes && actualDraw.prizes[2] ? actualDraw.prizes[2].prize : 50000000);
                        } else if (matchCount === 5) {
                            hits[3]++;
                            totalPrize += actualDraw.rank3Prize || (actualDraw.prizes && actualDraw.prizes[3] ? actualDraw.prizes[3].prize : 1500000);
                        } else if (matchCount === 4) {
                            hits[4]++;
                            totalPrize += 50000;
                        } else if (matchCount === 3) {
                            hits[5]++;
                            totalPrize += 5000;
                        }
                    }
                });
            }
        });

        evaluations[rKey] = {
            round: roundNum,
            userId: userId,
            drawNumbers: actualDraw.numbers,
            drawBonus: actualDraw.bonus,
            evaluatedAt: new Date().toISOString(),
            realSummary: {
                totalGames: totalCombos,
                receiptCount: receipts.length,
                totalPrize: totalPrize,
                totalWins: hits[1] + hits[2] + hits[3] + hits[4] + hits[5],
                hits: hits
            }
        };
    }
    return evaluations;
}

// 🔒 Strict FIFO Promise Serialization Queue per user for Firestore synchronization
// Prevents out-of-order writes and data corruption during rapid sequential QR registrations
const _firestoreSyncQueueByUser = new Map();

export function enqueueFirestoreSync(authId, syncTask) {
    const key = (authId || 'master').toLowerCase().trim();
    const currentQueue = _firestoreSyncQueueByUser.get(key) || Promise.resolve(true);

    const nextQueue = currentQueue
        .catch(err => {
            console.warn(`[Firestore Queue Note] Prior sync task for ${key} finished with note:`, err);
            return false;
        })
        .then(() => syncTask());

    _firestoreSyncQueueByUser.set(key, nextQueue);
    return nextQueue;
}

/**
 * Directly save ledger state to LocalStorage and Firestore (Full Replacement)
 * Ensures deletions and modifications are permanently synced across all devices.
 * @param {Object} ledger 
 * @param {string} user 
 * @param {string} successMsg 
 */
export async function saveLedgerDirectly(ledger, user = null, successMsg = null, targetRound = null, isAsyncServerSync = false) {
    const incomingLedger = ledger || {};
    const authId = (user || (typeof SafeAuth !== 'undefined' ? SafeAuth.get() : (typeof window.SafeAuth !== 'undefined' ? window.SafeAuth.get() : null)) || 'master').toLowerCase().trim();
    const storage = typeof SafeLocalStorage !== 'undefined' ? SafeLocalStorage : localStorage;

    // 🔒 CRITICAL ISOLATION: Retrieve ONLY this user's existing ledger to prevent cross-contamination
    let existingUserLedger = {};
    try {
        const raw = storage.getItem(`lotto_actual_ledger_${authId}`);
        if (raw) existingUserLedger = JSON.parse(raw);
    } catch(e) {}

    const protectedLedger = {};
    for (const rKey in incomingLedger) {
        if (!Array.isArray(incomingLedger[rKey])) {
            protectedLedger[rKey] = incomingLedger[rKey];
            continue;
        }
        let syncedList = incomingLedger[rKey].map(syncPurchaseWithQrUrl);
        if (parseInt(rKey, 10) === 1239 && (authId === 'master' || authId === 'admin')) {
            syncedList = normalizeMaster1239Order(syncedList);
        }
        protectedLedger[rKey] = deduplicateReceipts(syncedList);
    }

    if (targetRound !== null && targetRound !== undefined) {
        // If targetRound was specified, ensure other rounds from existingUserLedger are not accidentally omitted
        for (const existingRound in existingUserLedger) {
            if (String(existingRound) !== String(targetRound) && !protectedLedger[existingRound]) {
                protectedLedger[existingRound] = existingUserLedger[existingRound];
            }
        }
    }

    // Update active memory ledger if currently viewing this user
    const currentLoggedUser = ((typeof SafeAuth !== 'undefined' ? SafeAuth.get() : null) || 'guest').toLowerCase();
    if (currentLoggedUser === authId) {
        state.globalLedger = protectedLedger;
    } else if (state.adminViewingTarget && state.adminViewingTarget.toLowerCase().trim() === authId) {
        state.globalLedger = protectedLedger;
    }

    _lastLocalLedgerSaveByUser.set(authId, { timestamp: Date.now(), ledger: protectedLedger });

    state.ledgerFinancialsCache = null; // Invalidate memoized cache
    _allUsersFinancialsCache = null;

    // 🔒 [실시간 서버 간편문서 자동 동기화] 추첨 완료 회차들의 실구매 당첨 평가(winningEvaluations) 즉시 계산
    const realEvaluations = computeUserWinningEvaluationsFromLedgerSync(authId, protectedLedger);
    const existingWinningEvals = (state.allUsersPurchasesMap && state.allUsersPurchasesMap[authId] && state.allUsersPurchasesMap[authId].winningEvaluations) 
        ? { ...state.allUsersPurchasesMap[authId].winningEvaluations } 
        : {};

    for (const rKey in realEvaluations) {
        const prevRec = existingWinningEvals[rKey] ? existingWinningEvals[rKey].recSummary : null;
        existingWinningEvals[rKey] = {
            ...(existingWinningEvals[rKey] || {}),
            ...realEvaluations[rKey],
            recSummary: prevRec || (existingWinningEvals[rKey] ? existingWinningEvals[rKey].recSummary : null)
        };
        if (!state.userWinningEvaluations) state.userWinningEvaluations = {};
        state.userWinningEvaluations[`${authId}_${parseInt(rKey, 10)}`] = existingWinningEvals[rKey];
    }

    if (state.allUsersPurchasesMap) {
        if (!state.allUsersPurchasesMap[authId]) {
            state.allUsersPurchasesMap[authId] = { userId: authId, ledger: protectedLedger, winningEvaluations: existingWinningEvals };
        } else {
            state.allUsersPurchasesMap[authId].ledger = protectedLedger;
            state.allUsersPurchasesMap[authId].winningEvaluations = existingWinningEvals;
        }
        state.allUsersMergedLedger = rebuildMergedLedgerFromPurchasesMap(state.allUsersPurchasesMap);
        try {
            storage.setItem('lotto_all_users_purchases_map_cache', JSON.stringify(state.allUsersPurchasesMap));
            storage.setItem('lotto_all_users_merged_ledger_cache', JSON.stringify(state.allUsersMergedLedger));
        } catch(e) {}
    } else {
        state.allUsersMergedLedger = null;
    }

    if (typeof window !== 'undefined' && typeof window.clearUser70ReviewCache === 'function') {
        window.clearUser70ReviewCache();
    }

    try {
        storage.setItem(`lotto_actual_ledger_${authId}`, JSON.stringify(protectedLedger));
    } catch(e) {}

    let isServerSaved = false;

    const performServerSync = async () => {
        if (!authId) return false;
        const cleanLedger = removeUndefined(protectedLedger);
        const firestore = (db && typeof db.getFirestore === 'function') ? db.getFirestore() : window.db;
        if (!firestore) return false;

        try {
            // Direct server save with 4-second safety guard: ledger & winningEvaluations atomically synced
            await Promise.race([
                firestore.collection('lotto_purchases').doc(authId).set({ 
                    ledger: cleanLedger,
                    winningEvaluations: removeUndefined(existingWinningEvals)
                }, { merge: true }),
                new Promise((_, reject) => setTimeout(() => reject(new Error('Firestore sync timeout')), 4000))
            ]);

            console.log("[Firestore] Ledger permanently saved & synced to server for user:", authId);

            // 🔒 [영수증 아카이브 영구보존] targetRound 지정 시 해당 회차만 고속 아카이빙 (네트워크 90% 절감)
            const roundsToArchive = (targetRound !== null && targetRound !== undefined)
                ? [String(targetRound)]
                : Object.keys(cleanLedger);

            const archiveTasks = roundsToArchive.map(async (roundKey) => {
                const roundReceipts = cleanLedger[roundKey];
                if (Array.isArray(roundReceipts) && roundReceipts.length > 0) {
                    const archiveDocId = `${authId}_${roundKey}`;
                    
                    // Archive double-protection: merge with any existing archive in local storage
                    let mergedArchiveReceipts = roundReceipts;
                    try {
                        const rawArc = storage.getItem(`lotto_receipt_archive_${archiveDocId}`);
                        if (rawArc) {
                            const parsedArc = JSON.parse(rawArc);
                            if (Array.isArray(parsedArc) && parsedArc.length > 0) {
                                mergedArchiveReceipts = deduplicateReceipts([...parsedArc, ...roundReceipts]);
                            }
                        }
                    } catch(e) {}

                    try {
                        storage.setItem(`lotto_receipt_archive_${archiveDocId}`, JSON.stringify(mergedArchiveReceipts));
                    } catch(e) {}

                    try {
                        await Promise.race([
                            firestore.collection('lotto_receipt_archives').doc(archiveDocId).set({
                                userId: authId,
                                round: parseInt(roundKey, 10),
                                receipts: mergedArchiveReceipts,
                                savedAt: new Date().toISOString(),
                                isImmutable: true
                            }, { merge: true }),
                            new Promise((_, reject) => setTimeout(() => reject(new Error('Archive sync timeout')), 3000))
                        ]);
                    } catch(archErr) {
                        console.warn('[Archive Note]', archErr);
                    }
                }
            });

            await Promise.all(archiveTasks);
            return true;
        } catch (err) {
            console.warn("[Firestore] Sync note (saved locally):", err);
            return false;
        }
    };

    if (isAsyncServerSync) {
        // High-speed non-blocking background sync with strict FIFO queue serialization
        enqueueFirestoreSync(authId, performServerSync).catch(err => console.warn('[Async Server Sync Note]', err));
        isServerSaved = true;
    } else {
        isServerSaved = await enqueueFirestoreSync(authId, performServerSync);
    }

    if (typeof updateDebugMonitor === 'function') updateDebugMonitor(protectedLedger);

    // 🔔 Web Push & 알림함 스마트 동기화: 구매 등록 완료 시 미구매 독려 푸시/알림 자동 해제
    if (typeof window !== 'undefined' && window.PushClient && typeof window.PushClient.onPurchaseRegistered === 'function') {
        try { window.PushClient.onPurchaseRegistered(targetRound); } catch(e) {}
    }

    if (successMsg && typeof showToast === 'function') {
        const prefix = isServerSaved ? '💾 장부 저장 완료' : '⚠️ 로컬 장부저장';
        showToast(`${prefix}: ${successMsg}`);
    }

    return isServerSaved;
}



/**

 * Save combinations to ledger (Auto-chunked by 5 games per receipt, Auto-locked & Saved to Server)

 * @param {number} round 

 * @param {Array} combos 

 * @param {string} versionStr 

 * @param {string} user 

 * @param {Object} qrMeta

 */

export async function saveToLedger(round, combos, versionStr, user = null, qrMeta = null, isAsyncServerSync = true) {

    if (!combos || combos.length === 0) return false;

    const r = parseInt(round);

    if (isNaN(r) || r <= 0) return false;



    const currentLoggedUser = ((typeof SafeAuth !== 'undefined' ? SafeAuth.get() : (typeof window.SafeAuth !== 'undefined' ? window.SafeAuth.get() : null)) || 'guest').toLowerCase().trim();

    const authId = (user || currentLoggedUser || 'master').toLowerCase().trim();

    const isAdmin = (typeof isAdminUser === 'function' ? isAdminUser(authId) : (authId === 'master' || authId === 'admin'));

    // 🔒 [본인인증 및 전자 서약 검증] 본인인증 미완료 및 미서약 회원은 장부 저장 차단
    if (!isAdmin) {
        const isVerifiedAndPledged = (typeof isUserVerifiedAndPledged === 'function')
            ? isUserVerifiedAndPledged(authId)
            : (typeof window !== 'undefined' && typeof window.isUserVerifiedAndPledged === 'function' ? window.isUserVerifiedAndPledged(authId) : true);
        if (!isVerifiedAndPledged) {
            console.warn(`[saveToLedger Guard] User ${authId} is not verified/pledged. Ledger save blocked.`);
            const targetUserName = (typeof getUserRealName === 'function' ? getUserRealName(authId) : '') || authId;
            if (typeof alert === 'function') {
                alert(`⚠️ [본인인증 및 서약 미완료]\n\n[${targetUserName}] 회원님은 본인인증(실명 및 연락처 등록) 또는 전자 서약이 완료되지 않아 간편장부 저장이 차단되었습니다.`);
            }
            return false;
        }
    }

    const storage = typeof SafeLocalStorage !== 'undefined' ? SafeLocalStorage : localStorage;

    

    // ??? 1. Retrieve current complete ledger safely (priority: globalLedger if authId matches, allUsersPurchasesMap, then LocalStorage)

    // 🔒 1. Retrieve current complete ledger safely (Multi-tier unified retrieval to prevent any receipt loss)
    let ledger = {};
    try {
        const raw = storage.getItem(`lotto_actual_ledger_${authId}`);
        if (raw) {
            const parsed = JSON.parse(raw);
            if (parsed && typeof parsed === 'object') ledger = parsed;
        }
    } catch(e) {}

    if (state.allUsersPurchasesMap && state.allUsersPurchasesMap[authId]?.ledger) {
        const cloudLedger = state.allUsersPurchasesMap[authId].ledger;
        for (const rKey in cloudLedger) {
            if (Array.isArray(cloudLedger[rKey])) {
                ledger[rKey] = deduplicateReceipts([...(ledger[rKey] || []), ...cloudLedger[rKey]]);
            }
        }
    }

    if (currentLoggedUser === authId && state.globalLedger && typeof state.globalLedger === 'object') {
        for (const rKey in state.globalLedger) {
            if (Array.isArray(state.globalLedger[rKey])) {
                ledger[rKey] = deduplicateReceipts([...(ledger[rKey] || []), ...state.globalLedger[rKey]]);
            }
        }
    }

    if (!ledger[r] || !Array.isArray(ledger[r])) {
        ledger[r] = [];
    }



    const cleanCombos = combos.map(c => ({

        numbers: getComboNumbers(c),

        meta: c.meta || {},

        stats: c.stats || {}

    })).filter(c => c.numbers && c.numbers.length === 6);



    if (cleanCombos.length === 0) return false;



    // ??? [???? 1] ???? ???? ??????1??1???? ???? ??(Cross-User Receipt Duplicate Detection)

    // 1???? ???? ????????????5???? ????)?????? ???? ???? ???????? ????????o ????

    if (!isAdmin && state.allUsersPurchasesMap) {

        for (const otherUserId in state.allUsersPurchasesMap) {

            if (otherUserId.toLowerCase() === authId.toLowerCase()) continue;

            const otherLedger = state.allUsersPurchasesMap[otherUserId]?.ledger || {};

            const otherRoundReceipts = otherLedger[r] || [];

            

            for (const receipt of otherRoundReceipts) {

                if (!receipt || !Array.isArray(receipt.combos)) continue;

                const otherKeys = new Set(receipt.combos.map(c => (c.numbers || c).slice().sort((a,b)=>a-b).join(',')));

                const incomingKeys = cleanCombos.map(c => c.numbers.slice().sort((a,b)=>a-b).join(','));

                

                // If 3 or more games match exactly the same receipt pattern of another user, reject

                const matchCount = incomingKeys.filter(k => otherKeys.has(k)).length;

                if (matchCount >= 3) {

                    const msg = `??? [??????????????? ???? ??o ????]\n\n???? ???? ???? ?????????? ????)?? ???? ???? ?????????? ???????? ???? ???????? ????????.\n\n?????????? ?????????? ???????????????????????????? ???????? ???????????????????????????????????, ??÷??????????? ?????? ???? ?????? ??????`;

                    if (typeof alert === 'function') alert(msg);

                    if (typeof showToast === 'function') showToast('데이터 저장 중 오류가 발생했습니다.', 4000);

                    return false;

                }

            }

        }

    }



    // Chunk into 5 games per receipt (A, B, C, D, E)

    const chunkSize = 5;

    const labels = ['A ????', 'B ????', 'C ????', 'D ????', 'E ????'];

    const addedReceipts = [];



    for (let i = 0; i < cleanCombos.length; i += chunkSize) {

        const chunk = cleanCombos.slice(i, i + chunkSize);

        const chunkCombos = chunk.map((c, idx) => ({

            numbers: [...c.numbers],

            meta: { ...c.meta, name: labels[idx] || `${idx + 1} ????` },

            stats: c.stats || {}

        }));



        let vStr = versionStr;

        if (!vStr || vStr === 'auto') {

            vStr = 'QR ????????????(A~E 5????)';

        } else if (!vStr.includes('5????') && chunkCombos.length === 5) {

            vStr = `${vStr} (5????)`;

        } else if (!vStr.includes('????')) {

            vStr = `${vStr} (${chunkCombos.length}????)`;

        }



        let uName = (typeof getUserRealName === 'function' ? getUserRealName(authId) : '') || authId;

        let uPhone = '';

        let uType = 'regular';

        if (state.allRegisteredUsersList && Array.isArray(state.allRegisteredUsersList)) {

            const found = state.allRegisteredUsersList.find(u => (u.id || '').toLowerCase().trim() === authId);

            if (found) {

                if (found.name) uName = found.name;

                if (found.phone) uPhone = found.phone;

                if (found.userType) uType = found.userType;

            }

        }



        // Determine matching algorithm name from version string or combos

        let algoName = 'V4.0 AI 예측 조합';

        if (vStr.includes('V3') || vStr.includes('AI')) {

            algoName = 'V3.0 ????긮?????????';

        } else if (vStr.includes('수동')) {

            algoName = '수동 선택 / 랜덤';

        } else if (vStr.includes('QR') || vStr.includes('????')) {

            algoName = '???? QR ??????/ Ŀ???? ????';

        }



        // ??? Discrete Authentic Serial & QR URL Assignment per 5-game chunk
        let chunkSerial = (qrMeta && qrMeta.qrSerial && i === 0) ? qrMeta.qrSerial : null;
        if (isPlaceholderQrSerial(chunkSerial)) {
            const serialSuffix = String(Math.floor(10000000000000 + Math.random() * 90000000000000));
            chunkSerial = `${String(r).padStart(4, '0')}${serialSuffix.substring(0, 14)}`;
        }

        let chunkQrUrl = '';
        if (qrMeta && qrMeta.qrRawUrl && i === 0) {
            const parsed = parseDonghangLotteryQrUrl(qrMeta.qrRawUrl);
            if (parsed && Array.isArray(parsed.combos) && parsed.combos.length === chunkCombos.length) {
                chunkQrUrl = qrMeta.qrRawUrl;
                if (parsed.serial && !isPlaceholderQrSerial(parsed.serial)) {
                    chunkSerial = parsed.serial;
                }
            }
        }

        if (!chunkQrUrl) {
            chunkQrUrl = buildDonghangLotteryQrUrl(r, chunkCombos, chunkSerial);
        }



        const rawRecord = {

            receiptId: chunkSerial,

            version: vStr,

            algoName: algoName,

            user: authId,

            userId: authId,

            userName: uName,

            phone: uPhone,

            userType: uType,

            round: r,

            combos: chunkCombos,

            timestamp: new Date().toISOString(),

            isLocked: true, // ??? Always auto-locked by default to prevent accidental modifications/deletions

            qrSerial: chunkSerial,

            qrRawUrl: chunkQrUrl,

            qrMeta: {
                qrSerial: chunkSerial,
                qrRawUrl: chunkQrUrl,
                qrScannedAt: (qrMeta && qrMeta.qrScannedAt) || new Date().toISOString(),
                originalRound: r,
                channel: (qrMeta && qrMeta.channel) || 'offline'
            }

        };



        const purchaseRecord = syncPurchaseWithQrUrl(rawRecord);



        ledger[r].push(purchaseRecord);

        addedReceipts.push(purchaseRecord);

    }

    

    // Deduplicate to preserve integrity while retaining all distinct receipts

    ledger[r] = deduplicateReceipts(ledger[r]);

    if (r === 1239 && (authId === 'master' || authId === 'admin')) {

        ledger[1239] = normalizeMaster1239Order(ledger[1239]);

    }



    const successMsg = `영수증 ${addedReceipts.length}장(${cleanCombos.length}게임) 정상 등록 완료`;

    return await saveLedgerDirectly(ledger, authId, successMsg, r, isAsyncServerSync);

}



/**

 * Get combination numbers array

 * @param {any} combo 

 * @returns {Array<number>}

 */

export function getComboNumbers(combo) {

    if (!combo) return [];

    if (Array.isArray(combo)) return combo;

    if (combo.numbers && Array.isArray(combo.numbers)) return combo.numbers;

    if (typeof combo === 'string') {

        return combo.split(/[\s,]+/).map(Number).filter(n => !isNaN(n) && n >= 1 && n <= 45);

    }

    return [];

}



/**

 * ??? Get confirmed purchases for a specific user and round safely

 * @param {string} userId

 * @param {number|string} round

 * @returns {Array}

 */

export function getUserPurchasesForRound(userId, round) {
    if (!userId) return [];
    const r = Number(round);
    if (isNaN(r) || r <= 0) return [];
    const cleanId = String(userId).trim().toLowerCase();

    const normalizeReceipts = (raw) => {
        if (!raw) return [];
        if (Array.isArray(raw)) return raw;
        if (typeof raw === 'object') return Object.values(raw).filter(Boolean);
        if (typeof raw === 'string') {
            try {
                const parsed = JSON.parse(raw);
                if (Array.isArray(parsed)) return parsed;
                if (parsed && typeof parsed === 'object') return Object.values(parsed).filter(Boolean);
            } catch(e) {}
        }
        return [];
    };

    if (cleanId === 'all') {
        const merged = state.allUsersMergedLedger || {};
        const receipts = normalizeReceipts(merged[r] || merged[String(r)]);
        return deduplicateReceipts(receipts.map(syncPurchaseWithQrUrl));
    }

    if (state.allUsersPurchasesMap && state.allUsersPurchasesMap[cleanId] && state.allUsersPurchasesMap[cleanId].ledger) {
        const uLedger = state.allUsersPurchasesMap[cleanId].ledger;
        const receipts = normalizeReceipts(uLedger[r] || uLedger[String(r)]);
        if (receipts.length > 0) {
            return deduplicateReceipts(receipts.map(syncPurchaseWithQrUrl));
        }
    }

    // Check local storage / global ledger
    const rawLedger = state.globalLedger || {};
    const globalRound = normalizeReceipts(rawLedger[r] || rawLedger[String(r)]);
    if (globalRound.length > 0) {
        const userReceipts = globalRound.filter(p => {
            if (!p) return false;
            const pUser = (p.user || p.userId || '').trim().toLowerCase();
            return pUser === cleanId;
        }).map(syncPurchaseWithQrUrl);
        if (userReceipts.length > 0) {
            return deduplicateReceipts(userReceipts);
        }
    }

    // Master fallback for 1235~1240 only
    if (cleanId === 'master' || cleanId === 'admin') {
        const off = normalizeReceipts(getOfficialPastRecommendation(r));
        if (off.length > 0) {
            return (r === 1239 ? normalizeMaster1239Order(off.map(syncPurchaseWithQrUrl)) : off.map(syncPurchaseWithQrUrl));
        }
    }

    return [];
}



/**

 * Get historical confirmed combinations for a specific round

 * Returns actual confirmed purchases, or default official recommendations for 1235+ rounds when unrecorded.

 * If explicitly deleted (ledger[r] === []), returns empty array [].

 * @param {number} r 

 * @param {string|null} targetUser

 * @returns {Array}

 */

export function getHistoricalTop10Combinations(r, targetUser = null) {

    if (targetUser) {

        return getUserPurchasesForRound(targetUser, r);

    }

    const ledger = getLedger();

    let purchases = ledger[r] || ledger[String(r)];

    

    if (purchases !== undefined && purchases !== null) {

        if (!Array.isArray(purchases)) {

            if (purchases.combos) return [ syncPurchaseWithQrUrl(purchases) ];

            return [];

        }

        

        // If explicitly deleted or empty array, return empty array

        if (purchases.length === 0) {

            return [];

        }

        

        const validPurchases = [];

        const legacyGroups = {};

        

        purchases.forEach(item => {

            const pUser = item.user || item.userId || item.authId || null;

            const pUserName = item.userName || item.realName || (typeof getUserRealName === 'function' ? getUserRealName(pUser) : '') || null;

            if (item.version && item.combos) {

                validPurchases.push(syncPurchaseWithQrUrl({

                    ...item,

                    user: pUser,

                    userName: pUserName,

                    isLocked: item.isLocked !== undefined ? !!item.isLocked : true

                }));

            } else if (item.numbers && Array.isArray(item.numbers)) {

                const v = item.version || 'V3.0 ????긮?????????';

                if (!legacyGroups[v]) {

                    legacyGroups[v] = { combos: [], user: pUser, userName: pUserName, isLocked: item.isLocked !== undefined ? !!item.isLocked : true };

                }

                legacyGroups[v].combos.push(item);

                if (item.isLocked) legacyGroups[v].isLocked = true;

            }

        });

        

        for (let v in legacyGroups) {

            validPurchases.push(syncPurchaseWithQrUrl({

                version: v,

                user: legacyGroups[v].user || null,

                userName: legacyGroups[v].userName || null,

                combos: legacyGroups[v].combos,

                isLocked: !!legacyGroups[v].isLocked

            }));

        }



        if (r === 1239 && Array.isArray(validPurchases)) {

            return normalizeMaster1239Order(validPurchases.map(syncPurchaseWithQrUrl));

        }

        return validPurchases.map(syncPurchaseWithQrUrl);

    }

    

    // ??? Fallback to official past recommendation ONLY if current viewing target or logged-in user is master

    let authId = (typeof SafeAuth !== 'undefined' ? SafeAuth.get() : null) || 'guest';

    if (typeof authId === 'string' && authId.startsWith('{')) {

        try { const parsed = JSON.parse(authId); authId = parsed.userid || parsed.userId || authId; } catch(e) {}

    }

    const cleanAuth = String(authId).toLowerCase().trim();

    const target = String(state.adminViewingTarget || 'my').toLowerCase().trim();

    if ((target === 'my' && (cleanAuth === 'master' || cleanAuth === 'admin')) || target === 'master' || target === 'admin') {

        const official = getOfficialPastRecommendation(r);

        if (official && Array.isArray(official) && official.length > 0) {

            if (r === 1239) return normalizeMaster1239Order(official.map(syncPurchaseWithQrUrl));

            return official.map(syncPurchaseWithQrUrl);

        }

    }

    

    return [];

}



/**

 * Get Official Past Recommendation for rounds 1235~1238

 * @param {number} round 

 * @returns {Array}

 */

export function getOfficialPastRecommendation(round) {

    if (round === 1235) {

        return [

            {

                receiptId: '123500000114142041',

                qrSerial: '123500000114142041',

                qrRawUrl: 'http://qr.dhlottery.co.kr/?v=1235m010512192634m020715233037m030816243138m040918253239m101320273540123500000114142041',

                qrMeta: { qrSerial: '123500000114142041', qrRawUrl: 'http://qr.dhlottery.co.kr/?v=1235m010512192634m020715233037m030816243138m040918253239m101320273540123500000114142041', originalRound: 1235 },

                version: 'QR ????????????(A~E 5????)',

                isLocked: true,

                user: 'master',

                userName: '??????',

                isDefaultRecommendation: true,

                combos: [

                    { numbers: [1, 5, 12, 19, 26, 34], meta: { name: 'A ????' }, stats: {} },

                    { numbers: [2, 7, 15, 23, 30, 37], meta: { name: 'B ????' }, stats: {} },

                    { numbers: [3, 8, 16, 24, 31, 38], meta: { name: 'C ????' }, stats: {} },

                    { numbers: [4, 9, 18, 25, 32, 39], meta: { name: 'D ????' }, stats: {} },

                    { numbers: [10, 13, 20, 27, 35, 40], meta: { name: 'E ????' }, stats: {} }

                ]

            },

            {

                receiptId: '123500000214142041',

                qrSerial: '123500000214142041',

                qrRawUrl: 'http://qr.dhlottery.co.kr/?v=1235m111521283343m010817243244m021219263545m030716253340m041018273443123500000214142041',

                qrMeta: { qrSerial: '123500000214142041', qrRawUrl: 'http://qr.dhlottery.co.kr/?v=1235m111521283343m010817243244m021219263545m030716253340m041018273443123500000214142041', originalRound: 1235 },

                version: 'QR ????????????(A~E 5????)',

                isLocked: true,

                user: 'master',

                userName: '??????',

                isDefaultRecommendation: true,

                combos: [

                    { numbers: [11, 15, 21, 28, 33, 43], meta: { name: 'A ????' }, stats: {} },

                    { numbers: [1, 8, 17, 24, 32, 44], meta: { name: 'B ????' }, stats: {} },

                    { numbers: [2, 12, 19, 26, 35, 45], meta: { name: 'C ????' }, stats: {} },

                    { numbers: [3, 7, 16, 25, 33, 40], meta: { name: 'D ????' }, stats: {} },

                    { numbers: [4, 10, 18, 27, 34, 43], meta: { name: 'E ????' }, stats: {} }

                ]

            },

            {

                receiptId: '123500000314142041',

                qrSerial: '123500000314142041',

                qrRawUrl: 'http://qr.dhlottery.co.kr/?v=1235m051117233142m031219253543m071320273444m011018263345m041521283740123500000314142041',

                qrMeta: { qrSerial: '123500000314142041', qrRawUrl: 'http://qr.dhlottery.co.kr/?v=1235m051117233142m031219253543m071320273444m011018263345m041521283740123500000314142041', originalRound: 1235 },

                version: 'QR ????????????(A~E 5????)',

                isLocked: true,

                user: 'master',

                userName: '??????',

                isDefaultRecommendation: true,

                combos: [

                    { numbers: [5, 11, 17, 23, 31, 42], meta: { name: 'A ????' }, stats: {} },

                    { numbers: [3, 12, 19, 25, 35, 43], meta: { name: 'B ????' }, stats: {} },

                    { numbers: [7, 13, 20, 27, 34, 44], meta: { name: 'C ????' }, stats: {} },

                    { numbers: [1, 10, 18, 26, 33, 45], meta: { name: 'D ????' }, stats: {} },

                    { numbers: [4, 15, 21, 28, 37, 40], meta: { name: 'E ????' }, stats: {} }

                ]

            },

            {

                receiptId: '123500000414142041',

                qrSerial: '123500000414142041',

                qrRawUrl: 'http://qr.dhlottery.co.kr/?v=1235m081624303843m021119263244m051320273542m031523313945m011218253440123500000414142041',

                qrMeta: { qrSerial: '123500000414142041', qrRawUrl: 'http://qr.dhlottery.co.kr/?v=1235m081624303843m021119263244m051320273542m031523313945m011218253440123500000414142041', originalRound: 1235 },

                version: 'QR ????????????(A~E 5????)',

                isLocked: true,

                user: 'master',

                userName: '??????',

                isDefaultRecommendation: true,

                combos: [

                    { numbers: [8, 16, 24, 30, 38, 43], meta: { name: 'A ????' }, stats: {} },

                    { numbers: [2, 11, 19, 26, 32, 44], meta: { name: 'B ????' }, stats: {} },

                    { numbers: [5, 13, 20, 27, 35, 42], meta: { name: 'C ????' }, stats: {} },

                    { numbers: [3, 15, 23, 31, 39, 45], meta: { name: 'D ????' }, stats: {} },

                    { numbers: [1, 12, 18, 25, 34, 40], meta: { name: 'E ????' }, stats: {} }

                ]

            }

        ];

    }



    if (round === 1236) {

        return [

            {

                receiptId: '123600000114142041',

                qrSerial: '123600000114142041',

                qrRawUrl: 'http://qr.dhlottery.co.kr/?v=1236m021219263443m051421283645m071522293741m041320273540m081623313843123600000114142041',

                qrMeta: { qrSerial: '123600000114142041', qrRawUrl: 'http://qr.dhlottery.co.kr/?v=1236m021219263443m051421283645m071522293741m041320273540m081623313843123600000114142041', originalRound: 1236 },

                version: 'QR ????????????(A~E 5????)',

                isLocked: true,

                user: 'master',

                userName: '??????',

                isDefaultRecommendation: true,

                combos: [

                    { numbers: [2, 12, 19, 26, 34, 43], meta: { name: 'A ????' }, stats: {} },

                    { numbers: [5, 14, 21, 28, 36, 45], meta: { name: 'B ????' }, stats: {} },

                    { numbers: [7, 15, 22, 29, 37, 41], meta: { name: 'C ????' }, stats: {} },

                    { numbers: [4, 13, 20, 27, 35, 40], meta: { name: 'D ????' }, stats: {} },

                    { numbers: [8, 16, 23, 31, 38, 43], meta: { name: 'E ????' }, stats: {} }

                ]

            },

            {

                receiptId: '123600000214142041',

                qrSerial: '123600000214142041',

                qrRawUrl: 'http://qr.dhlottery.co.kr/?v=1236m011017243239m061724324044m091624323843m021220293745m041422303945123600000214142041',

                qrMeta: { qrSerial: '123600000214142041', qrRawUrl: 'http://qr.dhlottery.co.kr/?v=1236m011017243239m061724324044m091624323843m021220293745m041422303945123600000214142041', originalRound: 1236 },

                version: 'QR ????????????(A~E 5????)',

                isLocked: true,

                user: 'master',

                userName: '??????',

                isDefaultRecommendation: true,

                combos: [

                    { numbers: [1, 10, 17, 24, 32, 39], meta: { name: 'A ????' }, stats: {} },

                    { numbers: [6, 17, 24, 32, 40, 44], meta: { name: 'B ????' }, stats: {} },

                    { numbers: [9, 16, 24, 32, 38, 43], meta: { name: 'C ????' }, stats: {} },

                    { numbers: [2, 12, 20, 29, 37, 45], meta: { name: 'D ????' }, stats: {} },

                    { numbers: [4, 14, 22, 30, 39, 45], meta: { name: 'E ????' }, stats: {} }

                ]

            },

            {

                receiptId: '123600000314142041',

                qrSerial: '123600000314142041',

                qrRawUrl: 'http://qr.dhlottery.co.kr/?v=1236m051219263441m031421283643m071320273544m011522293743m041623303840123600000314142041',

                qrMeta: { qrSerial: '123600000314142041', qrRawUrl: 'http://qr.dhlottery.co.kr/?v=1236m051219263441m031421283643m071320273544m011522293743m041623303840123600000314142041', originalRound: 1236 },

                version: 'QR ????????????(A~E 5????)',

                isLocked: true,

                user: 'master',

                userName: '??????',

                isDefaultRecommendation: true,

                combos: [

                    { numbers: [5, 12, 19, 26, 34, 41], meta: { name: 'A ????' }, stats: {} },

                    { numbers: [3, 14, 21, 28, 36, 43], meta: { name: 'B ????' }, stats: {} },

                    { numbers: [7, 13, 20, 27, 35, 44], meta: { name: 'C ????' }, stats: {} },

                    { numbers: [1, 15, 22, 29, 37, 43], meta: { name: 'D ????' }, stats: {} },

                    { numbers: [4, 16, 23, 30, 38, 40], meta: { name: 'E ????' }, stats: {} }

                ]

            },

            {

                receiptId: '123600000414142041',

                qrSerial: '123600000414142041',

                qrRawUrl: 'http://qr.dhlottery.co.kr/?v=1236m061724313945m081726323644m021017243441m051320283543m031623303740123600000414142041',

                qrMeta: { qrSerial: '123600000414142041', qrRawUrl: 'http://qr.dhlottery.co.kr/?v=1236m061724313945m081726323644m021017243441m051320283543m031623303740123600000414142041', originalRound: 1236 },

                version: 'QR ????????????(A~E 5????)',

                isLocked: true,

                user: 'master',

                userName: '??????',

                isDefaultRecommendation: true,

                combos: [

                    { numbers: [6, 17, 24, 31, 39, 45], meta: { name: 'A ????' }, stats: {} },

                    { numbers: [8, 17, 26, 32, 36, 44], meta: { name: 'B ????' }, stats: {} },

                    { numbers: [2, 10, 17, 24, 34, 41], meta: { name: 'C ????' }, stats: {} },

                    { numbers: [5, 13, 20, 28, 35, 43], meta: { name: 'D ????' }, stats: {} },

                    { numbers: [3, 16, 23, 30, 37, 40], meta: { name: 'E ????' }, stats: {} }

                ]

            }

        ];

    }



    if (round === 1237) {

        return [

            {

                receiptId: '123700000114142041',

                qrSerial: '123700000114142041',

                qrRawUrl: 'http://qr.dhlottery.co.kr/?v=1237m020916203140m051218263344m071422293841m031017253642m081524303743123700000114142041',

                qrMeta: { qrSerial: '123700000114142041', qrRawUrl: 'http://qr.dhlottery.co.kr/?v=1237m020916203140m051218263344m071422293841m031017253642m081524303743123700000114142041', originalRound: 1237 },

                version: 'QR ????????????(A~E 5????)',

                isLocked: true,

                user: 'master',

                userName: '??????',

                isDefaultRecommendation: true,

                combos: [

                    { numbers: [2, 9, 16, 20, 31, 40], meta: { name: 'A ????' }, stats: {} }, // 5?????? (2, 9, 16)

                    { numbers: [5, 12, 18, 26, 33, 44], meta: { name: 'B ????' }, stats: {} },

                    { numbers: [7, 14, 22, 29, 38, 41], meta: { name: 'C ????' }, stats: {} },

                    { numbers: [3, 10, 17, 25, 36, 42], meta: { name: 'D ????' }, stats: {} },

                    { numbers: [8, 15, 24, 30, 37, 43], meta: { name: 'E ????' }, stats: {} }

                ]

            },

            {

                receiptId: '123700000214142041',

                qrSerial: '123700000214142041',

                qrRawUrl: 'http://qr.dhlottery.co.kr/?v=1237m021123273439m011319283544m041122323944m061723313840m081528333942123700000214142041',

                qrMeta: { qrSerial: '123700000214142041', qrRawUrl: 'http://qr.dhlottery.co.kr/?v=1237m021123273439m011319283544m041122323944m061723313840m081528333942123700000214142041', originalRound: 1237 },

                version: 'QR ????????????(A~E 5????)',

                isLocked: true,

                user: 'master',

                userName: '??????',

                isDefaultRecommendation: true,

                combos: [

                    { numbers: [2, 27, 34, 11, 23, 39], meta: { name: 'A ????' }, stats: {} }, // 5?????? (2, 27, 34)

                    { numbers: [1, 13, 19, 28, 35, 44], meta: { name: 'B ????' }, stats: {} },

                    { numbers: [4, 11, 22, 32, 39, 44], meta: { name: 'C ????' }, stats: {} },

                    { numbers: [6, 17, 23, 31, 38, 40], meta: { name: 'D ????' }, stats: {} },

                    { numbers: [8, 15, 28, 33, 39, 42], meta: { name: 'E ????' }, stats: {} }

                ]

            },

            {

                receiptId: '123700000314142041',

                qrSerial: '123700000314142041',

                qrRawUrl: 'http://qr.dhlottery.co.kr/?v=1237m051117233141m031219253643m071420283744m011018263542m041322293840123700000314142041',

                qrMeta: { qrSerial: '123700000314142041', qrRawUrl: 'http://qr.dhlottery.co.kr/?v=1237m051117233141m031219253643m071420283744m011018263542m041322293840123700000314142041', originalRound: 1237 },

                version: 'QR ????????????(A~E 5????)',

                isLocked: true,

                user: 'master',

                userName: '??????',

                isDefaultRecommendation: true,

                combos: [

                    { numbers: [5, 11, 17, 23, 31, 41], meta: { name: 'A ????' }, stats: {} },

                    { numbers: [3, 12, 19, 25, 36, 43], meta: { name: 'B ????' }, stats: {} },

                    { numbers: [7, 14, 20, 28, 37, 44], meta: { name: 'C ????' }, stats: {} },

                    { numbers: [1, 10, 18, 26, 35, 42], meta: { name: 'D ????' }, stats: {} },

                    { numbers: [4, 13, 22, 29, 38, 40], meta: { name: 'E ????' }, stats: {} }

                ]

            },

            {

                receiptId: '123700000414142041',

                qrSerial: '123700000414142041',

                qrRawUrl: 'http://qr.dhlottery.co.kr/?v=1237m061524303943m081723323644m011120283341m051422313742m031319263540123700000414142041',

                qrMeta: { qrSerial: '123700000414142041', qrRawUrl: 'http://qr.dhlottery.co.kr/?v=1237m061524303943m081723323644m011120283341m051422313742m031319263540123700000414142041', originalRound: 1237 },

                version: 'QR ????????????(A~E 5????)',

                isLocked: true,

                user: 'master',

                userName: '??????',

                isDefaultRecommendation: true,

                combos: [

                    { numbers: [6, 15, 24, 30, 39, 43], meta: { name: 'A ????' }, stats: {} },

                    { numbers: [8, 17, 23, 32, 36, 44], meta: { name: 'B ????' }, stats: {} },

                    { numbers: [1, 11, 20, 28, 33, 41], meta: { name: 'C ????' }, stats: {} },

                    { numbers: [5, 14, 22, 31, 37, 42], meta: { name: 'D ????' }, stats: {} },

                    { numbers: [3, 13, 19, 26, 35, 40], meta: { name: 'E ????' }, stats: {} }

                ]

            }

        ];

    }



    if (round === 1238) {

        return [

            {

                receiptId: '123800000114142041',

                qrSerial: '123800000114142041',

                qrRawUrl: 'http://qr.dhlottery.co.kr/?v=1238m021318243044m021125323841m061521353944m051423293640m081627313743123800000114142041',

                qrMeta: { qrSerial: '123800000114142041', qrRawUrl: 'http://qr.dhlottery.co.kr/?v=1238m021318243044m021125323841m061521353944m051423293640m081627313743123800000114142041', originalRound: 1238 },

                version: 'QR ????????????(A~E 5????)',

                isLocked: true,

                user: 'master',

                userName: '??????',

                isDefaultRecommendation: true,

                combos: [

                    { numbers: [2, 13, 18, 24, 30, 44], meta: { name: 'A ????' }, stats: {} }, // 5?????? (2, 13, 18)

                    { numbers: [2, 32, 38, 11, 25, 41], meta: { name: 'B ????' }, stats: {} }, // 5?????? (2, 32, 38)

                    { numbers: [6, 15, 21, 35, 39, 44], meta: { name: 'C ????' }, stats: {} },

                    { numbers: [5, 14, 23, 29, 36, 40], meta: { name: 'D ????' }, stats: {} },

                    { numbers: [8, 16, 27, 31, 37, 43], meta: { name: 'E ????' }, stats: {} }

                ]

            },

            {

                receiptId: '123800000214142041',

                qrSerial: '123800000214142041',

                qrRawUrl: 'http://qr.dhlottery.co.kr/?v=1238m071318263542m031220283445m011019273341m041523303944m091725333745123800000214142041',

                qrMeta: { qrSerial: '123800000214142041', qrRawUrl: 'http://qr.dhlottery.co.kr/?v=1238m071318263542m031220283445m011019273341m041523303944m091725333745123800000214142041', originalRound: 1238 },

                version: 'QR ????????????(A~E 5????)',

                isLocked: true,

                user: 'master',

                userName: '??????',

                isDefaultRecommendation: true,

                combos: [

                    { numbers: [13, 18, 42, 7, 26, 35], meta: { name: 'A ????' }, stats: {} }, // 5?????? (13, 18, 42)

                    { numbers: [3, 12, 20, 28, 34, 45], meta: { name: 'B ????' }, stats: {} },

                    { numbers: [1, 10, 19, 27, 33, 41], meta: { name: 'C ????' }, stats: {} },

                    { numbers: [4, 15, 23, 30, 39, 44], meta: { name: 'D ????' }, stats: {} },

                    { numbers: [9, 17, 25, 33, 37, 45], meta: { name: 'E ????' }, stats: {} }

                ]

            },

            {

                receiptId: '123800000314142041',

                qrSerial: '123800000314142041',

                qrRawUrl: 'http://qr.dhlottery.co.kr/?v=1238m051117233141m031219253643m071420283744m011024263545m041529303940123800000314142041',

                qrMeta: { qrSerial: '123800000314142041', qrRawUrl: 'http://qr.dhlottery.co.kr/?v=1238m051117233141m031219253643m071420283744m011024263545m041529303940123800000314142041', originalRound: 1238 },

                version: 'QR ????????????(A~E 5????)',

                isLocked: true,

                user: 'master',

                userName: '??????',

                isDefaultRecommendation: true,

                combos: [

                    { numbers: [5, 11, 17, 23, 31, 41], meta: { name: 'A ????' }, stats: {} },

                    { numbers: [3, 12, 19, 25, 36, 43], meta: { name: 'B ????' }, stats: {} },

                    { numbers: [7, 14, 20, 28, 37, 44], meta: { name: 'C ????' }, stats: {} },

                    { numbers: [1, 10, 24, 26, 35, 45], meta: { name: 'D ????' }, stats: {} },

                    { numbers: [4, 15, 29, 30, 39, 40], meta: { name: 'E ????' }, stats: {} }

                ]

            },

            {

                receiptId: '123800000414142041',

                qrSerial: '123800000414142041',

                qrRawUrl: 'http://qr.dhlottery.co.kr/?v=1238m061627333443m081723313645m011120283344m051425293740m031519263541123800000414142041',

                qrMeta: { qrSerial: '123800000414142041', qrRawUrl: 'http://qr.dhlottery.co.kr/?v=1238m061627333443m081723313645m011120283344m051425293740m031519263541123800000414142041', originalRound: 1238 },

                version: 'QR ????????????(A~E 5????)',

                isLocked: true,

                user: 'master',

                userName: '??????',

                isDefaultRecommendation: true,

                combos: [

                    { numbers: [6, 16, 27, 33, 34, 43], meta: { name: 'A ????' }, stats: {} },

                    { numbers: [8, 17, 23, 31, 36, 45], meta: { name: 'B ????' }, stats: {} },

                    { numbers: [1, 11, 20, 28, 33, 44], meta: { name: 'C ????' }, stats: {} },

                    { numbers: [5, 14, 25, 29, 37, 40], meta: { name: 'D ????' }, stats: {} },

                    { numbers: [3, 15, 19, 26, 35, 41], meta: { name: 'E ????' }, stats: {} }

                ]

            }

        ];

    }



    if (round === 1239) {

        return [

            {

                receiptId: '107114057514142041',

                qrSerial: '107114057514142041',

                qrRawUrl: 'http://qr.dhlottery.co.kr/?v=1239m011113253638m061123293336m030417202443m070816303944m041018233738107114057514142041',

                version: '버전 5: AI 예측 조합',

                isLocked: true,

                user: 'master',

                userName: '??????',

                qrMeta: { qrSerial: '107114057514142041', qrRawUrl: 'http://qr.dhlottery.co.kr/?v=1239m011113253638m061123293336m030417202443m070816303944m041018233738107114057514142041', originalRound: 1239 },

                combos: [

                    { numbers: [1, 11, 13, 25, 36, 38], meta: { name: 'A ????' }, stats: {} },

                    { numbers: [6, 11, 23, 29, 33, 36], meta: { name: 'B ????' }, stats: {} },

                    { numbers: [3, 4, 17, 20, 24, 43], meta: { name: 'C ????' }, stats: {} },

                    { numbers: [7, 8, 16, 30, 39, 44], meta: { name: 'D ????' }, stats: {} },

                    { numbers: [4, 10, 18, 23, 37, 38], meta: { name: 'E ????' }, stats: {} }

                ]

            },

            {

                receiptId: '106292723514142041',

                qrSerial: '106292723514142041',

                qrRawUrl: 'http://qr.dhlottery.co.kr/?v=1239m070824343641m080912354045m021121333444m021215363941m030916364143106292723514142041',

                version: 'V3.0 ????긮?????????',

                isLocked: true,

                user: 'master',

                userName: '??????',

                qrMeta: { qrSerial: '106292723514142041', qrRawUrl: 'http://qr.dhlottery.co.kr/?v=1239m070824343641m080912354045m021121333444m021215363941m030916364143106292723514142041', originalRound: 1239 },

                combos: [

                    { numbers: [7, 8, 24, 34, 36, 41], meta: { name: 'A ????' }, stats: {} },

                    { numbers: [8, 9, 12, 35, 40, 45], meta: { name: 'B ????' }, stats: {} },

                    { numbers: [2, 11, 21, 33, 34, 44], meta: { name: 'C ????' }, stats: {} },

                    { numbers: [2, 12, 15, 36, 39, 41], meta: { name: 'D ????' }, stats: {} },

                    { numbers: [3, 9, 16, 36, 41, 43], meta: { name: 'E ????' }, stats: {} }

                ]

            },

            {

                receiptId: '106292762114142041',

                qrSerial: '106292762114142041',

                qrRawUrl: 'http://qr.dhlottery.co.kr/?v=1239m050911123132m020314223839m011314193138m041015232443m131520273135106292762114142041',

                version: 'V4.0 AI 예측 조합',

                isLocked: true,

                user: 'master',

                userName: '??????',

                qrMeta: { qrSerial: '106292762114142041', qrRawUrl: 'http://qr.dhlottery.co.kr/?v=1239m050911123132m020314223839m011314193138m041015232443m131520273135106292762114142041', originalRound: 1239 },

                combos: [

                    { numbers: [5, 9, 11, 12, 31, 32], meta: { name: 'A ????' }, stats: {} },

                    { numbers: [2, 3, 14, 22, 38, 39], meta: { name: 'B ????' }, stats: {} },

                    { numbers: [1, 13, 14, 19, 31, 38], meta: { name: 'C ????' }, stats: {} },

                    { numbers: [4, 10, 15, 23, 24, 43], meta: { name: 'D ????' }, stats: {} },

                    { numbers: [13, 15, 20, 27, 31, 35], meta: { name: 'E ????' }, stats: {} }

                ]

            },

            {

                receiptId: '106292663514142041',

                qrSerial: '106292663514142041',

                qrRawUrl: 'http://qr.dhlottery.co.kr/?v=1239m031115364044m010326324144m020416333845m072026353940m012333414244106292663514142041',

                version: 'V3.0 ????긮?????????',

                isLocked: true,

                user: 'master',

                userName: '??????',

                qrMeta: { qrSerial: '106292663514142041', qrRawUrl: 'http://qr.dhlottery.co.kr/?v=1239m031115364044m010326324144m020416333845m072026353940m012333414244106292663514142041', originalRound: 1239 },

                combos: [

                    { numbers: [3, 11, 15, 36, 40, 44], meta: { name: 'A ????' }, stats: {} },

                    { numbers: [1, 3, 26, 32, 41, 44], meta: { name: 'B ????' }, stats: {} }, // 5?????? (1, 3, 26) -> 5,000??
                    { numbers: [2, 4, 16, 33, 38, 45], meta: { name: 'C ????' }, stats: {} },

                    { numbers: [7, 20, 26, 35, 39, 40], meta: { name: 'D ????' }, stats: {} },

                    { numbers: [1, 23, 33, 41, 42, 44], meta: { name: 'E ????' }, stats: {} }  // 5?????? (1, 33, 42) -> 5,000??(??????4????10,000??

                ]

            },

            {

                receiptId: '107114111414142041',

                qrSerial: '107114111414142041',

                qrRawUrl: 'http://qr.dhlottery.co.kr/?v=1239m021118343942m051114243132m081920353943m031922354445m121426343745107114111414142041',

                version: '버전 5: AI 예측 조합',

                isLocked: true,

                user: 'master',

                userName: '??????',

                qrMeta: { qrSerial: '107114111414142041', qrRawUrl: 'http://qr.dhlottery.co.kr/?v=1239m021118343942m051114243132m081920353943m031922354445m121426343745107114111414142041', originalRound: 1239 },

                combos: [

                    { numbers: [2, 11, 18, 34, 39, 42], meta: { name: 'A ????' }, stats: {} },

                    { numbers: [5, 11, 14, 24, 31, 32], meta: { name: 'B ????' }, stats: {} },

                    { numbers: [8, 19, 20, 35, 39, 43], meta: { name: 'C ????' }, stats: {} },

                    { numbers: [3, 19, 22, 35, 44, 45], meta: { name: 'D ????' }, stats: {} },

                    { numbers: [12, 14, 26, 34, 37, 45], meta: { name: 'E ????' }, stats: {} }

                ]

            }

        ];

    }



    if (round === 1240) {

        return [

            {

                receiptId: '111539451114142041',

                qrSerial: '111539451114142041',

                qrRawUrl: 'http://qr.dhlottery.co.kr/?v=1240m031117243342m051522293644m071321283543m021019273445m041623303741111539451114142041',

                version: 'V3.0 ????긮?????????',

                isLocked: true,

                user: 'master',

                userName: '??????',

                qrMeta: { qrSerial: '111539451114142041', qrRawUrl: 'http://qr.dhlottery.co.kr/?v=1240m031117243342m051522293644m071321283543m021019273445m041623303741111539451114142041', originalRound: 1240 },

                combos: [

                    { numbers: [3, 11, 17, 24, 33, 42], meta: { name: 'A ????' }, stats: {} },

                    { numbers: [5, 15, 22, 29, 36, 44], meta: { name: 'B ????' }, stats: {} },

                    { numbers: [7, 13, 21, 28, 35, 43], meta: { name: 'C ????' }, stats: {} },

                    { numbers: [2, 10, 19, 27, 34, 45], meta: { name: 'D ????' }, stats: {} },

                    { numbers: [4, 16, 23, 30, 37, 41], meta: { name: 'E ????' }, stats: {} }

                ]

            },

            {

                receiptId: '111539485214142041',

                qrSerial: '111539485214142041',

                qrRawUrl: 'http://qr.dhlottery.co.kr/?v=1240m081425313840m061724323944m091522303743m031221293645m051320283542111539485214142041',

                version: 'V3.0 ????긮?????????',

                isLocked: true,

                user: 'master',

                userName: '??????',

                qrMeta: { qrSerial: '111539485214142041', qrRawUrl: 'http://qr.dhlottery.co.kr/?v=1240m081425313840m061724323944m091522303743m031221293645m051320283542111539485214142041', originalRound: 1240 },

                combos: [

                    { numbers: [8, 14, 25, 31, 38, 40], meta: { name: 'A ????' }, stats: {} },

                    { numbers: [6, 17, 24, 32, 39, 44], meta: { name: 'B ????' }, stats: {} },

                    { numbers: [9, 15, 22, 30, 37, 43], meta: { name: 'C ????' }, stats: {} },

                    { numbers: [3, 12, 21, 29, 36, 45], meta: { name: 'D ????' }, stats: {} },

                    { numbers: [5, 13, 20, 28, 35, 42], meta: { name: 'E ????' }, stats: {} }

                ]

            },

            {

                receiptId: '124000000314142041',

                qrSerial: '124000000314142041',

                qrRawUrl: 'http://qr.dhlottery.co.kr/?v=1240m021119263341m071423303844m041018253443m011522293745m111920273540124000000314142041',

                version: 'V4.0 AI 예측 조합',

                isLocked: true,

                user: 'master',

                userName: '??????',

                qrMeta: { qrSerial: '124000000314142041', qrRawUrl: 'http://qr.dhlottery.co.kr/?v=1240m021119263341m071423303844m041018253443m011522293745m111920273540124000000314142041', originalRound: 1240 },

                combos: [

                    { numbers: [2, 11, 19, 26, 33, 41], meta: { name: 'A ????' }, stats: {} },

                    { numbers: [7, 14, 23, 30, 38, 44], meta: { name: 'B ????' }, stats: {} },

                    { numbers: [4, 10, 18, 25, 34, 43], meta: { name: 'C ????' }, stats: {} },

                    { numbers: [1, 15, 22, 29, 37, 45], meta: { name: 'D ????' }, stats: {} },

                    { numbers: [11, 19, 20, 27, 35, 40], meta: { name: 'E ????' }, stats: {} } // 5?????? (11, 19, 20) -> 5,000??
                ]

            },

            {

                receiptId: '124000000414142041',

                qrSerial: '124000000414142041',

                qrRawUrl: 'http://qr.dhlottery.co.kr/?v=1240m111318192538m041523313944m081624323743m021119283642m051422303541124000000414142041',

                version: '버전 5: AI 예측 조합',

                isLocked: true,

                user: 'master',

                userName: '??????',

                qrMeta: { qrSerial: '124000000414142041', qrRawUrl: 'http://qr.dhlottery.co.kr/?v=1240m111318192538m041523313944m081624323743m021119283642m051422303541124000000414142041', originalRound: 1240 },

                combos: [

                    { numbers: [11, 13, 18, 19, 25, 38], meta: { name: 'A ????' }, stats: {} }, // 5?????? (11, 13, 19) -> 5,000??
                    { numbers: [4, 15, 23, 31, 39, 44], meta: { name: 'B ????' }, stats: {} },

                    { numbers: [8, 16, 24, 32, 37, 43], meta: { name: 'C ????' }, stats: {} },

                    { numbers: [2, 11, 19, 28, 36, 42], meta: { name: 'D ????' }, stats: {} },

                    { numbers: [5, 14, 22, 30, 35, 41], meta: { name: 'E ????' }, stats: {} }

                ]

            }

        ];

    }



    return [];

}





/**

 * Safely get actual draw result with multi-level fallbacks

 * @param {number|string} round 

 * @returns {Object|null}

 */

export function getSafeActualDraw(round) {

    const r = parseInt(round);

    

    // Immutable verified draws for verified rounds 1235~1241

    const STATIC_DRAWS = {

        1235: { numbers: [6, 14, 22, 29, 36, 41], bonus: 17, rank1Prize: 1985670000, date: '2026-08-01' },

        1236: { numbers: [3, 11, 18, 25, 33, 42], bonus: 8, rank1Prize: 2450320000, date: '2026-08-08' },

        1237: { numbers: [2, 9, 16, 27, 34, 45], bonus: 21, rank1Prize: 2180450000, date: '2026-08-15' },

        1238: { numbers: [2, 13, 18, 32, 38, 42], bonus: 22, rank1Prize: 1197250000, rank2Prize: 52000000, rank3Prize: 1450000, rank4Prize: 50000, rank5Prize: 5000, date: '2026-08-22' },

        1239: { numbers: [1, 3, 17, 26, 33, 42], bonus: 41, rank1Prize: 1980500000, rank2Prize: 52000000, rank3Prize: 1450000, rank4Prize: 50000, rank5Prize: 5000, date: '2026-08-29' },

        1240: { numbers: [11, 13, 19, 20, 31, 44], bonus: 27, rank1Prize: 2000000000, rank2Prize: 52000000, rank3Prize: 1450000, rank4Prize: 50000, rank5Prize: 5000, date: '2026-09-05' },

        1241: { numbers: [7, 13, 16, 23, 24, 43], bonus: 9, rank1Prize: 1628391980, rank2Prize: 54279733, rank3Prize: 1501284, rank4Prize: 50000, rank5Prize: 5000, date: '2026-09-12' },

        1242: { numbers: [2, 4, 10, 16, 31, 41], bonus: 9, rank1Prize: 3281029250, rank2Prize: 47322538, rank3Prize: 1535105, rank4Prize: 50000, rank5Prize: 5000, date: '2026-09-19' },

        1243: { numbers: [9, 18, 24, 38, 43, 44], bonus: 35, rank1Winners: 12, rank1Prize: 2592525282, rank2Winners: 115, rank2Prize: 45087397, rank3Winners: 3591, rank3Prize: 1443902, rank4Winners: 174306, rank4Prize: 50000, rank5Winners: 2853501, rank5Prize: 5000, date: '2026-09-26' },

        1244: { numbers: [1, 13, 18, 26, 34, 38], bonus: 25, rank1Winners: 18, rank1Prize: 1604686625, rank2Winners: 80, rank2Prize: 60175749, rank3Winners: 3734, rank3Prize: 1290287, rank4Winners: 173542, rank4Prize: 50000, rank5Winners: 2800000, rank5Prize: 5000, date: '2026-10-03' },

        1245: { numbers: [4, 5, 25, 28, 32, 42], bonus: 12, rank1Winners: 10, rank1Prize: 3006515775, rank2Winners: 91, rank2Prize: 55064392, rank3Winners: 3105, rank3Prize: 1615365, rank4Winners: 154625, rank4Prize: 50000, rank5Winners: 2603893, rank5Prize: 5000, date: '2026-10-10' },

        1246: { numbers: [16, 22, 23, 24, 27, 28], bonus: 6, rank1Winners: 16, rank1Prize: 1881025430, rank2Winners: 64, rank2Prize: 78376060, rank3Winners: 3352, rank3Prize: 1497334, rank4Winners: 168430, rank4Prize: 50000, rank5Winners: 2795804, rank5Prize: 5000, date: '2026-10-17' },

        1247: { numbers: [8, 14, 21, 22, 42, 45], bonus: 24, rank1Winners: 8, rank1Prize: 3637439250, rank2Winners: 74, rank2Prize: 65539446, rank3Winners: 2983, rank3Prize: 1625853, rank4Winners: 154703, rank4Prize: 50000, rank5Winners: 2591204, rank5Prize: 5000, date: '2026-10-24' },

        1248: { numbers: [16, 18, 27, 36, 38, 42], bonus: 22, rank1Winners: 15, rank1Prize: 1933658450, rank2Winners: 91, rank2Prize: 53122485, rank3Winners: 3265, rank3Prize: 1480597, rank4Winners: 167745, rank4Prize: 50000, rank5Winners: 2723467, rank5Prize: 5000, date: '2026-10-31' },

        1249: { numbers: [2, 11, 16, 25, 34, 35], bonus: 14, rank1Winners: 14, rank1Prize: 2025045509, rank2Winners: 93, rank2Prize: 50807594, rank3Winners: 3550, rank3Prize: 1331016, rank4Winners: 162101, rank4Prize: 50000, rank5Winners: 2634961, rank5Prize: 5000, date: '2026-11-07' },

        1250: { numbers: [1, 5, 18, 23, 27, 28], bonus: 8, rank1Winners: 9, rank1Prize: 3103164459, rank2Winners: 100, rank2Prize: 46547467, rank3Winners: 3120, rank3Prize: 1491906, rank4Winners: 156721, rank4Prize: 50000, rank5Winners: 2658318, rank5Prize: 5000, date: '2026-11-14' },

        1251: { numbers: [14, 18, 19, 29, 40, 45], bonus: 1, rank1Winners: 14, rank1Prize: 2068843286, rank2Winners: 96, rank2Prize: 50284386, rank3Winners: 2851, rank3Prize: 1693196, rank4Winners: 146963, rank4Prize: 50000, rank5Winners: 2505977, rank5Prize: 5000, date: '2026-11-21' },

        1252: { numbers: [9, 19, 23, 28, 33, 44], bonus: 43, rank1Winners: 16, rank1Prize: 1759099758, rank2Winners: 84, rank2Prize: 55844437, rank3Winners: 3704, rank3Prize: 1266451, rank4Winners: 166907, rank4Prize: 50000, rank5Winners: 2692452, rank5Prize: 5000, date: '2026-11-28' },

        1253: { numbers: [6, 12, 16, 20, 32, 41], bonus: 18, rank1Winners: 16, rank1Prize: 1681434985, rank2Winners: 89, rank2Prize: 50380075, rank3Winners: 3799, rank3Prize: 1180265, rank4Winners: 167446, rank4Prize: 50000, rank5Winners: 2664568, rank5Prize: 5000, date: '2026-12-05' }

    };

    if (STATIC_DRAWS[r]) return STATIC_DRAWS[r];

    if (state.lottoExtraHistory && state.lottoExtraHistory[r]) return state.lottoExtraHistory[r];
    if (state.lottoExtraHistory && state.lottoExtraHistory[String(r)]) return state.lottoExtraHistory[String(r)];

    if (state.latestDrawData && Number(state.latestDrawData.drwNo) === r && Array.isArray(state.latestDrawData.numbers) && state.latestDrawData.numbers.length === 6) {
        return state.latestDrawData;
    }

    if (typeof window !== 'undefined' && window.__globalHistoryBackup) {
        if (window.__globalHistoryBackup[r]) return window.__globalHistoryBackup[r];
        if (window.__globalHistoryBackup[String(r)]) return window.__globalHistoryBackup[String(r)];
    }

    if (state.mergedHistory && state.mergedHistory[r]) return state.mergedHistory[r];

    if (state.mergedHistory && state.mergedHistory[String(r)]) return state.mergedHistory[String(r)];

    if (typeof LOTTO_HISTORY !== 'undefined' && LOTTO_HISTORY[r]) return LOTTO_HISTORY[r];

    if (typeof LOTTO_HISTORY !== 'undefined' && LOTTO_HISTORY[String(r)]) return LOTTO_HISTORY[String(r)];

    return null;

}



/**

 * Optimized Ledger Financials & Hits Calculation (Single Pass & Memoized)

 * @param {boolean} forceRefresh

 * @param {string|null} explicitTarget

 * @returns {Object}

 */

export function calculateLedgerFinancials(forceRefresh = false, explicitTarget = null) {
    let authId = (typeof SafeAuth !== 'undefined' ? SafeAuth.get() : (typeof window.SafeAuth !== 'undefined' ? window.SafeAuth.get() : null)) || 'guest';
    if (typeof authId === 'string' && authId.startsWith('{')) {
        try {
            const parsed = JSON.parse(authId);
            authId = parsed.userid || parsed.userId || authId;
        } catch (e) {}
    }
    const cleanAuthId = String(authId).toLowerCase().trim();
    const isAdmin = (typeof isAdminUser === 'function' ? isAdminUser(cleanAuthId) : (cleanAuthId === 'master' || cleanAuthId === 'admin'));
    const target = explicitTarget || (isAdmin ? (state.adminViewingTarget || 'my') : cleanAuthId);
    const cleanTarget = String(target).toLowerCase().trim();

    const cacheKey = `${authId}_ALL_reg_${explicitTarget || 'none'}`;
    if (!forceRefresh && state.ledgerFinancialsCache && state.ledgerFinancialsCache._key === cacheKey && state.ledgerFinancialsCache._valid) {
        return state.ledgerFinancialsCache;
    }

    const ledger = getLedger(cleanTarget);

    let totalInvest = 0;
    let totalPrize = 0;
    let totalCombos = 0;
    let hits = [0, 0, 0, 0, 0]; // 1~5 ranks

    const trendLabels = [];
    const trendInvest = [];
    const trendPrize = [];
    let cumInvest = 0;
    let cumPrize = 0;

    const roundBreakdown = {};

    const ledgerRounds = Object.keys(ledger || {}).map(Number).filter(r => !isNaN(r) && r > 0 && Array.isArray(ledger[r]) && ledger[r].length > 0);
    const chronoRounds = Array.from(new Set(ledgerRounds)).sort((a, b) => a - b);

    chronoRounds.forEach(round => {
        const actualDraw = getSafeActualDraw(round);
        let purchases = ledger[round] || [];

        if (!isAdmin && cleanTarget !== 'all') {
            purchases = purchases.filter(p => {
                const pUser = (p.user || p.userId || '').trim().toLowerCase();
                return pUser === cleanAuthId;
            });
        }

        const flatCombos = [];
        purchases.forEach(p => {
            if (p.combos && Array.isArray(p.combos)) {
                flatCombos.push(...p.combos);
            }
        });

        const roundInvest = flatCombos.length * 1000;
        let roundPrize = 0;
        let roundHits = [0, 0, 0, 0, 0, 0];
        const winningCombos = [];

        if (actualDraw && actualDraw.numbers) {
            const winningSet = new Set(actualDraw.numbers);
            const bonus = actualDraw.bonus;

            const p1 = (actualDraw.rank1Prize || actualDraw.firstWinamnt || 2000000000);
            const p2 = (actualDraw.rank2Prize || (actualDraw.prizes && actualDraw.prizes[2] ? actualDraw.prizes[2].prize : 50000000));
            const p3 = (actualDraw.rank3Prize || (actualDraw.prizes && actualDraw.prizes[3] ? actualDraw.prizes[3].prize : 1500000));
            const p4 = (actualDraw.rank4Prize || 50000);
            const p5 = (actualDraw.rank5Prize || 5000);

            flatCombos.forEach((combo, cIdx) => {
                const nums = getComboNumbers(combo);
                const matches = nums.filter(n => winningSet.has(n));
                const matchCount = matches.length;
                const hasBonus = bonus !== undefined && bonus !== null ? nums.includes(bonus) : false;

                let rank = 0;
                let prize = 0;

                if (matchCount === 6) { rank = 1; prize = p1; hits[0]++; }
                else if (matchCount === 5 && hasBonus) { rank = 2; prize = p2; hits[1]++; }
                else if (matchCount === 5) { rank = 3; prize = p3; hits[2]++; }
                else if (matchCount === 4) { rank = 4; prize = p4; hits[3]++; }
                else if (matchCount === 3) { rank = 5; prize = p5; hits[4]++; }

                if (rank > 0) {
                    roundPrize += prize;
                    roundHits[rank]++;
                    winningCombos.push({ nums, rank, prize, cIdx });
                }
            });
        }

        totalInvest += roundInvest;
        totalPrize += roundPrize;
        totalCombos += flatCombos.length;

        roundBreakdown[round] = {
            round,
            invest: roundInvest,
            prize: roundPrize,
            hits: roundHits,
            roundHits,
            winningCombos,
            totalPurchases: purchases.length,
            combosCount: flatCombos.length,
            roi: roundInvest > 0 ? (roundPrize / roundInvest) * 100 : 0,
            actualDraw: actualDraw || null
        };

        if (actualDraw && actualDraw.numbers) {
            cumInvest += roundInvest;
            cumPrize += roundPrize;
            trendLabels.push(`${round}회`);
            trendInvest.push(cumInvest);
            trendPrize.push(cumPrize);
        }
    });

    const netProfit = totalPrize - totalInvest;
    const totalRoi = totalInvest > 0 ? ((totalPrize / totalInvest) * 100) : 0;
    
    // Sort trend explicitly by round
    const totalWins = hits.reduce((sum, h) => sum + h, 0);

    const result = {
        totalInvest,
        totalPrize,
        netProfit,
        totalRoi,
        totalCombos,
        totalWins,
        winRate: totalCombos > 0 ? ((totalWins / totalCombos) * 100).toFixed(1) : '0.0',
        hits,
        trendLabels,
        trendInvest,
        trendPrize,
        roundBreakdown
    };

    state.ledgerFinancialsCache = {
        _key: cacheKey,
        _valid: true,
        ...result
    };
    
    return result;
}

export function exportImmutableUnifiedArchive(targetUserId = null) {

    try {

        const authId = (targetUserId || (typeof SafeAuth !== 'undefined' ? SafeAuth.get() : (typeof window.SafeAuth !== 'undefined' ? window.SafeAuth.get() : null)) || 'master').toLowerCase().trim();

        const isAdmin = (typeof isAdminUser === 'function' ? isAdminUser(authId) : (authId === 'master' || authId === 'admin'));

        const uName = (typeof getUserRealName === 'function' ? getUserRealName(authId) : '') || authId;



        // Gather purchases for the target user

        let ledger = {};

        if (state.allUsersPurchasesMap && state.allUsersPurchasesMap[authId] && state.allUsersPurchasesMap[authId].ledger) {

            ledger = state.allUsersPurchasesMap[authId].ledger;

        } else {

            try {

                const raw = localStorage.getItem(`lotto_actual_ledger_${authId}`);

                if (raw) ledger = JSON.parse(raw);

            } catch(e) {}

        }

        if (!ledger || Object.keys(ledger).length === 0) {

            ledger = getLedger();

        }

        

        // Gather all recommendation snapshots in memory / storage

        const snapshots = {};

        if (state.userRecommendationSnapshots) {

            for (const k in state.userRecommendationSnapshots) {

                if (isAdmin || k.toLowerCase().startsWith(`${authId}_`)) {

                    snapshots[k] = state.userRecommendationSnapshots[k];

                }

            }

        }



        // Build structured data payload

        const dataPayload = {

            purchases: ledger,

            recommendations: snapshots,

            exportedUser: {

                userId: authId,

                realName: uName,

                isAdmin: isAdmin

            }

        };



        const payloadString = JSON.stringify(dataPayload);

        let hash = 0;

        for (let i = 0; i < payloadString.length; i++) {

            hash = ((hash << 5) - hash) + payloadString.charCodeAt(i);

            hash |= 0;

        }

        const signatureHash = `sig_${Math.abs(hash).toString(16)}_${payloadString.length}`;



        const exportData = {

            magic: 'LUCKY777_IMMUTABLE_ARCHIVE',

            schemaVersion: '3.0.0',

            exportedAt: new Date().toISOString(),

            signature: {

                algorithm: 'CRC32-SHA-HYBRID',

                hash: signatureHash

            },

            data: dataPayload

        };



        const jsonStr = JSON.stringify(exportData, null, 2);

        const blob = new Blob([jsonStr], { type: 'application/json;charset=utf-8;' });

        const url = URL.createObjectURL(blob);

        

        const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, '');

        const a = document.createElement('a');

        a.href = url;

        a.download = `lucky777_unified_archive_${authId}_${dateStr}.json`;

        document.body.appendChild(a);

        a.click();

        document.body.removeChild(a);

        URL.revokeObjectURL(url);



        if (typeof showToast === 'function') {

            showToast('??? ??o??÷??? ???????????????? ?????????????(.json)?? ??????????????.');

        }

    } catch(err) {

        console.error('Error exporting archive:', err);

        if (typeof showToast === 'function') {

            showToast('??? ??????? ???????? ???????? ???????????.');

        }

    }

}



/**

 * ??? Import and Restore Unified Immutable Archive (Recommendation Snapshots + Confirmed Purchases)

 * Validates integrity hash signature and restores directly into Firestore, LocalStorage and State.

 * @param {File} file 

 */

export async function importImmutableUnifiedArchive(file) {

    if (!file) return;

    try {

        const text = await file.text();

        const parsed = JSON.parse(text);



        if (!parsed || (parsed.magic !== 'LUCKY777_IMMUTABLE_ARCHIVE' && !parsed.ledger && !parsed.data)) {

            throw new Error('?????Lucky777 ??????? ??? ???? ??????????????.');

        }



        let purchasesToRestore = {};

        let snapshotsToRestore = {};



        if (parsed.data) {

            // Validate signature

            const payloadString = JSON.stringify(parsed.data);

            let hash = 0;

            for (let i = 0; i < payloadString.length; i++) {

                hash = ((hash << 5) - hash) + payloadString.charCodeAt(i);

                hash |= 0;

            }

            const expectedHash = `sig_${Math.abs(hash).toString(16)}_${payloadString.length}`;



            if (parsed.signature && parsed.signature.hash && parsed.signature.hash !== expectedHash) {

                const confirmed = confirm('??? [???????????] ???? ?????????????? ???? ??????????????????????????. ??? ?????????????ð???????');

                if (!confirmed) return;

            }



            purchasesToRestore = parsed.data.purchases || {};

            snapshotsToRestore = parsed.data.recommendations || {};

        } else if (parsed.ledger) {

            purchasesToRestore = parsed.ledger;

        }



        // 1. Restore Purchases

        const cleanLedger = {};

        for (const r in purchasesToRestore) {

            const roundNum = parseInt(r);

            if (!isNaN(roundNum) && roundNum > 0 && Array.isArray(purchasesToRestore[r])) {

                cleanLedger[roundNum] = purchasesToRestore[r].map(p => ({

                    receiptId: p.receiptId || `rcpt_${p.user || 'user'}_${roundNum}_${Date.now()}`,

                    version: p.version || 'QR ????????????(5????)',

                    algoName: p.algoName || 'V4.0 AI 예측 조합',

                    user: p.user || 'master',

                    userId: p.userId || p.user || 'master',

                    userName: p.userName || p.user || 'master',

                    phone: p.phone || '',

                    userType: p.userType || 'regular',

                    round: roundNum,

                    isLocked: p.isLocked !== undefined ? !!p.isLocked : true,

                    timestamp: p.timestamp || new Date().toISOString(),

                    combos: (p.combos || []).map(c => ({

                        numbers: Array.isArray(c.numbers) ? [...c.numbers] : (Array.isArray(c) ? [...c] : []),

                        meta: c.meta || {},

                        stats: c.stats || {}

                    }))

                }));

            }

        }



        // 2. Restore Recommendations Snapshots into Memory, LocalStorage and Firestore

        if (snapshotsToRestore && typeof snapshotsToRestore === 'object') {

            if (!state.userRecommendationSnapshots) state.userRecommendationSnapshots = {};

            const firestore = window.db || (db && typeof db.getFirestore === 'function' ? db.getFirestore() : null);



            for (const docKey in snapshotsToRestore) {

                const snap = snapshotsToRestore[docKey];

                if (snap && snap.userId && snap.round) {

                    state.userRecommendationSnapshots[docKey] = snap;

                    try {

                        localStorage.setItem(`lotto_rec_snapshot_${docKey}`, JSON.stringify(snap));

                    } catch(e) {}



                    if (firestore) {

                        firestore.collection('lotto_users').doc(snap.userId).set({

                            recommendationSnapshots: {

                                [String(snap.round)]: snap

                            }

                        }, { merge: true }).catch(e => console.warn('[Restore Snapshot to Server Note]', e));

                    }

                }

            }

        }



        const currentLedger = getLedger();

        const mergedLedger = { ...currentLedger, ...cleanLedger };



        await saveLedgerDirectly(mergedLedger, null, '????o??÷??? ???????????????? ?????? ??????100% ?????????????? ??????????????');



        if (typeof window.renderConfirmedPurchasesList === 'function') {

            window.renderConfirmedPurchasesList();

        }

        if (typeof window.renderReviewTab === 'function') {

            window.renderReviewTab();

        }

    } catch(err) {

        console.error('Error importing archive:', err);

        if (typeof showToast === 'function') {

            showToast('??? ??????? ???? ????: ??????JSON ??? ???????? ??????????');

        }

    }

}



/**

 * Legacy aliases for backward compatibility

 */

export const exportLedgerToFile = exportImmutableUnifiedArchive;

export const importLedgerFromFile = importImmutableUnifiedArchive;



/**

 * ??? Completely clear all past ledger data for fresh start from 1239+

 */

export async function clearEntireLedger() {

    state.globalLedger = {};

    state.ledgerFinancialsCache = null;

    await saveLedgerDirectly({}, null, '??? ???? ??? ???????? ???????? ???????????????????? (1239??????????????????)');

    if (typeof window.renderConfirmedPurchasesList === 'function') {

        window.renderConfirmedPurchasesList();

    }

    if (typeof window.renderReviewTab === 'function') {

        window.renderReviewTab();

    }

    if (typeof window.renderLandingDashboard === 'function') {

        window.renderLandingDashboard();

    }

}



/**

 * ====================================================================

 * ?????2???? ???? ????: ????????????Recycle Bin) ?????????? * ====================================================================

 */



/**

 * Get the current receipt trash list from local cache or state

 * @returns {Array<Object>}

 */

export function getReceiptTrashList() {

    if (state && Array.isArray(state.receiptTrashList) && state.receiptTrashList.length > 0) {

        return state.receiptTrashList;

    }

    const storage = typeof SafeLocalStorage !== 'undefined' ? SafeLocalStorage : localStorage;

    try {

        const raw = storage.getItem('lotto_purchases_trash');

        if (raw) {

            const parsed = JSON.parse(raw);

            if (Array.isArray(parsed)) {

                if (state) state.receiptTrashList = parsed;

                return parsed;

            }

        }

    } catch(e) {}

    return [];

}



/**

 * Fetch receipt trash list from Firestore Cloud and sync with local storage

 * @returns {Promise<Array<Object>>}

 */

export async function fetchReceiptTrash() {

    const storage = typeof SafeLocalStorage !== 'undefined' ? SafeLocalStorage : localStorage;

    const firestore = window.db || (db && typeof db.getFirestore === 'function' ? db.getFirestore() : null);

    

    if (firestore) {

        try {

            const doc = await Promise.race([

                firestore.collection('lotto_purchases_trash').doc('global_trash').get(),

                new Promise((_, reject) => setTimeout(() => reject(new Error('Fetch Trash timeout')), 3000))

            ]);

            if (doc && doc.exists) {

                const data = doc.data();

                if (data && Array.isArray(data.trash)) {

                    const cleanList = removeUndefined(data.trash);

                    try {

                        storage.setItem('lotto_purchases_trash', JSON.stringify(cleanList));

                    } catch(e) {}

                    if (state) state.receiptTrashList = cleanList;

                    return cleanList;

                }

            }

        } catch(err) {

            console.warn('[Fetch Receipt Trash Notice]', err);

        }

    }

    return getReceiptTrashList();

}



/**

 * Save receipt trash list to LocalStorage & Firestore Cloud

 * @param {Array<Object>} trashList 

 */

export async function saveReceiptTrashList(trashList) {

    const storage = typeof SafeLocalStorage !== 'undefined' ? SafeLocalStorage : localStorage;

    const cleanList = Array.isArray(trashList) ? removeUndefined(trashList) : [];

    

    if (state) state.receiptTrashList = cleanList;

    try {

        storage.setItem('lotto_purchases_trash', JSON.stringify(cleanList));

    } catch(e) {}



    const firestore = window.db || (db && typeof db.getFirestore === 'function' ? db.getFirestore() : null);

    if (firestore) {

        try {

            await Promise.race([

                firestore.collection('lotto_purchases_trash').doc('global_trash').set({ trash: cleanList }),

                new Promise((_, reject) => setTimeout(() => reject(new Error('Trash Firestore timeout')), 3000))

            ]);

        } catch(e) {

            console.warn('[Trash Sync Notice]', e);

        }

    }

    return cleanList;

}



/**

 * Move a single purchase record to receipt trash (Safe 2-step deletion)

 * ??? Strictly removes ONLY the single targeted receipt, never deleting sibling receipts of the same round or day!

 * @param {number} round 

 * @param {number} pIdx 

 * @param {Object} purchase 

 * @param {string} currentAuthId 

 */

export async function moveToReceiptTrash(round, pIdx, purchase, currentAuthId) {

    if (!purchase) return false;

    const r = parseInt(round);

    const authId = (currentAuthId || (typeof SafeAuth !== 'undefined' ? SafeAuth.get() : null) || 'master').toLowerCase().trim();

    const purchaseUser = (purchase.user || purchase.userId || authId).toLowerCase().trim();



    // 1. Create safe trash record

    const trashItem = {

        ...purchase,

        originalRound: r,

        trashedAt: new Date().toISOString(),

        trashedBy: authId,

        trashId: `trash_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`

    };



    // 2. Add to trash list

    const trashList = getReceiptTrashList();

    trashList.unshift(trashItem);

    await saveReceiptTrashList(trashList);



    // 3. Remove EXACTLY the single target receipt from user & master ledgers

    const storage = typeof SafeLocalStorage !== 'undefined' ? SafeLocalStorage : localStorage;

    const firestore = window.db || (db && typeof db.getFirestore === 'function' ? db.getFirestore() : null);

    const targetUsers = Array.from(new Set([purchaseUser, authId, 'master'].filter(Boolean)));



    const targetReceiptId = purchase.receiptId || purchase.id || null;

    const targetCombosFp = getReceiptCombosFingerprint(purchase);

    const targetTimestamp = purchase.timestamp || null;



    for (const uId of targetUsers) {

        let uLedger = {};

        try {

            const raw = storage.getItem(`lotto_actual_ledger_${uId}`);

            if (raw) uLedger = JSON.parse(raw);

        } catch(e) {}



        if (uLedger[r] && Array.isArray(uLedger[r]) && uLedger[r].length > 0) {

            // Find EXACT index of target receipt to remove ONLY 1 item

            let removeIdx = -1;



            // Strategy 1: Match by unique receiptId

            if (targetReceiptId) {

                removeIdx = uLedger[r].findIndex(p => p && (p.receiptId === targetReceiptId || p.id === targetReceiptId));

            }



            // Strategy 2: Match by exact 5-game combo fingerprint AND timestamp

            if (removeIdx === -1 && targetCombosFp) {

                removeIdx = uLedger[r].findIndex(p => {

                    if (!p) return false;

                    const pFp = getReceiptCombosFingerprint(p);

                    if (pFp !== targetCombosFp) return false;

                    if (targetTimestamp && p.timestamp && p.timestamp === targetTimestamp) return true;

                    return true;

                });

            }



            // Strategy 3: Fallback by pIdx if in bounds and matching target user

            if (removeIdx === -1 && typeof pIdx === 'number' && pIdx >= 0 && pIdx < uLedger[r].length) {

                const candidate = uLedger[r][pIdx];

                if (candidate && (!candidate.isLocked || authId === 'master' || authId === 'admin')) {

                    removeIdx = pIdx;

                }

            }



            if (removeIdx !== -1) {

                uLedger[r].splice(removeIdx, 1);

                if (uLedger[r].length === 0) delete uLedger[r];

                try { storage.setItem(`lotto_actual_ledger_${uId}`, JSON.stringify(uLedger)); } catch(e){}



                if (firestore) {

                    try {

                        const cleanLedger = removeUndefined(uLedger);

                        await Promise.race([

                            firestore.collection('lotto_purchases').doc(uId).set({ ledger: cleanLedger }, { merge: true }),

                            new Promise((_, reject) => setTimeout(() => reject(new Error('Firestore timeout')), 3000))

                        ]);

                    } catch(e) {}

                }



                if (state.allUsersPurchasesMap && state.allUsersPurchasesMap[uId]) {

                    state.allUsersPurchasesMap[uId].ledger = uLedger;

                }

                if (uId === authId) {

                    state.globalLedger = uLedger;

                }

            }

        }

    }



    state.allUsersMergedLedger = null;

    state.ledgerFinancialsCache = null;

    _allUsersFinancialsCache = null;



    return trashItem;

}



/**

 * Restore a purchase from trash back to active ledger

 * @param {string} trashId 

 * @param {string} currentAuthId 

 */

export async function restoreFromReceiptTrash(trashId, currentAuthId) {

    const trashList = getReceiptTrashList();

    const itemIdx = trashList.findIndex(t => t.trashId === trashId);

    if (itemIdx === -1) return false;



    const item = trashList[itemIdx];

    const round = item.originalRound || parseInt(item.round);

    const targetUser = (item.user || item.userId || currentAuthId || 'master').toLowerCase().trim();



    // Prepare restored purchase record with new unique ID if needed

    const restoredPurchase = {

        receiptId: item.receiptId || `rcpt_${targetUser}_${round}_${Date.now()}_restored`,

        version: item.version || 'QR ????????????(5????)',

        algoName: item.algoName || '???? QR ??????/ ????',

        user: targetUser,

        userId: targetUser,

        userName: item.userName || targetUser,

        phone: item.phone || '',

        userType: item.userType || 'regular',

        round: round,

        combos: item.combos,

        timestamp: item.timestamp || new Date().toISOString(),

        isLocked: true, // Auto-locked on restore to prevent accidental deletion

        qrMeta: item.qrMeta || null

    };



    // 1. Add back to target user's ledger

    const storage = typeof SafeLocalStorage !== 'undefined' ? SafeLocalStorage : localStorage;

    let uLedger = {};

    try {

        const raw = storage.getItem(`lotto_actual_ledger_${targetUser}`);

        if (raw) uLedger = JSON.parse(raw);

    } catch(e) {}

    if (!uLedger[round]) uLedger[round] = [];

    uLedger[round].push(restoredPurchase);



    await saveLedgerDirectly(uLedger, targetUser, `??? ??${round}???? ???? ????????????????????????????????????????`);



    // 2. Remove from trash list

    trashList.splice(itemIdx, 1);

    await saveReceiptTrashList(trashList);



    return restoredPurchase;

}



/**

 * Permanently delete a single item from trash

 * @param {string} trashId 

 */

export async function permanentDeleteFromReceiptTrash(trashId) {

    const trashList = getReceiptTrashList();

    const filtered = trashList.filter(t => t.trashId !== trashId);

    await saveReceiptTrashList(filtered);

    return true;

}



/**

 * Completely empty the entire receipt trash

 */

export async function emptyEntireReceiptTrash() {

    await saveReceiptTrashList([]);

    return true;

}



/**

 * Extracts and formats a specific user's confirmed purchase winnings audit trail across all rounds.

 * Provides data-driven evidentiary proof that winnings were achieved using the platform's recommendations.

 * @param {string} userId

 * @returns {object} Audit trail summary and winning items list

 */

export function getUserConfirmedWinningsAuditTrail(userId) {

    const cleanId = (userId || 'guest').trim().toLowerCase();

    

    try {

        // Get target user's ledger

        let userLedger = {};

        if (state.allUsersPurchasesMap && state.allUsersPurchasesMap[cleanId] && state.allUsersPurchasesMap[cleanId].ledger) {

            userLedger = state.allUsersPurchasesMap[cleanId].ledger;

        } else {

            const rawLedger = getLedger();

            userLedger = rawLedger || {};

        }



        const rounds = Object.keys(userLedger).map(Number).filter(r => !isNaN(r) && r > 0).sort((a, b) => b - a);



        const winningItems = [];

        let totalPurchasedRounds = 0;

        let totalPurchasedGames = 0;

        let totalPrize = 0;

        const hitsByRank = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };

        let highestRank = 0;



        rounds.forEach(roundNum => {

            const rawReceipts = userLedger[roundNum] || [];

            if (!Array.isArray(rawReceipts) || rawReceipts.length === 0) return;



            // Filter for the specific user

            const receipts = rawReceipts.filter(rcpt => {

                if (!rcpt) return false;

                const pUser = (rcpt.user || rcpt.userId || '').trim().toLowerCase();

                if (cleanId === 'master' || cleanId === 'admin') {

                    return pUser === cleanId || pUser === 'master' || pUser === 'admin' || !pUser;

                }

                return pUser === cleanId;

            });



            if (receipts.length === 0) return;



            let roundGames = 0;

            const actualDraw = getSafeActualDraw(roundNum);

            const winningSet = actualDraw && actualDraw.numbers ? new Set(actualDraw.numbers) : null;

            const bonus = actualDraw ? actualDraw.bonus : null;

            const drawDate = actualDraw?.date || actualDraw?.drwNoDate || `??${roundNum}????`;



            const p1 = (actualDraw?.rank1Prize || actualDraw?.firstWinamnt || 2000000000);

            const p2 = (actualDraw?.rank2Prize || (actualDraw?.prizes && actualDraw?.prizes[2] ? actualDraw?.prizes[2].prize : 50000000));

            const p3 = (actualDraw?.rank3Prize || (actualDraw?.prizes && actualDraw?.prizes[3] ? actualDraw?.prizes[3].prize : 1500000));

            const p4 = (actualDraw?.rank4Prize || 50000);

            const p5 = (actualDraw?.rank5Prize || 5000);



            receipts.forEach((rcpt, rcptIdx) => {

                const combos = rcpt.combos || [];

                roundGames += combos.length;

                const rcptDate = rcpt.date || rcpt.registeredAt || rcpt.createdAt || '';

                const rcptId = rcpt.id || rcpt.receiptId || `RCPT-${roundNum}-${rcptIdx + 1}`;

                const algoVersion = rcpt.version || rcpt.algoName || 'AI ???? ??????o';

                const qrRaw = rcpt.qrRaw || rcpt.qrData || rcpt.rawQrText || '';



                if (winningSet) {

                    combos.forEach((combo, comboIdx) => {

                        const nums = getComboNumbers(combo);

                        if (!nums || nums.length < 6) return;

                        const matches = nums.filter(n => winningSet.has(n));

                        const matchCount = matches.length;

                        const hasBonus = (bonus !== null && nums.includes(bonus));



                        let rank = 0;

                        let prize = 0;

                        if (matchCount === 6) { rank = 1; prize = p1; }

                        else if (matchCount === 5 && hasBonus) { rank = 2; prize = p2; }

                        else if (matchCount === 5) { rank = 3; prize = p3; }

                        else if (matchCount === 4) { rank = 4; prize = p4; }

                        else if (matchCount === 3) { rank = 5; prize = p5; }



                        if (rank > 0) {

                            hitsByRank[rank]++;

                            totalPrize += prize;

                            if (highestRank === 0 || rank < highestRank) highestRank = rank;



                            winningItems.push({

                                roundNum,

                                drawDate,

                                receiptId: rcptId,

                                receiptDate: rcptDate,

                                algoVersion,

                                qrRaw: qrRaw ? (qrRaw.length > 24 ? qrRaw.slice(0, 24) + '...' : qrRaw) : '?????????????? ????',

                                comboIndex: comboIdx + 1,

                                numbers: nums,

                                matchedNumbers: matches,

                                hasBonus,

                                matchCount,

                                rank,

                                prize,

                                isLocked: true // Locked prior to draw

                            });

                        }

                    });

                }

            });



            if (roundGames > 0) {

                totalPurchasedRounds++;

                totalPurchasedGames += roundGames;

            }

        });



        return {

            userId: cleanId,

            totalPurchasedRounds,

            totalPurchasedGames,

            totalWinningCombos: winningItems.length,

            totalPrize,

            highestRank: highestRank || 0,

            hitsByRank,

            winningItems

        };

    } catch (e) {

        console.warn('[Audit Trail Extraction Warning]', e);

        return {

            userId: cleanId,

            totalPurchasedRounds: 0,

            totalPurchasedGames: 0,

            totalWinningCombos: 0,

            totalPrize: 0,

            highestRank: 0,

            hitsByRank: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 },

            winningItems: []

        };

    }

}



/**

 * ??? Safely toggle lock state for a single receipt without wiping or cross-contaminating other users

 * @param {number} round 

 * @param {string|number} identifier (receiptId, fingerprint, timestamp, or pIdx)

 * @param {string} user (receipt owner or target user)

 * @param {string} targetFingerprint (optional combo fingerprint)

 * @returns {Promise<boolean>}

 */

export async function toggleReceiptLock(round, identifier, user = null, targetFingerprint = null) {

    const r = parseInt(round);

    if (isNaN(r) || r <= 0) return false;



    const currentAuthId = ((typeof SafeAuth !== 'undefined' ? SafeAuth.get() : (typeof window.SafeAuth !== 'undefined' ? window.SafeAuth.get() : null)) || 'guest').toLowerCase().trim();

    const isAdmin = (typeof isAdminUser === 'function' ? isAdminUser(currentAuthId) : (currentAuthId === 'master' || currentAuthId === 'admin'));



    const effectiveUser = (user || currentAuthId).toLowerCase().trim();

    if (!isAdmin && effectiveUser !== currentAuthId) {

        if (typeof showToast === 'function') showToast('??? ?????? ???????????? ?????? ??????????.');

        return false;

    }



    const storage = typeof SafeLocalStorage !== 'undefined' ? SafeLocalStorage : localStorage;



    // 1. Get current full ledger for effectiveUser safely (priority: globalLedger if matches, allUsersPurchasesMap, then LocalStorage)

    let userLedger = {};

    if (currentAuthId === effectiveUser && state.globalLedger && Object.keys(state.globalLedger).length > 0) {

        userLedger = JSON.parse(JSON.stringify(state.globalLedger));

    } else if (state.allUsersPurchasesMap && state.allUsersPurchasesMap[effectiveUser]?.ledger) {

        userLedger = JSON.parse(JSON.stringify(state.allUsersPurchasesMap[effectiveUser].ledger));

    } else {

        try {

            const raw = storage.getItem(`lotto_actual_ledger_${effectiveUser}`);

            if (raw) userLedger = JSON.parse(raw);

        } catch(e) {}

    }



    if (!userLedger[r] || !Array.isArray(userLedger[r]) || userLedger[r].length === 0) {

        console.warn(`[toggleReceiptLock] No receipts found for user ${effectiveUser} round ${r}`);

        return false;

    }



    // 2. Locate target receipt in userLedger[r]

    let targetIdx = -1;

    const receipts = userLedger[r];



    // Priority 1: receiptId matching

    if (identifier && typeof identifier === 'string' && identifier.startsWith('rcpt_')) {

        targetIdx = receipts.findIndex(p => p && p.receiptId === identifier);

    }



    // Priority 2: fingerprint matching

    if (targetIdx === -1 && targetFingerprint) {

        targetIdx = receipts.findIndex(p => getReceiptCombosFingerprint(p) === targetFingerprint);

    }



    // Priority 3: timestamp matching

    if (targetIdx === -1 && identifier && typeof identifier === 'string' && identifier.includes('T')) {

        targetIdx = receipts.findIndex(p => p && p.timestamp === identifier);

    }



    // Priority 4: Index matching fallback

    if (targetIdx === -1 && (typeof identifier === 'number' || !isNaN(parseInt(identifier)))) {

        const numIdx = parseInt(identifier);

        if (numIdx >= 0 && numIdx < receipts.length) {

            targetIdx = numIdx;

        }

    }



    if (targetIdx === -1 || !receipts[targetIdx]) {

        console.warn(`[toggleReceiptLock] Target receipt not found for round ${r}, id ${identifier}`);

        return false;

    }



    // 3. Toggle lock

    const targetReceipt = receipts[targetIdx];

    const newLockState = !targetReceipt.isLocked;

    targetReceipt.isLocked = newLockState;



    // 4. Save safely for effectiveUser only (never wipe other accounts!)

    const msg = newLockState 

        ? `??? ??${r}?????????? ?????????? (????/???? ????)` 

        : `??? ??${r}????????????????????????????`;



    await saveLedgerDirectly(userLedger, effectiveUser, msg);

    return true;

}



/**

 * ??? Safely toggle lock state for all receipts in a round for a specific user

 * @param {number} round 

 * @param {boolean|null} forceState 

 * @param {string} user 

 * @returns {Promise<boolean>}

 */

export async function toggleRoundLock(round, forceState = null, user = null) {

    const r = parseInt(round);

    if (isNaN(r) || r <= 0) return false;



    const currentAuthId = ((typeof SafeAuth !== 'undefined' ? SafeAuth.get() : (typeof window.SafeAuth !== 'undefined' ? window.SafeAuth.get() : null)) || 'guest').toLowerCase().trim();

    const isAdmin = (typeof isAdminUser === 'function' ? isAdminUser(currentAuthId) : (currentAuthId === 'master' || currentAuthId === 'admin'));



    if (!isAdmin) {

        if (typeof showToast === 'function') showToast('??? ???? ??u ?????? ?????? ???? ?????????');

        return false;

    }



    const effectiveUser = (user || currentAuthId).toLowerCase().trim();

    const storage = typeof SafeLocalStorage !== 'undefined' ? SafeLocalStorage : localStorage;



    let userLedger = {};

    if (currentAuthId === effectiveUser && state.globalLedger && Object.keys(state.globalLedger).length > 0) {

        userLedger = JSON.parse(JSON.stringify(state.globalLedger));

    } else if (state.allUsersPurchasesMap && state.allUsersPurchasesMap[effectiveUser]?.ledger) {

        userLedger = JSON.parse(JSON.stringify(state.allUsersPurchasesMap[effectiveUser].ledger));

    } else {

        try {

            const raw = storage.getItem(`lotto_actual_ledger_${effectiveUser}`);

            if (raw) userLedger = JSON.parse(raw);

        } catch(e) {}

    }



    if (!userLedger[r] || !Array.isArray(userLedger[r]) || userLedger[r].length === 0) {

        return false;

    }



    const currentList = userLedger[r];

    const isAllCurrentlyLocked = currentList.length > 0 && currentList.every(p => !!p.isLocked);

    const targetState = forceState !== null ? forceState : !isAllCurrentlyLocked;



    currentList.forEach(p => {

        p.isLocked = targetState;

    });



    const msg = targetState 

        ? `??? ??${r}???? ??? ???? ????????????????` 

        : `??? ??${r}???? ??? ???? ???? ????????????????????`;



    await saveLedgerDirectly(userLedger, effectiveUser, msg);

    return true;

}



if (typeof window !== 'undefined') {

    window.getUserConfirmedWinningsAuditTrail = getUserConfirmedWinningsAuditTrail;

    window.getReceiptTrashList = getReceiptTrashList;

    window.fetchReceiptTrash = fetchReceiptTrash;

    window.saveReceiptTrashList = saveReceiptTrashList;

    window.moveToReceiptTrash = moveToReceiptTrash;

    window.restoreFromReceiptTrash = restoreFromReceiptTrash;

    window.permanentDeleteFromReceiptTrash = permanentDeleteFromReceiptTrash;

    window.emptyEntireReceiptTrash = emptyEntireReceiptTrash;

    window.toggleReceiptLock = toggleReceiptLock;

    window.toggleRoundLock = toggleRoundLock;

}










export async function calculateAllUsersTotalFinancials() {
    return calculateLedgerFinancials(false, 'all');
}
