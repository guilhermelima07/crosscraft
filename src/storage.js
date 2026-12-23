// =========================================================================
// STRUCTURED CFOP CROSS SKILL PROFILE STORAGE (v2, Supabase-Ready Schema)
// =========================================================================

import { getTodayDateKey } from './constants.js';

const STORAGE_KEY_V2 = 'crosscraft_profile_v2';
const STORAGE_KEY_V1 = 'crosscraft_stats_v1';

function createDefaultProfile() {
    return {
        version: 2,
        // Global headline counters
        solved: 0,
        streak: 0,
        bestStreak: 0,
        totalEffSum: 0,

        // 1. Plan & Submit — Planning Efficiency % by level
        plan: {
            solves: 0,
            perfects: 0,
            effSum: 0,
            byLevel: {
                '2-3': { solves: 0, effSum: 0 },
                '4':   { solves: 0, effSum: 0 },
                '5':   { solves: 0, effSum: 0 },
                '6':   { solves: 0, effSum: 0 },
                '7-8': { solves: 0, effSum: 0 }
            }
        },

        // 2. WCA 15s Blind — First-try clean solve accuracy under 15s
        blind15: {
            attempts: 0,
            cleanFirstTry: 0,
            inspectMsSum: 0,
            effSum: 0
        },

        // 3. Color Order & Relative Cross
        colorOrder: {
            hiddenAttempts: 0,
            hiddenRelativeSolved: 0,
            hiddenDirectSolved: 0,
            reflexQuestions: 0,
            reflexCorrect: 0,
            reflexMsSum: 0,
            reflexBestRoundMs: null
        },

        // 4. Best Cross Scout (Dual / Full CN)
        scout: {
            attempts: 0,
            optimalPicks: 0,
            dualAttempts: 0,
            dualCorrect: 0,
            cnAttempts: 0,
            cnCorrect: 0
        },

        // 5. Cross + 1 Tracker (Lookahead)
        lookahead: {
            attempts: 0,
            hits: 0
        },

        // Daily Ranked Runs keyed by UTC YYYY-MM-DD (maps directly to `daily_runs` table)
        dailyRuns: {},

        // Recent solves log (last 30 entries, maps directly to `solves` table)
        recentSolves: []
    };
}

export const SkillStore = {
    data: createDefaultProfile(),

    load() {
        const def = createDefaultProfile();
        try {
            const rawV2 = localStorage.getItem(STORAGE_KEY_V2);
            if (rawV2) {
                const parsed = JSON.parse(rawV2);
                if (parsed && typeof parsed === 'object') {
                    this.data = {
                        ...def,
                        ...parsed,
                        plan: {
                            ...def.plan,
                            ...(parsed.plan || {}),
                            byLevel: {
                                ...def.plan.byLevel,
                                ...((parsed.plan && parsed.plan.byLevel) || {})
                            }
                        },
                        blind15: { ...def.blind15, ...(parsed.blind15 || {}) },
                        colorOrder: { ...def.colorOrder, ...(parsed.colorOrder || {}) },
                        scout: { ...def.scout, ...(parsed.scout || {}) },
                        lookahead: { ...def.lookahead, ...(parsed.lookahead || {}) },
                        dailyRuns: parsed.dailyRuns || {},
                        recentSolves: Array.isArray(parsed.recentSolves) ? parsed.recentSolves.slice(0, 30) : []
                    };
                    return this.data;
                }
            }

            // Graceful migration from v1 stats
            const rawV1 = localStorage.getItem(STORAGE_KEY_V1);
            if (rawV1) {
                const v1 = JSON.parse(rawV1);
                if (v1 && typeof v1.solved === 'number') {
                    def.solved = v1.solved || 0;
                    def.streak = v1.streak || 0;
                    def.bestStreak = v1.streak || 0;
                    def.totalEffSum = v1.totalEffSum || 0;
                    def.plan.solves = v1.solved || 0;
                    def.plan.effSum = v1.totalEffSum || 0;
                }
            }
        } catch (_) {}
        this.data = def;
        this.save();
        return this.data;
    },

    save() {
        try {
            localStorage.setItem(STORAGE_KEY_V2, JSON.stringify(this.data));
        } catch (_) {}
    },

    resetAll() {
        this.data = createDefaultProfile();
        this.save();
    },

    pushRecentSolve(entry) {
        this.data.recentSolves.unshift({
            ...entry,
            createdAt: new Date().toISOString()
        });
        if (this.data.recentSolves.length > 30) {
            this.data.recentSolves.length = 30;
        }
    },

    recordPlanSolve({ difficulty, edgeCount, frontColor, htmCount, optimalPar, efficiencyPct, timeMs, isPerfect, mode = 'plan' }) {
        const d = this.data;
        d.solved++;
        d.totalEffSum += efficiencyPct;
        d.streak = isPerfect ? d.streak + 1 : 0;
        d.bestStreak = Math.max(d.bestStreak, d.streak);

        d.plan.solves++;
        d.plan.effSum += efficiencyPct;
        if (isPerfect) d.plan.perfects++;

        if (d.plan.byLevel[difficulty]) {
            d.plan.byLevel[difficulty].solves++;
            d.plan.byLevel[difficulty].effSum += efficiencyPct;
        }

        this.pushRecentSolve({
            mode,
            difficulty,
            edgeCount,
            frontColor,
            htmCount,
            optimalPar,
            efficiencyPct,
            timeMs,
            isPerfect
        });
        this.save();
    },

    recordBlind15Attempt({ cleanSolved, isPerfect, inspectMs, efficiencyPct, difficulty, frontColor, htmCount, optimalPar }) {
        const d = this.data;
        d.blind15.attempts++;
        d.blind15.inspectMsSum += Math.max(0, inspectMs || 0);

        if (cleanSolved) {
            d.blind15.cleanFirstTry++;
            d.blind15.effSum += efficiencyPct;
            d.solved++;
            d.totalEffSum += efficiencyPct;
            d.streak = isPerfect ? d.streak + 1 : d.streak + 1;
            d.bestStreak = Math.max(d.bestStreak, d.streak);
        } else {
            d.streak = 0;
        }

        this.pushRecentSolve({
            mode: 'blind15',
            difficulty,
            frontColor,
            htmCount,
            optimalPar,
            efficiencyPct: cleanSolved ? efficiencyPct : 0,
            timeMs: inspectMs,
            isPerfect: Boolean(cleanSolved && isPerfect),
            cleanSolved
        });
        this.save();
    },

    recordHiddenCentersAttempt({ solvedRelative, directAligned, efficiencyPct, htmCount, optimalPar, timeMs }) {
        const d = this.data;
        d.colorOrder.hiddenAttempts++;
        if (solvedRelative) {
            d.colorOrder.hiddenRelativeSolved++;
            if (directAligned) d.colorOrder.hiddenDirectSolved++;
            d.solved++;
            d.totalEffSum += efficiencyPct;
            d.streak = d.streak + 1;
            d.bestStreak = Math.max(d.bestStreak, d.streak);
        } else {
            d.streak = 0;
        }

        this.pushRecentSolve({
            mode: 'relative',
            htmCount,
            optimalPar,
            efficiencyPct: solvedRelative ? efficiencyPct : 0,
            timeMs,
            isPerfect: Boolean(solvedRelative && htmCount <= optimalPar),
            directAligned
        });
        this.save();
    },

    recordColorReflexRound({ totalQuestions, correctCount, avgMs }) {
        const d = this.data;
        d.colorOrder.reflexQuestions += totalQuestions;
        d.colorOrder.reflexCorrect += correctCount;
        d.colorOrder.reflexMsSum += Math.round(avgMs * totalQuestions);
        if (correctCount >= Math.ceil(totalQuestions * 0.8)) {
            if (d.colorOrder.reflexBestRoundMs === null || avgMs < d.colorOrder.reflexBestRoundMs) {
                d.colorOrder.reflexBestRoundMs = Math.round(avgMs);
            }
        }
        this.save();
    },

    recordScoutAttempt({ isDual, isOptimalPick, pickedColor, bestColors, pickedPar, bestPar }) {
        const d = this.data;
        d.scout.attempts++;
        if (isOptimalPick) {
            d.scout.optimalPicks++;
            d.streak++;
            d.bestStreak = Math.max(d.bestStreak, d.streak);
        } else {
            d.streak = 0;
        }
        if (isDual) {
            d.scout.dualAttempts++;
            if (isOptimalPick) d.scout.dualCorrect++;
        } else {
            d.scout.cnAttempts++;
            if (isOptimalPick) d.scout.cnCorrect++;
        }
        this.pushRecentSolve({
            mode: 'scout',
            pickedColor,
            bestColors,
            pickedPar,
            bestPar,
            isPerfect: isOptimalPick
        });
        this.save();
    },

    recordLookaheadAttempt({ hit, predictedSlot, actualSlot, moveCount }) {
        const d = this.data;
        d.lookahead.attempts++;
        if (hit) {
            d.lookahead.hits++;
            d.streak++;
            d.bestStreak = Math.max(d.bestStreak, d.streak);
        } else {
            d.streak = 0;
        }
        this.pushRecentSolve({
            mode: 'lookahead',
            predictedSlot,
            actualSlot,
            moveCount,
            isPerfect: hit
        });
        this.save();
    },

    recordDailyRun({ format, avgEfficiency, totalTimeMs, cleanCount, perfectCount, totalRounds }) {
        const dateKey = getTodayDateKey();
        const existing = this.data.dailyRuns[dateKey];
        // Keep the first official ranked run for today (or update if improved practice)
        const record = {
            ladderDate: dateKey,
            format,
            avgEfficiency,
            totalTimeMs,
            cleanCount,
            perfectCount,
            totalRounds,
            completedAt: new Date().toISOString()
        };
        if (!existing) {
            this.data.dailyRuns[dateKey] = record;
        } else if (cleanCount > existing.cleanCount || (cleanCount === existing.cleanCount && avgEfficiency > existing.avgEfficiency)) {
            this.data.dailyRuns[dateKey] = record;
        }
        this.save();
        return this.data.dailyRuns[dateKey];
    },

    getTodayDailyRun() {
        return this.data.dailyRuns[getTodayDateKey()] || null;
    },

    getSummaryMetrics() {
        const d = this.data;
        const avgPlanEff = d.plan.solves > 0 ? Math.round(d.plan.effSum / d.plan.solves) : null;
        const blindAcc = d.blind15.attempts > 0 ? Math.round((d.blind15.cleanFirstTry / d.blind15.attempts) * 100) : null;
        const blindAvgInspect = d.blind15.attempts > 0 ? (d.blind15.inspectMsSum / d.blind15.attempts / 1000).toFixed(1) : null;
        const reflexAcc = d.colorOrder.reflexQuestions > 0 ? Math.round((d.colorOrder.reflexCorrect / d.colorOrder.reflexQuestions) * 100) : null;
        const reflexAvgMs = d.colorOrder.reflexQuestions > 0 ? Math.round(d.colorOrder.reflexMsSum / d.colorOrder.reflexQuestions) : null;
        const hiddenAcc = d.colorOrder.hiddenAttempts > 0 ? Math.round((d.colorOrder.hiddenRelativeSolved / d.colorOrder.hiddenAttempts) * 100) : null;
        const scoutAcc = d.scout.attempts > 0 ? Math.round((d.scout.optimalPicks / d.scout.attempts) * 100) : null;
        const lookaheadAcc = d.lookahead.attempts > 0 ? Math.round((d.lookahead.hits / d.lookahead.attempts) * 100) : null;
        const globalAvgEff = d.solved > 0 ? Math.round(d.totalEffSum / d.solved) : null;

        return {
            solved: d.solved,
            streak: d.streak,
            bestStreak: d.bestStreak,
            globalAvgEff,
            avgPlanEff,
            planSolves: d.plan.solves,
            planByLevel: d.plan.byLevel,
            blindAcc,
            blindAttempts: d.blind15.attempts,
            blindAvgInspect,
            reflexAcc,
            reflexAvgMs,
            reflexQuestions: d.colorOrder.reflexQuestions,
            hiddenAcc,
            hiddenAttempts: d.colorOrder.hiddenAttempts,
            scoutAcc,
            scoutAttempts: d.scout.attempts,
            lookaheadAcc,
            lookaheadAttempts: d.lookahead.attempts,
            todayDaily: this.getTodayDailyRun(),
            dailyCount: Object.keys(d.dailyRuns).length
        };
    }
};
