// =========================================================================
// CROSSCRAFT 3D v2 — MAIN APPLICATION CONTROLLER
// Modes:
//   1. plan       -> Plan & Submit (2/3/4 Progressive Edges + Optional Hints)
//   2. blind15    -> WCA 15s Blind (Real 15s timer w/ 8s & 12s warnings -> Blind Entry)
//   3. colorOrder -> Hidden Centers (3D Relative Cross) + Color Reflex (10-Round Quiz)
//   4. scout      -> Best Cross Scout (Dual / Full CN + Bonus Solve)
//   5. lookahead  -> Cross + 1 Tracker (Neon F2L Corner Lookahead)
// Plus: Daily 5-Puzzle Ranked Run & CFOP Cross Skill Profile
// =========================================================================

import {
    ALL_CROSS_COLORS,
    COLOR_CSS,
    COLOR_DISPLAY_NAME,
    COLOR_HEX,
    COLOR_KEY_THEME,
    CROSS_SCHEMES,
    FACES,
    FACE_LABELS,
    MOVES,
    MOVE_NAME_TO_ID,
    SIDE_CYCLE,
    canonicalMoveToView,
    viewMoveToCanonical,
    viewFaceToCanonical,
    simplifyMoves,
    mulberry32,
    getTodayDateKey,
    getTodaySeed
} from './constants.js';
import { CrossSolver } from './solver.js';
import { SoundFX } from './audio.js';
import { SkillStore } from './storage.js';
import { Cube3D } from './cube3d.js';
import { ColorReflexController } from './modes/colorReflex.js';
import { BestCrossScoutController } from './modes/bestCrossScout.js';
import { CrossPlusOneController } from './modes/crossPlusOne.js';

const WCA_LIMIT_MS = 15000;
const DAILY_LADDER = [4, 5, 5, 6, 7];

const Game = {
    state: {
        mode: 'plan',             // 'plan' | 'blind15' | 'colorOrder' | 'scout' | 'lookahead'
        colorSubMode: 'hidden',   // 'hidden' | 'reflex'
        edgeCount: 4,             // 2 | 3 | 4 (for Plan & Submit)
        guidedHints: false,       // Toggleable Guided Hints in Plan & Submit

        difficulty: '2-3',        // '2-3' | '4' | '5' | '6' | '7-8'
        colorPref: 'white',       // 'white' | 'yellow' | 'dual' | 'cn'
        activeCrossColor: 'white',
        yRot: 0,                  // 0..3 Front color rotation around Y
        focusMode: true,
        showLabels: true,
        swipeToTurn: false,
        soundOn: true,
        padCollapsed: false,

        // Current puzzle state
        scrambleMoves: [],
        initialCrossState: 0,
        currentCrossState: 0,
        optimalPar: 3,
        optimalSolution: [],      // Canonical move IDs
        planMoves: [],            // View-relative move IDs queued
        executingIndex: -1,
        hintMoveId: null,         // View-relative move ID for active hint
        puzzleAttempted: false,   // Used to ensure honest 1st-try accuracy in blind15/hidden

        // Lifecycle
        // 'planning' | 'wca-inspect' | 'blind-entry' | 'executing' | 'plan-missed' | 'solved' | 'replaying'
        phase: 'planning',
        timerStartMs: 0,
        elapsedMs: 0,
        timerRaf: null,

        // WCA 15s Blind countdown state
        wcaStartMs: 0,
        wcaInspectMs: 0,
        wcaWarned8: false,
        wcaWarned12: false,
        wcaRaf: null,

        // Daily Ranked Run session state
        dailyActive: false,
        dailyFormat: 'plan',      // 'plan' | 'blind15'
        dailyRound: 0,            // 0..4
        dailyResults: []
    },

    els: {},
    reflexCtrl: null,
    scoutCtrl: null,
    lookaheadCtrl: null,

    init() {
        try {
            this.cacheElements();
            SkillStore.load();

            if (typeof globalThis.THREE === 'undefined') {
                throw new Error('3D engine (Three.js) failed to load. Please check your connection.');
            }

            this.buildMovePad();
            this.bindEvents();

            Cube3D.init(this.els.viewportContainer, this.els.cubeCanvas, {
                isLockedForSwipe: () => this.isLockedForSwipe(),
                onCanonicalSwipe: (mId) => this.executeCanonicalSwipe(mId),
                onGestureUsed: () => this.hideGestureWhisper(),
                onCornerTap: (canonPos) => {
                    if (this.state.mode === 'lookahead' && this.lookaheadCtrl) {
                        this.lookaheadCtrl.selectSlotByCanonicalPos(canonPos);
                    }
                }
            });

            this.initSubControllers();

            // Compute exact BFS tables after first paint so spinner renders cleanly
            setTimeout(() => {
                try {
                    CrossSolver.init();
                    this.syncSettingsUI();
                    this.updateMovePadColors();
                    this.startNewPuzzle();
                    this.els.loadingOverlay.classList.add('hidden');
                } catch (innerErr) {
                    this.showFatalError(innerErr);
                }
            }, 30);
        } catch (err) {
            this.showFatalError(err);
        }
    },

    initSubControllers() {
        this.reflexCtrl = new ColorReflexController({
            overlayEl: this.els.reflexOverlay,
            onStatsChanged: () => this.syncSettingsUI(),
            onToast: (msg, tone) => this.showToast(msg, tone)
        });

        this.scoutCtrl = new BestCrossScoutController({
            panelEl: this.els.customModePanel,
            timerEl: this.els.timerDisplay,
            phaseEl: this.els.phaseLabel,
            onLoadCube: ({ crossColor, scrambleMoves, focusMode }) => {
                this.state.activeCrossColor = crossColor;
                this.state.scrambleMoves = scrambleMoves;
                Cube3D.crossColor = crossColor;
                Cube3D.focusMode = focusMode;
                Cube3D.blindHidden = false;
                Cube3D.hiddenSideCenters = false;
                Cube3D.activeEdgeCount = 4;
                Cube3D.setNeonCorner(null);
                Cube3D.setSlotMarkers(null, null);
                Cube3D.allowCornerTap = false;
                Cube3D.yRot = 0;
                this.state.yRot = 0;
                Cube3D.resetSolved();
                scrambleMoves.forEach((mId) => Cube3D.applyMoveInstant(mId));
                Cube3D.resetCamera();
                this.updateXRay();
                this.els.crossColorSwatch.style.backgroundColor = COLOR_CSS[crossColor];
                this.els.badgePar.textContent = 'CN Scout';
                this.els.badgeExtraSep.classList.add('hidden');
                this.els.badgeExtraText.classList.add('hidden');
            },
            onBonusSolve: (bonusPuzzle) => {
                // Jump straight into Plan & Submit on the winning scout color!
                this.scoutCtrl.stop();
                this.state.dailyActive = false;
                this.state.mode = 'plan';
                this.state.edgeCount = 4;
                this.syncSettingsUI();
                this.startCustomPlanPuzzle(bonusPuzzle);
                this.showToast(`🧠 Bonus Round: Plan the ${COLOR_DISPLAY_NAME[bonusPuzzle.crossColor]} cross!`, 'emerald');
            },
            onStatsChanged: () => this.syncSettingsUI(),
            onToast: (msg, tone) => this.showToast(msg, tone)
        });

        this.lookaheadCtrl = new CrossPlusOneController({
            panelEl: this.els.customModePanel,
            onLoadPuzzle: ({ crossColor, scrambleMoves, targetCornerHomePos, optimalPar }) => {
                this.state.activeCrossColor = crossColor;
                this.state.scrambleMoves = scrambleMoves;
                this.state.optimalPar = optimalPar;
                Cube3D.crossColor = crossColor;
                Cube3D.focusMode = this.state.focusMode;
                Cube3D.blindHidden = false;
                Cube3D.hiddenSideCenters = false;
                Cube3D.activeEdgeCount = 4;
                Cube3D.yRot = this.state.yRot;
                Cube3D.allowCornerTap = true;
                Cube3D.resetSolved();
                scrambleMoves.forEach((mId) => Cube3D.applyMoveInstant(mId));
                Cube3D.setNeonCorner(targetCornerHomePos);
                Cube3D.setSlotMarkers(null, null);
                this.renderFrontColorBar();
                this.updateXRay();
                this.els.crossColorSwatch.style.backgroundColor = COLOR_CSS[crossColor];
                this.els.badgePar.textContent = `Cross ${optimalPar}m`;
                this.els.badgeExtraSep.classList.remove('hidden');
                this.els.badgeExtraText.classList.remove('hidden');
                this.els.badgeExtraText.textContent = 'Track F2L';
                this.els.timerDisplay.textContent = 'LOOK';
                this.els.phaseLabel.textContent = 'CROSS+1';
            },
            onSelectSlotPreview: (predCanonPos, actualCanonPos) => {
                Cube3D.setSlotMarkers(predCanonPos, actualCanonPos);
            },
            onAnimateCross: ({ scrambleMoves, solutionMoves, onStep, onComplete }) => {
                Cube3D.resetSolved();
                scrambleMoves.forEach((mId) => Cube3D.applyMoveInstant(mId));
                let idx = 0;
                const step = () => {
                    if (this.state.mode !== 'lookahead') return;
                    if (idx >= solutionMoves.length) {
                        this.updateXRay();
                        if (onComplete) onComplete();
                        return;
                    }
                    if (onStep) onStep(idx);
                    const mId = solutionMoves[idx++];
                    SoundFX.playTurn(MOVES[mId].quarters === 2);
                    Cube3D.animateMove(mId, 340, () => {
                        this.updateXRay();
                        setTimeout(step, 200);
                    });
                };
                setTimeout(step, 220);
            },
            onStatsChanged: () => this.syncSettingsUI(),
            onToast: (msg, tone) => this.showToast(msg, tone)
        });
    },

    showFatalError(err) {
        const msg = (err && err.message) ? err.message : String(err);
        const overlay = document.getElementById('loading-overlay');
        if (overlay) {
            overlay.classList.remove('hidden');
            overlay.innerHTML = `
                <div class="max-w-xs text-center p-5 rounded-2xl bg-slate-900 border border-rose-500/50">
                    <div class="text-rose-400 font-bold text-sm mb-1.5">Engine Startup Error</div>
                    <div class="text-slate-300 text-xs leading-relaxed">${msg}</div>
                </div>`;
        }
    },

    cacheElements() {
        const $ = (id) => document.getElementById(id);
        this.els = {
            viewportContainer: $('viewport-container'),
            cubeCanvas: $('cube-canvas'),
            wcaProgressWrap: $('wca-progress-wrap'),
            wcaProgressBar: $('wca-progress-bar'),
            confettiLayer: $('confetti-layer'),
            reflexOverlay: $('reflex-overlay'),
            loadingOverlay: $('loading-overlay'),

            headerModePill: $('header-mode-pill'),
            btnDailyRun: $('btn-daily-run'),
            dailyBtnLabel: $('daily-btn-label'),
            btnProfile: $('btn-profile'),
            statStreak: $('stat-streak'),
            statStreakSheet: $('stat-streak-sheet'),
            statSolved: $('stat-solved'),
            statAvgEff: $('stat-avg-eff'),

            goalPill: $('goal-pill'),
            crossColorSwatch: $('cross-color-swatch'),
            badgePar: $('badge-par'),
            badgeExtraSep: $('badge-extra-sep'),
            badgeExtraText: $('badge-extra-text'),
            hoverPreviewPill: $('hover-preview-pill'),

            timerDisplay: $('timer-display'),
            phaseLabel: $('phase-label'),
            htmWrap: $('htm-wrap'),
            htmCount: $('htm-count'),

            centerBanner: $('center-banner'),
            centerBannerInner: $('center-banner-inner'),
            alignmentHint: $('alignment-hint'),
            gestureWhisper: $('gesture-whisper'),
            gestureWhisperText: $('gesture-whisper-text'),

            btnXrayPeek: $('btn-xray-peek'),
            xrayGrid: $('xray-grid'),
            xrayProgress: $('xray-progress'),

            btnZoomOut: $('btn-zoom-out'),
            btnZoomIn: $('btn-zoom-in'),
            btnPeekBottom: $('btn-peek-bottom'),
            btnResetCam: $('btn-reset-cam'),

            modeSubbar: $('mode-subbar'),
            moveStripRow: $('move-strip-row'),
            moveHistoryDisplay: $('move-history-display'),
            modeActionsBar: $('mode-actions-bar'),
            frontColorBar: $('front-color-bar'),
            frontActiveLabel: $('front-active-label'),
            frontColorButtons: $('front-color-buttons'),
            btnTogglePad: $('btn-toggle-pad'),
            iconPadChevron: $('icon-pad-chevron'),
            keypadWrapper: $('keypad-wrapper'),
            desktopModeDesc: $('desktop-mode-desc'),
            movePadHeaders: $('move-pad-headers'),
            movePad: $('move-pad'),
            customModePanel: $('custom-mode-panel'),
            bottomThumbBar: $('bottom-thumb-bar'),

            btnUndo: $('btn-undo'),
            btnResetSolve: $('btn-reset-solve'),
            retryBtnLabel: $('retry-btn-label'),
            btnWatchBestBar: $('btn-watch-best-bar'),
            btnNewScramble: $('btn-new-scramble'),

            // Settings Sheet
            settingsSheet: $('settings-sheet'),
            sheetBackdrop: $('sheet-backdrop'),
            sheetPanel: $('sheet-panel'),
            btnOpenSheet: $('btn-open-sheet'),
            btnOpenSheetPill: $('btn-open-sheet-pill'),
            btnCloseSheet: $('btn-close-sheet'),
            btnDoneSheet: $('btn-done-sheet'),
            difficultyWrapper: $('difficulty-wrapper'),
            selectDifficulty: $('select-difficulty'),
            selectColor: $('select-color'),
            btnFocusToggle: $('btn-focus-toggle'),
            btnLabelsToggle: $('btn-labels-toggle'),
            btnSwipeToggle: $('btn-swipe-toggle'),
            btnSoundToggle: $('btn-sound-toggle'),
            soundEmoji: $('sound-emoji'),

            // Result Modal
            resultModal: $('result-modal'),
            resBadge: $('res-badge'),
            resTitle: $('res-title'),
            resSubtitle: $('res-subtitle'),
            resYourMoves: $('res-your-moves'),
            resOptMoves: $('res-opt-moves'),
            resTimeLabel: $('res-time-label'),
            resTime: $('res-time'),
            resYourLabel: $('res-your-label'),
            resYourSeq: $('res-your-seq'),
            resOptLabel: $('res-opt-label'),
            resOptSeq: $('res-opt-seq'),
            dailySummaryBox: $('daily-summary-box'),
            dailySummaryStats: $('daily-summary-stats'),
            btnWatchOptimal: $('btn-watch-optimal'),
            btnModalNext: $('btn-modal-next'),
            btnModalRetry: $('btn-modal-retry'),

            // Daily Modal
            dailyModal: $('daily-modal'),
            dailyDateLabel: $('daily-date-label'),
            dailyTodayStatus: $('daily-today-status'),
            btnCloseDaily: $('btn-close-daily'),
            btnStartDailyPlan: $('btn-start-daily-plan'),
            btnStartDailyBlind: $('btn-start-daily-blind'),

            // Profile Modal
            profileModal: $('profile-modal'),
            profileContent: $('profile-content'),
            btnCloseProfile: $('btn-close-profile'),
            btnCloseProfileBottom: $('btn-close-profile-bottom'),
            btnResetStats: $('btn-reset-stats'),

            // Help Modal & Toast
            helpModal: $('help-modal'),
            btnHelp: $('btn-help'),
            btnCloseHelp: $('btn-close-help'),
            btnCloseHelpBottom: $('btn-close-help-bottom'),
            toastContainer: $('toast-container')
        };
    },

    // Build the 6-column arrow-free color-coded keypad (U, D, R, L, F, B)
    buildMovePad() {
        this.els.movePadHeaders.innerHTML = '';
        this.els.movePad.innerHTML = '';

        FACES.forEach((face) => {
            const hdr = document.createElement('div');
            hdr.className = 'flex items-center justify-center gap-1 text-[10px] font-bold tracking-tight truncate';
            hdr.dataset.faceHeader = face;
            hdr.innerHTML = `<span class="w-2 h-2 rounded-full shrink-0" data-face-dot="${face}"></span><span data-face-label="${face}">${FACE_LABELS[face]}</span>`;
            this.els.movePadHeaders.appendChild(hdr);
        });

        [0, 1, 2].forEach((turnIdx) => {
            FACES.forEach((face, fIdx) => {
                const mId = fIdx * 3 + turnIdx;
                const move = MOVES[mId];

                const btn = document.createElement('button');
                btn.type = 'button';
                btn.dataset.moveId = String(mId);
                btn.dataset.face = face;
                btn.className = 'move-btn rounded-xl py-2.5 sm:py-3 flex items-center justify-center leading-none';
                btn.innerHTML = `<span class="move-letter font-mono text-sm sm:text-base font-extrabold">${move.name}</span>`;

                btn.addEventListener('click', () => this.executeUserMove(mId));

                btn.addEventListener('mouseenter', () => {
                    if (window.matchMedia('(hover: hover)').matches) {
                        const isHiddenSide = this.isHiddenCentersActive() && face !== 'U' && face !== 'D';
                        const colorName = this.getViewFaceColor(face);
                        Cube3D.highlightFace(face, isHiddenSide ? 0x94a3b8 : COLOR_HEX[colorName]);
                        this.els.hoverPreviewPill.textContent = `${FACE_LABELS[face]} · ${move.name}`;
                        this.els.hoverPreviewPill.classList.remove('hidden');
                    }
                });
                btn.addEventListener('mouseleave', () => {
                    this.restoreHintHighlight();
                    this.els.hoverPreviewPill.classList.add('hidden');
                });

                this.els.movePad.appendChild(btn);
            });
        });
    },

    isHiddenCentersActive() {
        return this.state.mode === 'colorOrder' && this.state.colorSubMode === 'hidden';
    },

    isMoveEntryMode() {
        return (
            this.state.mode === 'plan' ||
            this.state.mode === 'blind15' ||
            this.isHiddenCentersActive()
        );
    },

    getActiveEdgeCount() {
        if (this.state.mode === 'plan' && !this.state.dailyActive) {
            return this.state.edgeCount;
        }
        return 4;
    },

    getViewFaceColor(viewFace) {
        const scheme = CROSS_SCHEMES[this.state.activeCrossColor] || CROSS_SCHEMES.white;
        const canonFace = viewFaceToCanonical(viewFace, this.state.yRot);
        return scheme[canonFace];
    },

    renderFrontColorBar() {
        const scheme = CROSS_SCHEMES[this.state.activeCrossColor] || CROSS_SCHEMES.white;
        const activeFrontColor = this.getViewFaceColor('F');
        const activeTheme = COLOR_KEY_THEME[activeFrontColor] || COLOR_KEY_THEME.white;

        this.els.frontActiveLabel.textContent = COLOR_DISPLAY_NAME[activeFrontColor] || activeFrontColor;
        this.els.frontActiveLabel.style.color = activeTheme.text;

        this.els.frontColorButtons.innerHTML = '';
        SIDE_CYCLE.forEach((canonFace, rotIdx) => {
            const colorName = scheme[canonFace];
            const cssColor = COLOR_CSS[colorName];
            const isActive = (this.state.yRot === rotIdx);

            const btn = document.createElement('button');
            btn.type = 'button';
            btn.title = `Hold ${COLOR_DISPLAY_NAME[colorName]} in Front (F)`;
            btn.className = isActive
                ? 'px-2 py-1 rounded-lg bg-slate-800 border border-cyan-400/80 shadow-sm flex items-center gap-1.5 transition-all'
                : 'px-2 py-1 rounded-lg bg-slate-900/70 hover:bg-slate-800 border border-slate-700/70 opacity-75 hover:opacity-100 flex items-center gap-1.5 transition-all';
            btn.innerHTML = `
                <span class="w-3.5 h-3.5 rounded-full border border-slate-950/60 shrink-0" style="background-color:${cssColor}"></span>
                <span class="hidden sm:inline text-[11px] font-bold" style="color:${(COLOR_KEY_THEME[colorName] || COLOR_KEY_THEME.white).text}">${COLOR_DISPLAY_NAME[colorName]}</span>
            `;
            btn.addEventListener('click', () => this.setFrontRotation(rotIdx));
            this.els.frontColorButtons.appendChild(btn);
        });
    },

    setFrontRotation(newYRot) {
        const st = this.state;
        if (st.phase === 'replaying' || st.phase === 'executing') return;
        if (this.isHiddenCentersActive()) return;
        if (st.mode === 'blind15' && st.phase === 'blind-entry') {
            this.showToast('Front orientation is locked during blind entry!', 'amber');
            return;
        }

        if (st.yRot === newYRot) {
            Cube3D.setViewRotation(newYRot, false);
            return;
        }

        if (st.phase === 'plan-missed') {
            this.editPlanAfterMiss(true);
        }

        st.yRot = newYRot;
        this.clearHint();
        Cube3D.setViewRotation(newYRot, false);
        this.renderFrontColorBar();
        this.updateMovePadColors();
        this.updateXRay();

        if (st.mode === 'lookahead' && this.lookaheadCtrl) {
            this.lookaheadCtrl.setViewRotation(newYRot);
        } else {
            this.updateHUD();
        }

        const frontName = COLOR_DISPLAY_NAME[this.getViewFaceColor('F')];
        this.showToast(`Front set to ${frontName} (F)`, 'cyan');
    },

    updateMovePadColors() {
        const hideSides = this.isHiddenCentersActive() || (this.state.mode === 'blind15' && this.state.phase === 'blind-entry');

        FACES.forEach((face) => {
            const isNeutral = hideSides && face !== 'U' && face !== 'D';
            const colorName = this.getViewFaceColor(face);
            const cssColor = isNeutral ? '#475569' : COLOR_CSS[colorName];
            const theme = isNeutral
                ? { text: '#cbd5e1', border: 'rgba(148, 163, 184, 0.24)' }
                : (COLOR_KEY_THEME[colorName] || COLOR_KEY_THEME.white);

            const dot = this.els.movePadHeaders.querySelector(`[data-face-dot="${face}"]`);
            const lbl = this.els.movePadHeaders.querySelector(`[data-face-label="${face}"]`);
            if (dot) dot.style.backgroundColor = cssColor;
            if (lbl) lbl.style.color = theme.text;
        });

        const buttons = this.els.movePad.querySelectorAll('button[data-face]');
        buttons.forEach((btn) => {
            const face = btn.dataset.face;
            const isNeutral = hideSides && face !== 'U' && face !== 'D';
            const colorName = this.getViewFaceColor(face);
            const theme = isNeutral
                ? { text: '#e2e8f0', border: 'rgba(148, 163, 184, 0.22)' }
                : (COLOR_KEY_THEME[colorName] || COLOR_KEY_THEME.white);
            const letterEl = btn.querySelector('.move-letter');
            if (letterEl) letterEl.style.color = theme.text;
            btn.style.borderColor = theme.border;
        });
    },

    bindEvents() {
        // Settings sheet open/close
        const openSheet = () => {
            this.els.settingsSheet.classList.remove('hidden');
            requestAnimationFrame(() => {
                this.els.sheetBackdrop.classList.remove('opacity-0');
                this.els.sheetPanel.classList.remove('translate-y-full', 'sm:translate-y-8');
            });
        };
        const closeSheet = () => {
            this.els.sheetBackdrop.classList.add('opacity-0');
            this.els.sheetPanel.classList.add('translate-y-full', 'sm:translate-y-8');
            setTimeout(() => this.els.settingsSheet.classList.add('hidden'), 230);
        };

        this.els.btnOpenSheet.addEventListener('click', openSheet);
        this.els.btnOpenSheetPill.addEventListener('click', openSheet);
        this.els.btnCloseSheet.addEventListener('click', closeSheet);
        this.els.btnDoneSheet.addEventListener('click', closeSheet);
        this.els.sheetBackdrop.addEventListener('click', closeSheet);

        // Mode tabs (desktop + sheet cards)
        document.querySelectorAll('[data-mode]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const newMode = btn.dataset.mode;
                this.switchMode(newMode);
                closeSheet();
            });
        });

        // Daily Ranked Run modal
        const closeDaily = () => this.els.dailyModal.classList.add('hidden');
        this.els.btnDailyRun.addEventListener('click', () => this.openDailyModal());
        this.els.btnCloseDaily.addEventListener('click', closeDaily);
        this.els.btnStartDailyPlan.addEventListener('click', () => {
            closeDaily();
            this.startDailyRankedRun('plan');
        });
        this.els.btnStartDailyBlind.addEventListener('click', () => {
            closeDaily();
            this.startDailyRankedRun('blind15');
        });

        // Skill Profile modal
        const closeProfile = () => this.els.profileModal.classList.add('hidden');
        this.els.btnProfile.addEventListener('click', () => this.openProfileModal());
        this.els.btnCloseProfile.addEventListener('click', closeProfile);
        this.els.btnCloseProfileBottom.addEventListener('click', closeProfile);
        this.els.btnResetStats.addEventListener('click', () => {
            SkillStore.resetAll();
            this.syncSettingsUI();
            this.renderProfileModal();
            this.showToast('Local CFOP Skill Profile reset', 'amber');
        });

        // Difficulty & Cross Color selectors
        this.els.selectDifficulty.addEventListener('change', (e) => {
            this.state.difficulty = e.target.value;
            this.syncSettingsUI();
            this.startNewPuzzle();
        });

        this.els.selectColor.addEventListener('change', (e) => {
            this.state.colorPref = e.target.value;
            this.syncSettingsUI();
            this.startNewPuzzle();
        });

        // Display, Touch & Audio toggles
        this.els.btnFocusToggle.addEventListener('click', () => {
            this.state.focusMode = !this.state.focusMode;
            if (this.state.mode !== 'scout') {
                Cube3D.focusMode = this.state.focusMode;
                Cube3D.refreshColors();
                this.updateXRay();
            }
            this.syncSettingsUI();
        });

        this.els.btnLabelsToggle.addEventListener('click', () => {
            this.state.showLabels = !this.state.showLabels;
            Cube3D.showLabels = this.state.showLabels;
            Cube3D.refreshColors();
            this.syncSettingsUI();
        });

        this.els.btnSwipeToggle.addEventListener('click', () => {
            this.state.swipeToTurn = !this.state.swipeToTurn;
            Cube3D.swipeToTurn = this.state.swipeToTurn;
            this.syncSettingsUI();
            this.showToast(
                this.state.swipeToTurn
                    ? '👆 Swipe Turns enabled'
                    : '👆 Swipe Turns off (drag orbits cube)',
                'cyan'
            );
        });

        this.els.btnSoundToggle.addEventListener('click', () => {
            this.state.soundOn = !this.state.soundOn;
            SoundFX.enabled = this.state.soundOn;
            this.syncSettingsUI();
        });

        // Mobile keypad collapse toggle
        this.els.btnTogglePad.addEventListener('click', () => {
            this.state.padCollapsed = !this.state.padCollapsed;
            this.els.keypadWrapper.classList.toggle('hidden', this.state.padCollapsed);
            this.els.iconPadChevron.style.transform = this.state.padCollapsed ? 'rotate(180deg)' : 'rotate(0deg)';
        });

        // Zoom, Peek D, Reset Camera
        this.els.btnZoomIn.addEventListener('click', () => Cube3D.zoomBy(-0.14));
        this.els.btnZoomOut.addEventListener('click', () => Cube3D.zoomBy(0.14));
        this.els.btnResetCam.addEventListener('click', () => Cube3D.resetCamera());

        const bindPeekHold = (el) => {
            const start = (e) => { e.preventDefault(); Cube3D.setPeekBottom(true); };
            const stop = () => Cube3D.setPeekBottom(false);
            el.addEventListener('pointerdown', start);
            el.addEventListener('pointerup', stop);
            el.addEventListener('pointerleave', stop);
            el.addEventListener('pointercancel', stop);
        };
        bindPeekHold(this.els.btnPeekBottom);
        bindPeekHold(this.els.btnXrayPeek);

        // Bottom thumb action bar
        this.els.btnUndo.addEventListener('click', () => this.undoMove());
        this.els.btnResetSolve.addEventListener('click', () => this.retryCurrentPuzzle());
        this.els.btnWatchBestBar.addEventListener('click', () => this.playOptimalReplay());
        this.els.btnNewScramble.addEventListener('click', () => this.advancePuzzle());

        // Custom event from Cross+1 Next button
        window.addEventListener('crosscraft:next-puzzle', () => this.advancePuzzle());

        // Result modal buttons
        this.els.btnWatchOptimal.addEventListener('click', () => {
            this.els.resultModal.classList.add('hidden');
            this.playOptimalReplay();
        });
        this.els.btnModalNext.addEventListener('click', () => {
            this.els.resultModal.classList.add('hidden');
            this.advancePuzzle();
        });
        this.els.btnModalRetry.addEventListener('click', () => {
            this.els.resultModal.classList.add('hidden');
            this.retryCurrentPuzzle();
        });

        // Help modal
        const closeHelp = () => this.els.helpModal.classList.add('hidden');
        this.els.btnHelp.addEventListener('click', () => this.els.helpModal.classList.remove('hidden'));
        this.els.btnCloseHelp.addEventListener('click', closeHelp);
        this.els.btnCloseHelpBottom.addEventListener('click', closeHelp);

        // Keyboard shortcuts for desktop speedcubers
        window.addEventListener('keydown', (e) => {
            if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
            if (e.code === 'Space') {
                e.preventDefault();
                Cube3D.setPeekBottom(true);
                return;
            }
            if (e.key === '+' || e.key === '=') { Cube3D.zoomBy(-0.12); return; }
            if (e.key === '-' || e.key === '_') { Cube3D.zoomBy(0.12); return; }

            if (!this.isMoveEntryMode()) return;

            if (e.key === 'Enter') {
                e.preventDefault();
                if (this.state.mode === 'blind15' && this.state.phase === 'wca-inspect') {
                    this.enterBlindPhase(false);
                } else if ((this.state.phase === 'planning' || this.state.phase === 'blind-entry') && this.state.planMoves.length > 0) {
                    this.submitPlan();
                } else if (this.state.phase === 'plan-missed') {
                    this.editPlanAfterMiss(false);
                }
                return;
            }

            if (e.key === 'Backspace' || (e.key === 'z' && (e.ctrlKey || e.metaKey))) {
                e.preventDefault();
                this.undoMove();
                return;
            }

            // Allow typing ' or 2 right after a face letter (e.g., l + ' -> L', d + 2 -> D2)
            if ((this.state.phase === 'planning' || this.state.phase === 'blind-entry') && this.state.planMoves.length > 0) {
                if (e.key === "'" || e.key === '2') {
                    e.preventDefault();
                    const lastId = this.state.planMoves[this.state.planMoves.length - 1];
                    const faceIdx = MOVES[lastId].faceIdx;
                    this.state.planMoves[this.state.planMoves.length - 1] = faceIdx * 3 + (e.key === "'" ? 1 : 2);
                    this.updateHUD();
                    return;
                }
            }

            const upper = e.key.toUpperCase();
            if (FACES.includes(upper)) {
                e.preventDefault();
                const suffix = e.shiftKey ? "'" : '';
                this.executeUserMove(MOVE_NAME_TO_ID[upper + suffix]);
            }
        });

        window.addEventListener('keyup', (e) => {
            if (e.code === 'Space') Cube3D.setPeekBottom(false);
        });
    },

    switchMode(newMode) {
        this.stopAllTimers();
        if (this.reflexCtrl) this.reflexCtrl.stop();
        if (this.scoutCtrl) this.scoutCtrl.stop();
        if (this.lookaheadCtrl) this.lookaheadCtrl.stop();

        this.state.dailyActive = false;
        this.state.mode = newMode;
        this.syncSettingsUI();
        this.startNewPuzzle();
    },

    startDailyRankedRun(format) {
        this.stopAllTimers();
        if (this.reflexCtrl) this.reflexCtrl.stop();
        if (this.scoutCtrl) this.scoutCtrl.stop();
        if (this.lookaheadCtrl) this.lookaheadCtrl.stop();

        this.state.dailyActive = true;
        this.state.dailyFormat = format; // 'plan' | 'blind15'
        this.state.dailyRound = 0;
        this.state.dailyResults = [];
        this.state.mode = format;
        this.state.edgeCount = 4;
        this.state.guidedHints = false;

        this.syncSettingsUI();
        this.startNewPuzzle();
        this.showToast(`📅 Daily Ranked (${format === 'blind15' ? 'WCA 15s Blind' : 'Plan & Submit'}) — Round 1/5!`, 'amber');
    },

    stopAllTimers() {
        this.stopTimer();
        this.stopWcaCountdown();
    },

    syncSettingsUI() {
        const st = this.state;
        const metrics = SkillStore.getSummaryMetrics();

        const modeNames = {
            plan: '🧠 Plan',
            blind15: '⏱️ 15s Blind',
            colorOrder: st.colorSubMode === 'reflex' ? '⚡ Reflex' : '🎨 Relative',
            scout: '🌈 CN Scout',
            lookahead: '👀 Cross+1'
        };
        const levelShort = {
            '2-3': 'Lv 1',
            '4': 'Lv 2',
            '5': 'Lv 3',
            '6': 'Lv 4',
            '7-8': 'Lv 5'
        };
        const modeDescs = {
            plan: 'Plan & Submit: Pick your Front color, queue your full cross plan (2/3/4 edges), and tap Submit to verify!',
            blind15: 'WCA 15s Blind: Inspect under a real 15-second clock (8s & 12s alerts), then enter your memorized cross blind.',
            colorOrder: st.colorSubMode === 'reflex'
                ? 'Color Reflex: Rapid-fire 10-round quiz to lock in WCA adjacent & opposite colors.'
                : 'Hidden Centers (3D): Side centers are blank gray — solve the cross in pure relative color order!',
            scout: 'Best Cross Scout: Scan a real 20-move scramble and spot the shortest cross color.',
            lookahead: 'Cross + 1 Tracker: Track the glowing neon F2L corner through the cross moves and predict its landing slot!'
        };

        if (st.dailyActive) {
            this.els.headerModePill.textContent = `📅 Daily ${st.dailyRound + 1}/5`;
        } else if (st.mode === 'scout' || (st.mode === 'colorOrder' && st.colorSubMode === 'reflex')) {
            this.els.headerModePill.textContent = modeNames[st.mode];
        } else {
            this.els.headerModePill.textContent = `${modeNames[st.mode]} · ${levelShort[st.difficulty]}`;
        }

        this.els.desktopModeDesc.textContent = modeDescs[st.mode];

        const diffDisabled = st.dailyActive || st.mode === 'scout' || (st.mode === 'colorOrder' && st.colorSubMode === 'reflex');
        this.els.difficultyWrapper.classList.toggle('opacity-40', diffDisabled);
        this.els.selectDifficulty.disabled = diffDisabled;

        // Daily button status
        if (st.dailyActive) {
            this.els.dailyBtnLabel.textContent = `${st.dailyRound + 1}/5`;
            this.els.btnDailyRun.className = 'px-2.5 py-1.5 rounded-xl bg-amber-500 text-slate-950 text-xs font-extrabold flex items-center gap-1 shadow-md shadow-amber-500/30 transition-colors';
        } else if (metrics.todayDaily) {
            this.els.dailyBtnLabel.textContent = 'Daily ✓';
            this.els.btnDailyRun.className = 'px-2.5 py-1.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/45 text-emerald-300 text-xs font-extrabold flex items-center gap-1 transition-colors';
        } else {
            this.els.dailyBtnLabel.textContent = 'Daily';
            this.els.btnDailyRun.className = 'px-2.5 py-1.5 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-400/45 text-amber-300 text-xs font-extrabold flex items-center gap-1 transition-colors';
        }

        // Stats display
        this.els.statStreak.textContent = `${metrics.streak}🔥`;
        this.els.statStreakSheet.textContent = `${metrics.streak}🔥`;
        this.els.statSolved.textContent = String(metrics.solved);
        this.els.statAvgEff.textContent = metrics.globalAvgEff !== null ? `${metrics.globalAvgEff}%` : '--';

        // Highlight active mode tabs
        document.querySelectorAll('.desktop-mode-tab').forEach((btn) => {
            const active = btn.dataset.mode === st.mode && !st.dailyActive;
            btn.className = active
                ? 'desktop-mode-tab px-2.5 py-1 rounded-lg text-xs font-bold bg-blue-600 text-white shadow-sm transition-all'
                : 'desktop-mode-tab px-2.5 py-1 rounded-lg text-xs font-semibold text-slate-400 hover:text-white transition-all';
        });

        document.querySelectorAll('.sheet-mode-btn').forEach((btn) => {
            const active = btn.dataset.mode === st.mode && !st.dailyActive;
            const spanCls = btn.dataset.mode === 'plan' ? 'col-span-2 ' : '';
            btn.className = active
                ? `sheet-mode-btn ${spanCls}p-2.5 rounded-2xl border border-cyan-400/80 bg-cyan-500/15 text-left transition-all`
                : `sheet-mode-btn ${spanCls}p-2.5 rounded-2xl border border-slate-800 bg-slate-950/70 hover:bg-slate-800/70 text-left transition-all`;
        });

        // Toggle buttons in Settings Sheet
        const setToggleStyle = (el, on) => {
            if (!el) return;
            el.className = on
                ? 'py-2.5 px-2 rounded-xl text-xs font-bold border border-cyan-400/70 bg-cyan-500/15 text-cyan-200 transition-all flex flex-col items-center gap-1'
                : 'py-2.5 px-2 rounded-xl text-xs font-bold border border-slate-800 bg-slate-950/70 text-slate-400 transition-all flex flex-col items-center gap-1';
        };
        setToggleStyle(this.els.btnFocusToggle, st.focusMode);
        setToggleStyle(this.els.btnLabelsToggle, st.showLabels);
        setToggleStyle(this.els.btnSwipeToggle, st.swipeToTurn);
        setToggleStyle(this.els.btnSoundToggle, st.soundOn);
        if (this.els.soundEmoji) {
            this.els.soundEmoji.textContent = st.soundOn ? '🔊' : '🔇';
        }

        this.renderModeSubbar();
        this.syncDockVisibility();
    },

    renderModeSubbar() {
        const st = this.state;
        const el = this.els.modeSubbar;
        el.innerHTML = '';

        if (st.dailyActive) {
            const fmtName = st.dailyFormat === 'blind15' ? '⏱️ WCA 15s Blind' : '🧠 Plan & Submit';
            el.innerHTML = `
                <div class="flex items-center gap-1.5 text-xs font-extrabold text-amber-300">
                    <span>📅 Daily Ranked · #${st.dailyRound + 1}/5</span>
                    <span class="text-[10px] px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-400/40 font-bold">${fmtName}</span>
                </div>
                <button id="btn-exit-daily" type="button" class="text-[11px] font-bold text-slate-400 hover:text-white px-2 py-1 rounded-lg bg-slate-900 border border-slate-800">
                    Exit Daily
                </button>
            `;
            el.querySelector('#btn-exit-daily').addEventListener('click', () => {
                st.dailyActive = false;
                this.syncSettingsUI();
                this.startNewPuzzle();
            });
            return;
        }

        if (st.mode === 'plan') {
            const edgeBtns = [2, 3, 4].map((cnt) => {
                const active = st.edgeCount === cnt;
                return `<button type="button" data-edge-cnt="${cnt}" class="px-2.5 py-1 rounded-lg text-[11px] font-extrabold transition-all ${active ? 'bg-blue-600 text-white shadow-sm' : 'text-slate-400 hover:text-white'}">${cnt} Edges</button>`;
            }).join('');

            const hintCls = st.guidedHints
                ? 'px-2.5 py-1 rounded-xl text-[11px] font-extrabold bg-emerald-500/20 border border-emerald-400/60 text-emerald-300 transition-all'
                : 'px-2.5 py-1 rounded-xl text-[11px] font-bold bg-slate-900/90 border border-slate-700/80 text-slate-400 hover:text-white transition-all';

            el.innerHTML = `
                <div class="inline-flex bg-slate-950/90 border border-slate-800 rounded-xl p-0.5">
                    ${edgeBtns}
                </div>
                <button id="btn-toggle-hints" type="button" class="${hintCls}">
                    💡 Hints ${st.guidedHints ? 'ON' : 'OFF'}
                </button>
            `;

            el.querySelectorAll('[data-edge-cnt]').forEach((btn) => {
                btn.addEventListener('click', () => {
                    const cnt = parseInt(btn.dataset.edgeCnt, 10);
                    if (cnt !== st.edgeCount) {
                        st.edgeCount = cnt;
                        this.syncSettingsUI();
                        this.startNewPuzzle();
                    }
                });
            });

            el.querySelector('#btn-toggle-hints').addEventListener('click', () => {
                st.guidedHints = !st.guidedHints;
                if (!st.guidedHints) this.clearHint();
                this.syncSettingsUI();
                this.renderModeActionBar();
                this.updateHUD();
            });
            return;
        }

        if (st.mode === 'blind15') {
            el.innerHTML = `
                <div class="flex items-center gap-1.5 text-[11px] font-bold text-amber-300">
                    <span>⏱️ WCA 15s Inspection</span>
                    <span class="text-slate-500">·</span>
                    <span class="text-slate-400">8s &amp; 12s alerts → Blind entry</span>
                </div>
            `;
            return;
        }

        if (st.mode === 'colorOrder') {
            const isHidden = st.colorSubMode === 'hidden';
            el.innerHTML = `
                <div class="w-full grid grid-cols-2 bg-slate-950/90 border border-slate-800 rounded-xl p-0.5 gap-1">
                    <button type="button" data-color-sub="hidden" class="py-1.5 rounded-lg text-xs font-extrabold transition-all ${isHidden ? 'bg-blue-600 text-white shadow-sm' : 'text-slate-400 hover:text-white'}">
                        🧩 Hidden Centers (3D)
                    </button>
                    <button type="button" data-color-sub="reflex" class="py-1.5 rounded-lg text-xs font-extrabold transition-all ${!isHidden ? 'bg-amber-500 text-slate-950 shadow-sm' : 'text-slate-400 hover:text-white'}">
                        ⚡ Color Reflex (10x)
                    </button>
                </div>
            `;
            el.querySelectorAll('[data-color-sub]').forEach((btn) => {
                btn.addEventListener('click', () => {
                    const sub = btn.dataset.colorSub;
                    if (sub !== st.colorSubMode) {
                        st.colorSubMode = sub;
                        this.syncSettingsUI();
                        this.startNewPuzzle();
                    }
                });
            });
            return;
        }

        if (st.mode === 'scout') {
            el.innerHTML = `
                <div class="text-[11px] font-bold text-cyan-300">
                    🌈 Full 20-move scramble — scan all sides &amp; spot the shortest cross!
                </div>
            `;
            return;
        }

        if (st.mode === 'lookahead') {
            el.innerHTML = `
                <div class="text-[11px] font-bold text-fuchsia-300">
                    👀 Track the glowing neon F2L corner through the cross moves below!
                </div>
            `;
        }
    },

    syncDockVisibility() {
        const st = this.state;
        const isMoveMode = this.isMoveEntryMode();
        const isReflex = st.mode === 'colorOrder' && st.colorSubMode === 'reflex';
        const isCustomPanel = st.mode === 'scout' || st.mode === 'lookahead';

        this.els.moveStripRow.classList.toggle('hidden', !isMoveMode);
        this.els.keypadWrapper.classList.toggle('hidden', !isMoveMode || st.padCollapsed);
        this.els.bottomThumbBar.classList.toggle('hidden', !isMoveMode);

        // Front color bar: shown in Plan, WCA 15s Blind, and Cross+1 (hidden in Hidden Centers, Reflex, Scout)
        const showFrontBar = st.mode === 'plan' || st.mode === 'blind15' || st.mode === 'lookahead';
        this.els.frontColorBar.classList.toggle('hidden', !showFrontBar);

        this.els.customModePanel.classList.toggle('hidden', !isCustomPanel);
        this.els.customModePanel.classList.toggle('flex', isCustomPanel);

        // X-Ray & HTM counter visibility
        const showXray = !isReflex && st.mode !== 'scout';
        this.els.btnXrayPeek.classList.toggle('hidden', !showXray);
        this.els.htmWrap.classList.toggle('hidden', !isMoveMode);
        this.els.wcaProgressWrap.classList.toggle('hidden', st.mode !== 'blind15');
        this.els.goalPill.classList.toggle('hidden', isReflex);

        // Retry button label
        if (this.els.retryBtnLabel) {
            this.els.retryBtnLabel.textContent = st.mode === 'blind15' ? 'Restart' : 'Clear';
        }
    },

    chooseCrossColor(rng) {
        const pref = this.state.colorPref;
        const r = rng || Math.random;
        if (pref === 'white') return 'white';
        if (pref === 'yellow') return 'yellow';
        if (pref === 'dual') return r() < 0.5 ? 'white' : 'yellow';
        return ALL_CROSS_COLORS[Math.floor(r() * ALL_CROSS_COLORS.length)];
    },

    chooseDepth(rng) {
        const r = rng || Math.random;
        if (this.state.dailyActive) {
            return DAILY_LADDER[this.state.dailyRound % DAILY_LADDER.length];
        }
        const diff = this.state.difficulty;
        if (diff === '2-3') return r() < 0.45 ? 2 : 3;
        if (diff === '7-8') return r() < 0.72 ? 7 : 8;
        return parseInt(diff, 10) || 4;
    },

    startCustomPlanPuzzle({ crossColor, scrambleMoves, initialCrossState, optimalPar, optimalSolution }) {
        this.stopAllTimers();
        this.clearHint();
        this.els.resultModal.classList.add('hidden');
        this.els.centerBanner.classList.add('hidden');
        this.els.alignmentHint.classList.add('hidden');

        this.state.activeCrossColor = crossColor;
        this.state.scrambleMoves = scrambleMoves;
        this.state.initialCrossState = initialCrossState;
        this.state.currentCrossState = initialCrossState;
        this.state.optimalPar = optimalPar;
        this.state.optimalSolution = optimalSolution;
        this.state.planMoves = [];
        this.state.executingIndex = -1;
        this.state.elapsedMs = 0;
        this.state.puzzleAttempted = false;
        this.state.phase = 'planning';

        Cube3D.crossColor = crossColor;
        Cube3D.yRot = this.state.yRot;
        Cube3D.focusMode = this.state.focusMode;
        Cube3D.blindHidden = false;
        Cube3D.hiddenSideCenters = false;
        Cube3D.activeEdgeCount = 4;
        Cube3D.setNeonCorner(null);
        Cube3D.setSlotMarkers(null, null);
        Cube3D.allowCornerTap = false;
        Cube3D.resetSolved();
        scrambleMoves.forEach((mId) => Cube3D.applyMoveInstant(mId));

        this.renderFrontColorBar();
        this.updateMovePadColors();
        this.renderModeActionBar();
        this.updateHUD();
        this.updateXRay();
        this.syncSettingsUI();
    },

    startNewPuzzle() {
        this.stopAllTimers();
        this.clearHint();
        this.els.resultModal.classList.add('hidden');
        this.els.centerBanner.classList.add('hidden');
        this.els.alignmentHint.classList.add('hidden');
        if (this.reflexCtrl) this.reflexCtrl.stop();
        if (this.scoutCtrl) this.scoutCtrl.stop();
        if (this.lookaheadCtrl) this.lookaheadCtrl.stop();

        const st = this.state;

        // Dispatch to specialized sub-controllers
        if (st.mode === 'colorOrder' && st.colorSubMode === 'reflex') {
            this.syncDockVisibility();
            this.reflexCtrl.start(st.colorPref);
            return;
        }

        if (st.mode === 'scout') {
            this.syncDockVisibility();
            const preferDual = st.colorPref === 'dual';
            this.scoutCtrl.start(preferDual);
            return;
        }

        if (st.mode === 'lookahead') {
            this.syncDockVisibility();
            const crossColor = this.chooseCrossColor();
            const rawDepth = this.chooseDepth();
            const cappedDepth = Math.max(2, Math.min(5, rawDepth));
            this.lookaheadCtrl.start({ crossColor, depth: cappedDepth, yRot: st.yRot });
            return;
        }

        // Standard 3D Move-Entry Modes: Plan & Submit, WCA 15s Blind, Hidden Centers
        let rng = Math.random;
        if (st.dailyActive) {
            rng = mulberry32(getTodaySeed() * 31 + st.dailyRound * 997);
        }

        st.activeCrossColor = this.chooseCrossColor(rng);
        const depth = this.chooseDepth(rng);
        const edgeCount = this.getActiveEdgeCount();
        const relativeOnly = this.isHiddenCentersActive();

        const puzzle = CrossSolver.generateScramble(depth, rng, { edgeCount, relativeOnly });

        st.scrambleMoves = puzzle.scrambleMoves;
        st.initialCrossState = puzzle.initialCrossState;
        st.currentCrossState = puzzle.initialCrossState;
        st.optimalPar = puzzle.optimalPar;
        st.optimalSolution = puzzle.optimalSolution;
        st.planMoves = [];
        st.executingIndex = -1;
        st.elapsedMs = 0;
        st.wcaInspectMs = 0;
        st.puzzleAttempted = false;
        st.phase = st.mode === 'blind15' ? 'wca-inspect' : 'planning';

        if (relativeOnly) {
            st.yRot = 0;
        }

        Cube3D.crossColor = st.activeCrossColor;
        Cube3D.yRot = st.yRot;
        Cube3D.focusMode = st.focusMode;
        Cube3D.blindHidden = false;
        Cube3D.hiddenSideCenters = relativeOnly;
        Cube3D.activeEdgeCount = edgeCount;
        Cube3D.setNeonCorner(null);
        Cube3D.setSlotMarkers(null, null);
        Cube3D.allowCornerTap = false;
        Cube3D.resetSolved();
        st.scrambleMoves.forEach((mId) => Cube3D.applyMoveInstant(mId));

        this.renderFrontColorBar();
        this.updateMovePadColors();
        this.renderModeActionBar();
        this.updateHUD();
        this.updateXRay();
        this.syncSettingsUI();

        if (st.mode === 'blind15') {
            this.startWcaCountdown();
        }
    },

    retryCurrentPuzzle() {
        const st = this.state;
        if (!this.isMoveEntryMode()) return;

        this.stopAllTimers();
        this.clearHint();
        this.els.resultModal.classList.add('hidden');
        this.els.centerBanner.classList.add('hidden');
        this.els.alignmentHint.classList.add('hidden');

        st.currentCrossState = st.initialCrossState;
        st.planMoves = [];
        st.executingIndex = -1;
        st.elapsedMs = 0;
        st.wcaInspectMs = 0;
        st.phase = st.mode === 'blind15' ? 'wca-inspect' : 'planning';

        Cube3D.blindHidden = false;
        Cube3D.hiddenSideCenters = this.isHiddenCentersActive();
        Cube3D.resetSolved();
        st.scrambleMoves.forEach((mId) => Cube3D.applyMoveInstant(mId));

        this.renderFrontColorBar();
        this.updateMovePadColors();
        this.renderModeActionBar();
        this.updateHUD();
        this.updateXRay();

        if (st.mode === 'blind15') {
            this.startWcaCountdown();
        }
    },

    editPlanAfterMiss(clearPlan) {
        const st = this.state;
        this.stopAllTimers();
        this.clearHint();
        this.els.centerBanner.classList.add('hidden');
        this.els.alignmentHint.classList.add('hidden');

        st.currentCrossState = st.initialCrossState;
        st.executingIndex = -1;
        if (clearPlan) st.planMoves = [];
        st.phase = st.mode === 'blind15' ? 'wca-inspect' : 'planning';

        Cube3D.blindHidden = false;
        Cube3D.hiddenSideCenters = this.isHiddenCentersActive();
        Cube3D.resetSolved();
        st.scrambleMoves.forEach((mId) => Cube3D.applyMoveInstant(mId));

        this.updateMovePadColors();
        this.renderModeActionBar();
        this.updateHUD();
        this.updateXRay();

        if (st.mode === 'blind15') {
            this.startWcaCountdown();
        }
    },

    advancePuzzle() {
        const st = this.state;
        if (st.dailyActive) {
            st.dailyRound++;
            if (st.dailyRound >= DAILY_LADDER.length) {
                st.dailyActive = false;
                st.dailyRound = 0;
                st.dailyResults = [];
                this.syncSettingsUI();
            }
        }
        this.startNewPuzzle();
    },

    // =========================================================================
    // WCA 15-SECOND INSPECTION COUNTDOWN
    // =========================================================================

    startWcaCountdown() {
        this.stopWcaCountdown();
        const st = this.state;
        st.wcaStartMs = performance.now();
        st.wcaWarned8 = false;
        st.wcaWarned12 = false;

        this.els.wcaProgressWrap.classList.remove('hidden');
        this.els.wcaProgressBar.style.width = '100%';
        this.els.wcaProgressBar.className = 'h-full bg-emerald-400 transition-colors duration-200';
        this.els.timerDisplay.className = 'font-mono text-lg sm:text-2xl font-extrabold tracking-tight text-emerald-300 drop-shadow-[0_2px_8px_rgba(0,0,0,0.85)] leading-none';

        const tick = (now) => {
            if (st.mode !== 'blind15' || st.phase !== 'wca-inspect') return;
            const elapsed = now - st.wcaStartMs;
            const remaining = Math.max(0, WCA_LIMIT_MS - elapsed);
            const pct = (remaining / WCA_LIMIT_MS) * 100;

            this.els.timerDisplay.textContent = `${(remaining / 1000).toFixed(1)}s`;
            this.els.wcaProgressBar.style.width = `${pct}%`;

            if (elapsed >= 8000 && !st.wcaWarned8) {
                st.wcaWarned8 = true;
                SoundFX.playWarning(8);
                this.els.wcaProgressBar.className = 'h-full bg-amber-400 transition-colors duration-200';
                this.els.timerDisplay.className = 'font-mono text-lg sm:text-2xl font-extrabold tracking-tight text-amber-400 drop-shadow-[0_2px_8px_rgba(0,0,0,0.85)] leading-none';
                this.showToast('⏱️ 8 SECONDS!', 'amber');
            }

            if (elapsed >= 12000 && !st.wcaWarned12) {
                st.wcaWarned12 = true;
                SoundFX.playWarning(12);
                this.els.wcaProgressBar.className = 'h-full bg-rose-500 transition-colors duration-200';
                this.els.timerDisplay.className = 'font-mono text-lg sm:text-2xl font-extrabold tracking-tight text-rose-400 drop-shadow-[0_2px_8px_rgba(0,0,0,0.85)] leading-none';
                this.showToast('🚨 12 SECONDS!', 'amber');
            }

            if (remaining <= 0) {
                this.enterBlindPhase(true);
                return;
            }

            st.wcaRaf = requestAnimationFrame(tick);
        };

        st.wcaRaf = requestAnimationFrame(tick);
    },

    stopWcaCountdown() {
        if (this.state.wcaRaf) {
            cancelAnimationFrame(this.state.wcaRaf);
            this.state.wcaRaf = null;
        }
    },

    enterBlindPhase(fromTimeout) {
        const st = this.state;
        if (st.mode !== 'blind15' || st.phase !== 'wca-inspect') return;
        this.stopWcaCountdown();

        st.wcaInspectMs = fromTimeout
            ? WCA_LIMIT_MS
            : Math.min(WCA_LIMIT_MS, Math.round(performance.now() - st.wcaStartMs));
        st.elapsedMs = st.wcaInspectMs;
        st.phase = 'blind-entry';

        Cube3D.blindHidden = true;
        Cube3D.refreshColors();
        this.updateMovePadColors();
        this.updateXRay();

        if (fromTimeout) {
            SoundFX.playWarning(15);
            this.showToast('🙈 15s Up! Stickers hidden — enter your plan!', 'amber');
        } else {
            SoundFX.playTurn(false);
        }

        this.els.wcaProgressBar.style.width = '0%';
        this.els.timerDisplay.className = 'font-mono text-lg sm:text-2xl font-extrabold tracking-tight text-white drop-shadow-[0_2px_8px_rgba(0,0,0,0.85)] leading-none';
        this.els.timerDisplay.textContent = `${(st.wcaInspectMs / 1000).toFixed(2)}s`;

        this.els.centerBannerInner.textContent = '🙈 BLIND ENTRY — ENTER MEMORIZED PLAN & SUBMIT';
        this.els.centerBanner.classList.remove('hidden');

        this.renderModeActionBar();
        this.updateHUD();
    },

    // =========================================================================
    // MOVE INPUT, HINTS & PLAN EXECUTION
    // =========================================================================

    isLockedForSwipe() {
        return true; // All v2 cognitive modes use Plan & Submit / specialized drills (drag orbits cube cleanly)
    },

    executeCanonicalSwipe(canonMoveId) {
        if (!this.isMoveEntryMode()) return;
        const viewMoveId = canonicalMoveToView(canonMoveId, this.state.yRot);
        this.executeUserMove(viewMoveId);
    },

    // Compute the exact canonical cross state after applying all currently queued planMoves
    getPlannedCanonicalState() {
        const st = this.state;
        const edgeCount = this.getActiveEdgeCount();
        let cur = st.initialCrossState;
        for (let i = 0; i < st.planMoves.length; i++) {
            const canonId = viewMoveToCanonical(st.planMoves[i], st.yRot);
            cur = CrossSolver.applyMove(cur, canonId, edgeCount);
        }
        return cur;
    },

    executeUserMove(mId) {
        const st = this.state;
        if (!this.isMoveEntryMode()) return;
        if (st.phase === 'replaying' || st.phase === 'executing' || st.phase === 'solved') return;

        // In WCA 15s Blind, typing a move during inspection immediately drops the blindfold!
        if (st.mode === 'blind15' && st.phase === 'wca-inspect') {
            this.enterBlindPhase(false);
        }

        if (st.phase === 'plan-missed') {
            this.editPlanAfterMiss(false);
            if (st.mode === 'blind15') this.enterBlindPhase(false);
        }

        if (st.mode !== 'blind15' && st.planMoves.length === 0 && st.elapsedMs === 0) {
            this.startTimer();
        }

        if (st.planMoves.length >= 20) {
            this.showToast('Max 20 moves per plan — try simplifying!', 'amber');
            return;
        }

        this.clearHint();
        SoundFX.playTurn(false);
        st.planMoves.push(mId);
        this.renderModeActionBar();
        this.updateHUD();
    },

    undoMove() {
        const st = this.state;
        if (!this.isMoveEntryMode()) return;
        if (st.phase === 'replaying' || st.phase === 'executing' || st.phase === 'solved') return;

        if (st.phase === 'plan-missed') {
            this.editPlanAfterMiss(false);
            return;
        }
        if (st.planMoves.length === 0) return;

        this.clearHint();
        st.planMoves.pop();
        SoundFX.playTurn(false);
        this.renderModeActionBar();
        this.updateHUD();
    },

    submitPlan() {
        const st = this.state;
        if (!this.isMoveEntryMode()) return;
        if (st.phase !== 'planning' && st.phase !== 'blind-entry') return;
        if (st.planMoves.length === 0) {
            this.showToast('Enter your planned moves first!', 'amber');
            return;
        }

        this.stopAllTimers();
        this.clearHint();
        st.phase = 'executing';
        st.currentCrossState = st.initialCrossState;
        st.executingIndex = -1;

        const edgeCount = this.getActiveEdgeCount();
        const isHidden = this.isHiddenCentersActive();

        // Uncover stickers / side centers so the player watches their plan execute live!
        Cube3D.blindHidden = false;
        Cube3D.hiddenSideCenters = false;
        Cube3D.resetSolved();
        st.scrambleMoves.forEach((id) => Cube3D.applyMoveInstant(id));
        this.updateMovePadColors();
        this.updateXRay();

        const frontName = COLOR_DISPLAY_NAME[this.getViewFaceColor('F')];
        this.els.centerBannerInner.textContent = isHidden
            ? '🎨 REVEALING CENTERS & RUNNING PLAN...'
            : `▶ RUNNING PLAN (Front: ${frontName})`;
        this.els.centerBanner.classList.remove('hidden');
        this.renderModeActionBar();
        this.updateHUD();

        const moves = [...st.planMoves];
        let idx = 0;

        const step = () => {
            if (st.phase !== 'executing') return;
            if (idx >= moves.length) {
                st.executingIndex = -1;
                this.updateXRay();
                this.evaluateSubmittedPlan(moves, edgeCount, isHidden);
                return;
            }

            st.executingIndex = idx;
            const viewMoveId = moves[idx++];
            const canonMoveId = viewMoveToCanonical(viewMoveId, st.yRot);
            st.currentCrossState = CrossSolver.applyMove(st.currentCrossState, canonMoveId, edgeCount);
            this.updateHUD();

            SoundFX.playTurn(MOVES[canonMoveId].quarters === 2);
            Cube3D.animateMove(canonMoveId, 230, () => {
                this.updateXRay();
                setTimeout(step, 100);
            });
        };

        setTimeout(step, 180);
    },

    evaluateSubmittedPlan(moves, edgeCount, isHidden) {
        const st = this.state;
        const firstTry = !st.puzzleAttempted;
        st.puzzleAttempted = true;

        if (isHidden) {
            const relRem = CrossSolver.getRelativeDistance(st.currentCrossState);
            if (relRem === 0) {
                const alignMove = CrossSolver.getAlignmentMove(st.currentCrossState);
                if (alignMove === null) {
                    this.handleSolved({ moves, directAligned: true, firstTry });
                } else {
                    // Valid Relative Cross! Auto-animate the final D alignment so the user sees it snap into place!
                    const alignName = MOVES[alignMove].name;
                    this.els.centerBannerInner.textContent = `✨ VALID RELATIVE CROSS! Aligning with ${alignName}`;
                    this.showToast(`✨ Valid Relative Cross! Auto-aligning with ${alignName}`, 'emerald');
                    setTimeout(() => {
                        if (st.phase !== 'executing') return;
                        SoundFX.playTurn(MOVES[alignMove].quarters === 2);
                        st.currentCrossState = CrossSolver.applyMove(st.currentCrossState, alignMove, 4);
                        Cube3D.animateMove(alignMove, 300, () => {
                            this.updateXRay();
                            this.handleSolved({ moves, directAligned: false, alignMoveName: alignName, firstTry });
                        });
                    }, 360);
                }
                return;
            }

            if (firstTry) {
                SkillStore.recordHiddenCentersAttempt({
                    solvedRelative: false,
                    directAligned: false,
                    efficiencyPct: 0,
                    htmCount: simplifyMoves(moves).length,
                    optimalPar: st.optimalPar,
                    timeMs: st.elapsedMs
                });
                this.syncSettingsUI();
            }
            this.handleMissedPlan(relRem, false);
            return;
        }

        const rem = CrossSolver.getDistance(st.currentCrossState, edgeCount);
        if (rem === 0) {
            this.handleSolved({ moves, firstTry });
            return;
        }

        // Missed! Record blind15 miss honestly on first try
        if (st.mode === 'blind15' && firstTry) {
            const simplified = simplifyMoves(moves);
            SkillStore.recordBlind15Attempt({
                cleanSolved: false,
                isPerfect: false,
                inspectMs: st.wcaInspectMs,
                efficiencyPct: 0,
                difficulty: st.difficulty,
                frontColor: this.getViewFaceColor('F'),
                htmCount: simplified.length,
                optimalPar: st.optimalPar
            });
            this.syncSettingsUI();
        }

        // If Daily Ranked 15s Blind missed, record round as missed so user can still advance through all 5 rounds
        const aligned = edgeCount === 4 && CrossSolver.isRelativeCrossAligned(st.currentCrossState);
        this.handleMissedPlan(rem, aligned);
    },

    handleMissedPlan(rem, isRelativeAligned) {
        const st = this.state;
        st.phase = 'plan-missed';
        this.els.centerBannerInner.textContent = isRelativeAligned
            ? '🤏 SO CLOSE! Off by 1 D-turn — tap Edit Plan'
            : `❌ MISSED (${rem} move${rem > 1 ? 's' : ''} left) — tap Edit Plan`;
        this.els.centerBanner.classList.remove('hidden');
        this.renderModeActionBar();
        this.updateHUD();
        this.showToast(
            isRelativeAligned
                ? "Almost! Add D, D' or D2 at the end!"
                : `${rem} move${rem > 1 ? 's' : ''} left — check the cube & Edit Plan!`,
            'amber'
        );
    },

    triggerHint() {
        const st = this.state;
        if (st.mode !== 'plan' || !st.guidedHints || st.dailyActive) return;
        if (st.phase !== 'planning') return;

        const edgeCount = this.getActiveEdgeCount();
        const plannedState = this.getPlannedCanonicalState();
        const sol = CrossSolver.solve(plannedState, edgeCount);
        if (sol.length === 0) {
            this.showToast('✅ Your queued plan already solves the cross — tap Submit!', 'emerald');
            return;
        }

        const nextViewMoveId = canonicalMoveToView(sol[0], st.yRot);
        const move = MOVES[nextViewMoveId];
        this.clearHint();
        st.hintMoveId = nextViewMoveId;

        const btn = this.els.movePad.querySelector(`button[data-move-id="${nextViewMoveId}"]`);
        if (btn) btn.classList.add('hint-glow');

        Cube3D.highlightFace(move.face, 0x10b981);
        SoundFX.playHint();
        this.showToast(`💡 Next optimal move: ${move.name} (${FACE_LABELS[move.face]})`, 'emerald');
    },

    clearHint() {
        if (this.state.hintMoveId !== null) {
            const btn = this.els.movePad.querySelector(`button[data-move-id="${this.state.hintMoveId}"]`);
            if (btn) btn.classList.remove('hint-glow');
            this.state.hintMoveId = null;
        }
        Cube3D.highlightFace(null);
    },

    restoreHintHighlight() {
        if (this.state.hintMoveId !== null) {
            Cube3D.highlightFace(MOVES[this.state.hintMoveId].face, 0x10b981);
        } else {
            Cube3D.highlightFace(null);
        }
    },

    playOptimalReplay() {
        const st = this.state;
        if (!this.isMoveEntryMode()) return;
        if (st.phase === 'replaying' || st.phase === 'executing') return;

        this.stopAllTimers();
        this.clearHint();

        const prevPhase = st.phase;
        st.phase = 'replaying';
        Cube3D.blindHidden = false;
        Cube3D.hiddenSideCenters = false;
        Cube3D.resetSolved();
        st.scrambleMoves.forEach((mId) => Cube3D.applyMoveInstant(mId));
        this.updateMovePadColors();
        this.updateXRay();

        const optCanonMoves = st.optimalSolution;
        const optViewText = optCanonMoves
            .map((id) => MOVES[canonicalMoveToView(id, st.yRot)].name)
            .join(' ');
        const labelPrefix = this.isHiddenCentersActive()
            ? '🎬 BEST RELATIVE'
            : `🎬 BEST (${COLOR_DISPLAY_NAME[this.getViewFaceColor('F')]} F)`;
        this.els.centerBannerInner.textContent = `${labelPrefix}: ${optViewText}`;
        this.els.centerBanner.classList.remove('hidden');

        let idx = 0;
        const step = () => {
            if (st.phase !== 'replaying') return;
            if (idx >= optCanonMoves.length) {
                this.updateXRay();
                setTimeout(() => {
                    if (st.phase === 'replaying') {
                        this.els.centerBanner.classList.add('hidden');
                        st.phase = prevPhase === 'solved' ? 'solved' : 'planning';
                        this.retryCurrentPuzzle();
                    }
                }, 1250);
                return;
            }
            const mId = optCanonMoves[idx++];
            SoundFX.playTurn(MOVES[mId].quarters === 2);
            Cube3D.animateMove(mId, 360, () => {
                this.updateXRay();
                setTimeout(step, 240);
            });
        };

        setTimeout(step, 320);
    },

    handleSolved({ moves, directAligned = true, alignMoveName = null, firstTry = true }) {
        const st = this.state;
        this.stopAllTimers();
        this.clearHint();
        st.phase = 'solved';
        this.els.centerBanner.classList.add('hidden');
        this.els.alignmentHint.classList.add('hidden');

        const simplified = simplifyMoves(moves);
        const yourCount = simplified.length;
        const optCount = st.optimalPar;
        const eff = Math.min(100, Math.round((optCount / Math.max(yourCount, 1)) * 100));
        const isPerfect = yourCount <= optCount;
        const timeMs = st.mode === 'blind15' ? st.wcaInspectMs : st.elapsedMs;

        // Record into SkillStore
        if (st.mode === 'blind15') {
            if (firstTry) {
                SkillStore.recordBlind15Attempt({
                    cleanSolved: true,
                    isPerfect,
                    inspectMs: st.wcaInspectMs,
                    efficiencyPct: eff,
                    difficulty: st.difficulty,
                    frontColor: this.getViewFaceColor('F'),
                    htmCount: yourCount,
                    optimalPar: optCount
                });
            }
        } else if (this.isHiddenCentersActive()) {
            if (firstTry) {
                SkillStore.recordHiddenCentersAttempt({
                    solvedRelative: true,
                    directAligned,
                    efficiencyPct: eff,
                    htmCount: yourCount,
                    optimalPar: optCount,
                    timeMs
                });
            }
        } else {
            SkillStore.recordPlanSolve({
                difficulty: st.difficulty,
                edgeCount: this.getActiveEdgeCount(),
                frontColor: this.getViewFaceColor('F'),
                htmCount: yourCount,
                optimalPar: optCount,
                efficiencyPct: eff,
                timeMs,
                isPerfect,
                mode: st.dailyActive ? 'daily' : 'plan'
            });
        }

        this.syncSettingsUI();
        SoundFX.playSolved(isPerfect);
        this.spawnConfetti();

        // Result Modal messaging
        if (this.isHiddenCentersActive()) {
            this.els.resBadge.textContent = directAligned ? '🎯 DIRECT RELATIVE MATCH!' : '🎨 VALID RELATIVE CROSS!';
            this.els.resBadge.className = 'px-3 py-1 rounded-full text-[11px] font-extrabold uppercase tracking-wider bg-emerald-500/20 text-emerald-300 border border-emerald-400/40';
            this.els.resTitle.textContent = isPerfect ? 'Optimal Color Order!' : 'Relative Cross Built!';
            this.els.resSubtitle.textContent = directAligned
                ? 'Your relative order matched the hidden centers dead-on!'
                : `Correct relative order — auto-aligned with ${alignMoveName}!`;
        } else if (st.mode === 'blind15') {
            this.els.resBadge.textContent = firstTry ? '🙈 CLEAN 15s BLIND SOLVE!' : '✅ BLIND SOLVED!';
            this.els.resBadge.className = 'px-3 py-1 rounded-full text-[11px] font-extrabold uppercase tracking-wider bg-emerald-500/20 text-emerald-300 border border-emerald-400/40';
            this.els.resTitle.textContent = isPerfect ? 'Optimal Blind Cross!' : 'Blind Execution Nailed!';
            this.els.resSubtitle.textContent = `Inspected in ${(st.wcaInspectMs / 1000).toFixed(2)}s and executed blind from memory!`;
        } else if (isPerfect) {
            this.els.resBadge.textContent = '🏆 OPTIMAL PAR!';
            this.els.resBadge.className = 'px-3 py-1 rounded-full text-[11px] font-extrabold uppercase tracking-wider bg-emerald-500/20 text-emerald-300 border border-emerald-400/40';
            this.els.resTitle.textContent = 'Perfect Cross!';
            this.els.resSubtitle.textContent = 'Matched the shortest mathematically possible solution!';
        } else if (yourCount <= optCount + 2) {
            this.els.resBadge.textContent = `⚡ ${eff}% EFFICIENCY`;
            this.els.resBadge.className = 'px-3 py-1 rounded-full text-[11px] font-extrabold uppercase tracking-wider bg-cyan-500/20 text-cyan-300 border border-cyan-400/40';
            this.els.resTitle.textContent = 'Great Cross!';
            this.els.resSubtitle.textContent = `Just ${yourCount - optCount} move${yourCount - optCount > 1 ? 's' : ''} above optimal par.`;
        } else {
            this.els.resBadge.textContent = `✅ SOLVED (${eff}%)`;
            this.els.resBadge.className = 'px-3 py-1 rounded-full text-[11px] font-extrabold uppercase tracking-wider bg-amber-500/20 text-amber-300 border border-amber-400/40';
            this.els.resTitle.textContent = 'Cross Complete!';
            this.els.resSubtitle.textContent = 'Tap Watch Best to see a shorter edge chain!';
        }

        this.els.resYourMoves.textContent = String(yourCount);
        this.els.resOptMoves.textContent = String(optCount);
        this.els.resTimeLabel.textContent = st.mode === 'blind15' ? 'Inspect' : 'Time';
        this.els.resTime.textContent = `${(timeMs / 1000).toFixed(2)}s`;

        const frontName = COLOR_DISPLAY_NAME[this.getViewFaceColor('F')];
        this.els.resYourLabel.textContent = this.isHiddenCentersActive()
            ? 'Your Relative Plan'
            : `Your Plan (Front: ${frontName})`;
        this.els.resOptLabel.textContent = this.isHiddenCentersActive()
            ? `Optimal Relative (${optCount} moves)`
            : `Optimal (Front: ${frontName} · ${optCount} moves)`;

        this.els.resYourSeq.textContent = simplified.map((id) => MOVES[id].name).join(' ') || '—';
        this.els.resOptSeq.textContent = st.optimalSolution
            .map((id) => MOVES[canonicalMoveToView(id, st.yRot)].name)
            .join(' ');

        // Daily Ranked 5-puzzle summary
        if (st.dailyActive) {
            st.dailyResults.push({
                moves: yourCount,
                opt: optCount,
                eff,
                timeMs,
                isPerfect,
                clean: firstTry
            });
            if (st.dailyRound + 1 >= DAILY_LADDER.length) {
                const avgEff = Math.round(st.dailyResults.reduce((s, r) => s + r.eff, 0) / st.dailyResults.length);
                const totalTimeMs = Math.round(st.dailyResults.reduce((s, r) => s + r.timeMs, 0));
                const cleanCount = st.dailyResults.filter((r) => r.clean).length;
                const perfectCount = st.dailyResults.filter((r) => r.isPerfect).length;

                SkillStore.recordDailyRun({
                    format: st.dailyFormat,
                    avgEfficiency: avgEff,
                    totalTimeMs,
                    cleanCount,
                    perfectCount,
                    totalRounds: DAILY_LADDER.length
                });
                this.syncSettingsUI();

                this.els.dailySummaryStats.textContent = `${cleanCount}/5 Clean · ${perfectCount} Optimal · ${avgEff}% Eff · ${(totalTimeMs / 1000).toFixed(1)}s`;
                this.els.dailySummaryBox.classList.remove('hidden');
                this.els.btnModalNext.textContent = 'Finish Daily Run →';
            } else {
                this.els.dailySummaryBox.classList.add('hidden');
                this.els.btnModalNext.textContent = `Daily Round ${st.dailyRound + 2}/5 →`;
            }
        } else {
            this.els.dailySummaryBox.classList.add('hidden');
            this.els.btnModalNext.textContent = 'Next Cross →';
        }

        setTimeout(() => {
            this.els.resultModal.classList.remove('hidden');
        }, 240);
    },

    renderModeActionBar() {
        const st = this.state;
        const bar = this.els.modeActionsBar;
        bar.innerHTML = '';

        if (!this.isMoveEntryMode()) return;

        if (st.mode === 'blind15' && st.phase === 'wca-inspect') {
            const btn = document.createElement('button');
            btn.className = 'action-btn-amber px-3 py-1.5 rounded-xl text-xs font-extrabold text-slate-950 flex items-center gap-1';
            btn.innerHTML = '<span>🙈</span><span>Ready</span>';
            btn.addEventListener('click', () => this.enterBlindPhase(false));
            bar.appendChild(btn);
            return;
        }

        if (st.phase === 'plan-missed') {
            const btn = document.createElement('button');
            btn.className = 'action-btn-amber px-3 py-1.5 rounded-xl text-xs font-bold text-slate-950 flex items-center gap-1';
            btn.innerHTML = '<span>✏️</span><span>Edit Plan</span>';
            btn.addEventListener('click', () => this.editPlanAfterMiss(false));
            bar.appendChild(btn);
            return;
        }

        // Optional Guided Hint button in Plan & Submit
        if (st.mode === 'plan' && st.guidedHints && !st.dailyActive && st.phase === 'planning') {
            const hintBtn = document.createElement('button');
            hintBtn.className = 'move-btn px-2.5 py-1.5 rounded-xl text-xs font-bold text-emerald-300 flex items-center gap-1';
            hintBtn.innerHTML = '<span>💡</span>';
            hintBtn.title = 'Show next optimal move from current plan';
            hintBtn.addEventListener('click', () => this.triggerHint());
            bar.appendChild(hintBtn);
        }

        const hasMoves = st.planMoves.length > 0 && (st.phase === 'planning' || st.phase === 'blind-entry');
        const btn = document.createElement('button');
        btn.className = hasMoves
            ? 'action-btn-emerald px-3.5 py-1.5 rounded-xl text-xs font-extrabold text-white flex items-center gap-1'
            : 'px-3.5 py-1.5 rounded-xl text-xs font-bold bg-slate-800/80 border border-slate-700/70 text-slate-400 flex items-center gap-1';
        btn.disabled = !hasMoves;
        btn.innerHTML = st.mode === 'blind15' || this.isHiddenCentersActive()
            ? '<span>▶</span><span>Reveal</span>'
            : '<span>▶</span><span>Submit</span>';
        btn.addEventListener('click', () => this.submitPlan());
        bar.appendChild(btn);
    },

    updateHUD() {
        const st = this.state;
        if (!this.isMoveEntryMode()) return;

        const edgeCount = this.getActiveEdgeCount();
        const isHidden = this.isHiddenCentersActive();

        this.els.crossColorSwatch.style.backgroundColor = COLOR_CSS[st.activeCrossColor];
        this.els.badgePar.textContent = isHidden ? `Rel Par ${st.optimalPar}` : `Par ${st.optimalPar}`;

        // Extra badge: show live "Left X" when Guided Hints is ON, or "2/3 Edges" pill
        if (st.mode === 'plan' && st.guidedHints && !st.dailyActive) {
            const plannedState = st.phase === 'executing' ? st.currentCrossState : this.getPlannedCanonicalState();
            const rem = CrossSolver.getDistance(plannedState, edgeCount);
            this.els.badgeExtraSep.classList.remove('hidden');
            this.els.badgeExtraText.classList.remove('hidden');
            this.els.badgeExtraText.textContent = `Left ${rem}`;
        } else if (edgeCount < 4) {
            this.els.badgeExtraSep.classList.remove('hidden');
            this.els.badgeExtraText.classList.remove('hidden');
            this.els.badgeExtraText.textContent = `${edgeCount} Edges`;
        } else {
            this.els.badgeExtraSep.classList.add('hidden');
            this.els.badgeExtraText.classList.add('hidden');
        }

        this.els.htmCount.textContent = String(simplifyMoves(st.planMoves).length);

        const phaseText = {
            planning: isHidden ? 'RELATIVE' : 'PLAN',
            'wca-inspect': '15s INSPECT',
            'blind-entry': 'BLIND ENTRY',
            executing: 'RUNNING',
            'plan-missed': 'MISSED',
            solved: 'SOLVED',
            replaying: 'REPLAY'
        };
        this.els.phaseLabel.textContent = phaseText[st.phase] || 'PLAN';

        // Move sequence strip
        const strip = this.els.moveHistoryDisplay;
        if (st.planMoves.length === 0) {
            let prompt = '';
            if (st.mode === 'blind15' && st.phase === 'wca-inspect') {
                prompt = 'Inspect, tap Ready (or type moves)';
            } else if (st.mode === 'blind15' && st.phase === 'blind-entry') {
                prompt = 'Enter memorized cross & Reveal';
            } else if (isHidden) {
                prompt = 'Plan relative order & Reveal';
            } else {
                const frontName = COLOR_DISPLAY_NAME[this.getViewFaceColor('F')];
                prompt = `${frontName} front · enter plan`;
            }
            strip.innerHTML = `<span class="text-slate-500 font-sans text-[11px]">${prompt}</span>`;
        } else {
            strip.innerHTML = '';
            st.planMoves.forEach((id, idx) => {
                const chip = document.createElement('span');
                const isActive = (st.phase === 'executing' && idx === st.executingIndex);
                const isDone = (st.phase === 'executing' && idx < st.executingIndex);
                chip.className = isActive
                    ? 'px-1.5 py-0.5 rounded-md bg-emerald-500 text-slate-950 font-extrabold text-xs scale-105 transition-all'
                    : (isDone
                        ? 'px-1.5 py-0.5 rounded-md bg-slate-800/90 text-emerald-300 font-bold text-xs'
                        : 'px-1.5 py-0.5 rounded-md bg-slate-800/80 border border-slate-700/80 text-cyan-300 font-bold text-xs');
                chip.textContent = MOVES[id].name;
                strip.appendChild(chip);
            });
            strip.scrollLeft = strip.scrollWidth;
        }

        // Relative cross D-alignment hint
        const showAlign = (
            !Cube3D.blindHidden &&
            edgeCount === 4 &&
            !isHidden &&
            st.phase !== 'planning' &&
            st.phase !== 'wca-inspect' &&
            CrossSolver.isRelativeCrossAligned(st.currentCrossState)
        );
        this.els.alignmentHint.classList.toggle('hidden', !showAlign);
    },

    updateXRay() {
        const gridData = Cube3D.getBottomFaceColors();
        const edgeCount = this.getActiveEdgeCount();
        const frontVecs = [[0, 1], [1, 0], [0, -1], [-1, 0]];
        const rightVecs = [[1, 0], [0, -1], [-1, 0], [0, 1]];
        const fv = frontVecs[this.state.yRot];
        const rv = rightVecs[this.state.yRot];

        const coords = [];
        [1, 0, -1].forEach((r) => {
            [-1, 0, 1].forEach((c) => {
                coords.push([r * fv[0] + c * rv[0], r * fv[1] + c * rv[1]]);
            });
        });

        this.els.xrayGrid.innerHTML = '';
        let solvedEdges = 0;

        coords.forEach(([x, z]) => {
            const cell = gridData[`${x},${z}`];
            const tile = document.createElement('div');
            tile.className = 'rounded-[4px] border transition-colors';

            if (cell && cell.isSolved) solvedEdges++;

            if (!cell || (Cube3D.blindHidden && !cell.isCenter)) {
                tile.style.backgroundColor = '#172033';
                tile.style.borderColor = 'rgba(148,163,184,0.18)';
            } else if (cell.isNeonTarget) {
                tile.style.backgroundColor = COLOR_CSS[cell.colorName] || '#e879f9';
                tile.style.borderColor = '#e879f9';
                tile.style.boxShadow = '0 0 6px rgba(232, 121, 249, 0.9)';
            } else if (cell.isCenter || cell.isCrossEdge || !Cube3D.focusMode) {
                tile.style.backgroundColor = COLOR_CSS[cell.colorName] || '#1e293b';
                tile.style.borderColor = cell.isSolved ? '#34d399' : 'rgba(15,23,42,0.5)';
                if (cell.isSolved) {
                    tile.style.boxShadow = '0 0 6px rgba(52, 211, 153, 0.75)';
                }
            } else {
                tile.style.backgroundColor = '#1e293b';
                tile.style.borderColor = 'rgba(148,163,184,0.14)';
            }
            this.els.xrayGrid.appendChild(tile);
        });

        this.els.xrayProgress.textContent = Cube3D.blindHidden
            ? 'D · 🙈'
            : `D · ${solvedEdges}/${edgeCount}`;
    },

    // =========================================================================
    // DAILY RANKED & SKILL PROFILE MODALS
    // =========================================================================

    openDailyModal() {
        const dateKey = getTodayDateKey();
        const today = SkillStore.getTodayDailyRun();
        this.els.dailyDateLabel.textContent = `${dateKey} (UTC) · Same 5 scrambles worldwide`;

        if (today) {
            const fmt = today.format === 'blind15' ? '⏱️ WCA 15s Blind' : '🧠 Plan & Submit';
            this.els.dailyTodayStatus.innerHTML = `
                <div class="flex items-center justify-between">
                    <span class="font-bold text-emerald-300">✅ Today's Run Recorded</span>
                    <span class="text-[10px] font-bold text-slate-400">${fmt}</span>
                </div>
                <div class="font-mono text-xs text-white font-bold mt-1.5">
                    ${today.cleanCount}/${today.totalRounds} Clean · ${today.perfectCount} Optimal · ${today.avgEfficiency}% Eff · ${(today.totalTimeMs / 1000).toFixed(1)}s
                </div>
                <div class="text-[10px] text-slate-400 mt-1">You can re-run today's set anytime to practice or beat your score!</div>
            `;
        } else {
            this.els.dailyTodayStatus.innerHTML = `
                <div class="font-bold text-amber-300">🔥 Today's Ranked Run Not Completed Yet</div>
                <div class="text-[11px] text-slate-400 mt-1">Complete 5 escalating crosses (4 → 5 → 5 → 6 → 7 optimal moves) seeded identically for everyone today.</div>
            `;
        }

        this.els.dailyModal.classList.remove('hidden');
    },

    openProfileModal() {
        this.renderProfileModal();
        this.els.profileModal.classList.remove('hidden');
    },

    renderProfileModal() {
        const m = SkillStore.getSummaryMetrics();

        const renderSkillBar = (icon, title, valueText, subText, pct, barColor) => `
            <div class="bg-slate-950/80 border border-slate-800 rounded-2xl p-3 flex flex-col gap-1.5">
                <div class="flex items-center justify-between gap-2">
                    <span class="text-xs font-bold text-white">${icon} ${title}</span>
                    <span class="font-mono text-xs font-extrabold ${barColor.text}">${valueText}</span>
                </div>
                <div class="w-full h-1.5 rounded-full bg-slate-800 overflow-hidden">
                    <div class="h-full ${barColor.bg} transition-all" style="width:${Math.max(0, Math.min(100, pct || 0))}%"></div>
                </div>
                <div class="text-[10px] text-slate-400">${subText}</div>
            </div>
        `;

        const lvNames = [
            ['2-3', 'Lv 1'],
            ['4', 'Lv 2'],
            ['5', 'Lv 3'],
            ['6', 'Lv 4'],
            ['7-8', 'Lv 5']
        ];
        const lvPills = lvNames.map(([key, lbl]) => {
            const lv = m.planByLevel[key];
            const eff = lv && lv.solves > 0 ? `${Math.round(lv.effSum / lv.solves)}%` : '--';
            return `
                <div class="bg-slate-900/90 border border-slate-800 rounded-xl py-1.5 px-1 text-center">
                    <div class="text-[9px] font-bold text-slate-500">${lbl}</div>
                    <div class="font-mono text-[11px] font-extrabold text-cyan-300">${eff}</div>
                </div>
            `;
        }).join('');

        const reflexSpeedPct = m.reflexAvgMs !== null ? Math.max(10, Math.min(100, Math.round((2500 - m.reflexAvgMs) / 20))) : 0;

        const pl = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

        this.els.profileContent.innerHTML = `
            <div class="grid grid-cols-3 gap-2 text-center">
                <div class="bg-slate-950/80 border border-slate-800 rounded-2xl p-2.5">
                    <div class="text-[10px] uppercase font-bold text-slate-500">Total Solved</div>
                    <div class="font-mono text-lg font-extrabold text-cyan-300">${m.solved}</div>
                </div>
                <div class="bg-slate-950/80 border border-slate-800 rounded-2xl p-2.5">
                    <div class="text-[10px] uppercase font-bold text-slate-500">Best Streak</div>
                    <div class="font-mono text-lg font-extrabold text-amber-400">${m.bestStreak}🔥</div>
                </div>
                <div class="bg-slate-950/80 border border-slate-800 rounded-2xl p-2.5">
                    <div class="text-[10px] uppercase font-bold text-slate-500">Daily Runs</div>
                    <div class="font-mono text-lg font-extrabold text-emerald-400">${m.dailyCount}</div>
                </div>
            </div>

            ${renderSkillBar(
                '🧠',
                'Planning Efficiency',
                m.avgPlanEff !== null ? `${m.avgPlanEff}%` : '--',
                m.planSolves > 0 ? `${m.planSolves === 1 ? '1 planned cross' : `${m.planSolves} planned crosses`} across Levels 1–5` : 'Complete a Plan & Submit solve to track efficiency',
                m.avgPlanEff || 0,
                { bg: 'bg-cyan-400', text: 'text-cyan-300' }
            )}

            <div class="grid grid-cols-5 gap-1.5 -mt-1">
                ${lvPills}
            </div>

            ${renderSkillBar(
                '⏱️',
                'WCA 15s Blind Accuracy',
                m.blindAcc !== null ? `${m.blindAcc}%` : '--',
                m.blindAttempts > 0 ? `${pl(m.blindAttempts, 'attempt')} · Avg inspect ${m.blindAvgInspect}s` : 'Try WCA 15s Blind to measure clean competition execution',
                m.blindAcc || 0,
                { bg: 'bg-amber-400', text: 'text-amber-300' }
            )}

            ${renderSkillBar(
                '🎨',
                'Color Scheme Speed & Relative',
                m.reflexAvgMs !== null ? `${m.reflexAvgMs}ms (${m.reflexAcc}%)` : (m.hiddenAcc !== null ? `${m.hiddenAcc}% Rel` : '--'),
                `${pl(m.reflexQuestions, 'reflex question')} · ${pl(m.hiddenAttempts, 'Hidden Centers run')}${m.hiddenAcc !== null ? ` (${m.hiddenAcc}% valid)` : ''}`,
                m.reflexAvgMs !== null ? reflexSpeedPct : (m.hiddenAcc || 0),
                { bg: 'bg-emerald-400', text: 'text-emerald-300' }
            )}

            ${renderSkillBar(
                '🌈',
                'CN Scouting Accuracy',
                m.scoutAcc !== null ? `${m.scoutAcc}%` : '--',
                m.scoutAttempts > 0 ? `${pl(m.scoutAttempts, 'scramble')} scouted for shortest cross` : 'Try Best Cross Scout (Dual / Full CN)',
                m.scoutAcc || 0,
                { bg: 'bg-blue-400', text: 'text-blue-300' }
            )}

            ${renderSkillBar(
                '👀',
                'Cross + 1 Lookahead Accuracy',
                m.lookaheadAcc !== null ? `${m.lookaheadAcc}%` : '--',
                m.lookaheadAttempts > 0 ? `${pl(m.lookaheadAttempts, 'neon F2L corner prediction')}` : 'Try Cross + 1 Tracker to eliminate cross→F2L pauses',
                m.lookaheadAcc || 0,
                { bg: 'bg-fuchsia-400', text: 'text-fuchsia-300' }
            )}

            <div class="bg-blue-950/35 border border-blue-500/30 rounded-2xl p-3 text-[11px] text-blue-200/90 leading-relaxed">
                <strong class="text-blue-300">☁️ Cloud Sync &amp; Global Leaderboard Ready:</strong> Your 5-skill profile &amp; Daily Runs are stored locally in v2 format, ready to connect directly to Supabase next!
            </div>
        `;
    },

    // =========================================================================
    // TIMER, TOASTS & CONFETTI
    // =========================================================================

    startTimer() {
        this.stopTimer();
        this.state.timerStartMs = performance.now() - this.state.elapsedMs;
        this.els.timerDisplay.className = 'font-mono text-lg sm:text-2xl font-extrabold tracking-tight text-white drop-shadow-[0_2px_8px_rgba(0,0,0,0.85)] leading-none';
        const loop = (now) => {
            if (this.state.phase !== 'planning') return;
            this.state.elapsedMs = now - this.state.timerStartMs;
            this.els.timerDisplay.textContent = `${(this.state.elapsedMs / 1000).toFixed(2)}s`;
            this.state.timerRaf = requestAnimationFrame(loop);
        };
        this.state.timerRaf = requestAnimationFrame(loop);
    },

    stopTimer() {
        if (this.state.timerRaf) {
            cancelAnimationFrame(this.state.timerRaf);
            this.state.timerRaf = null;
        }
        if (this.state.phase === 'planning' && this.state.elapsedMs === 0) {
            this.els.timerDisplay.textContent = '0.00s';
            this.els.timerDisplay.className = 'font-mono text-lg sm:text-2xl font-extrabold tracking-tight text-white drop-shadow-[0_2px_8px_rgba(0,0,0,0.85)] leading-none';
        }
    },

    hideGestureWhisper() {
        if (this.els.gestureWhisper) {
            this.els.gestureWhisper.classList.add('opacity-0');
        }
    },

    showToast(message, tone) {
        const toast = document.createElement('div');
        const toneClasses = tone === 'emerald'
            ? 'bg-emerald-950/95 border-emerald-400/60 text-emerald-200'
            : (tone === 'amber'
                ? 'bg-amber-950/95 border-amber-400/60 text-amber-200'
                : 'bg-slate-900/95 border-cyan-400/50 text-cyan-200');
        toast.className = `px-3.5 py-1.5 rounded-full border text-xs font-bold backdrop-blur-md shadow-xl transition-opacity duration-300 ${toneClasses}`;
        toast.textContent = message;
        this.els.toastContainer.appendChild(toast);
        setTimeout(() => {
            toast.classList.add('opacity-0');
            setTimeout(() => toast.remove(), 300);
        }, 2200);
    },

    spawnConfetti() {
        const colors = ['#38bdf8', '#34d399', '#facc15', '#f97316', '#f87171', '#ffffff'];
        for (let i = 0; i < 28; i++) {
            const piece = document.createElement('div');
            piece.className = 'confetti-piece';
            piece.style.left = `${10 + Math.random() * 80}%`;
            piece.style.top = `${Math.random() * 20}%`;
            piece.style.backgroundColor = colors[i % colors.length];
            piece.style.animationDelay = `${Math.random() * 0.25}s`;
            this.els.confettiLayer.appendChild(piece);
            setTimeout(() => piece.remove(), 1700);
        }
    }
};

let booted = false;
function boot() {
    if (booted) return;
    booted = true;
    Game.init();
}

if (document.readyState === 'complete' || document.readyState === 'interactive') {
    boot();
} else {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
    window.addEventListener('load', boot, { once: true });
}
