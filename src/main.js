// =========================================================================
// CROSSCRAFT 3D — OBSIDIAN STUDIO MAIN CONTROLLER
// Modes:
//   1. plan       -> Plan & Submit (2/3/4 Progressive Edges + Optional Hints)
//   2. blind15    -> WCA 15s Blind (Real 15s clock w/ 8s & 12s alerts -> Blind Entry)
//   3. colorOrder -> Hidden Centers (3D Relative Cross) + Color Reflex (10-Round Quiz)
//   4. scout      -> Best Cross Scout (Dual / Full CN + Bonus Solve)
//   5. lookahead  -> Cross + 1 Tracker (Amber-Gold F2L Corner Lookahead)
// Plus: Daily 5-Puzzle Ranked Run & CFOP Cross Skill Profile
// =========================================================================

import {
    ALL_CROSS_COLORS,
    COLOR_CSS,
    COLOR_DISPLAY_NAME,
    COLOR_HEX,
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
import { Icons } from './icons.js';
import { ColorReflexController } from './modes/colorReflex.js';
import { BestCrossScoutController } from './modes/bestCrossScout.js';
import { CrossPlusOneController } from './modes/crossPlusOne.js';
import { LiveCubeController } from './modes/liveCube.js';
import { SmartCube } from './smartcube.js';

const WCA_LIMIT_MS = 15000;
const DAILY_LADDER = [4, 5, 5, 6, 7];

const Game = {
    state: {
        mode: 'plan',
        colorSubMode: 'hidden',
        edgeCount: 4,
        guidedHints: false,

        difficulty: '2-3',
        colorPref: 'white',
        activeCrossColor: 'white',
        yRot: 0,
        focusMode: true,
        showLabels: true,
        swipeToTurn: false,
        soundOn: true,
        padCollapsed: false,
        showScramble: true,

        scrambleMoves: [],
        initialCrossState: 0,
        currentCrossState: 0,
        optimalPar: 3,
        optimalSolution: [],
        planMoves: [],
        executingIndex: -1,
        hintMoveId: null,
        puzzleAttempted: false,

        phase: 'planning',
        timerStartMs: 0,
        elapsedMs: 0,
        timerRaf: null,

        wcaStartMs: 0,
        wcaInspectMs: 0,
        wcaWarned8: false,
        wcaWarned12: false,
        wcaRaf: null,

        dailyActive: false,
        dailyFormat: 'plan',
        dailyRound: 0,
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
                onCornerTap: (canonPos) => {
                    if (this.state.mode === 'lookahead' && this.lookaheadCtrl) {
                        this.lookaheadCtrl.selectSlotByCanonicalPos(canonPos);
                    }
                }
            });

            this.initSubControllers();
            SmartCube.preload();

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
                this.els.badgePar.textContent = 'CN SCOUT';
                this.els.badgeExtraSep.classList.add('hidden');
                this.els.badgeExtraText.classList.add('hidden');
                this.updateScrambleBar();
            },
            onBonusSolve: (bonusPuzzle) => {
                this.scoutCtrl.stop();
                this.state.dailyActive = false;
                this.state.mode = 'plan';
                this.state.edgeCount = 4;
                this.syncSettingsUI();
                this.startCustomPlanPuzzle(bonusPuzzle);
                this.showToast(`Bonus round — Plan the ${COLOR_DISPLAY_NAME[bonusPuzzle.crossColor]} cross`, 'emerald');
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
                this.els.badgePar.textContent = `CROSS ${optimalPar}M`;
                this.els.badgeExtraSep.classList.remove('hidden');
                this.els.badgeExtraText.classList.remove('hidden');
                this.els.badgeExtraText.textContent = 'TRACK F2L';
                this.els.timerDisplay.className = 'timer-value';
                this.els.timerDisplay.textContent = 'LOOK';
                this.els.phaseLabel.textContent = 'CROSS+1';
                this.updateScrambleBar();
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

        this.liveCtrl = new LiveCubeController({
            panelEl: this.els.customModePanel,
            timerEl: this.els.timerDisplay,
            phaseEl: this.els.phaseLabel,
            onConnectClick: () => this.handleBluetoothClick(),
            onLoadPuzzle: ({ crossColor, scrambleMoves, initialCrossState, optimalPar, optimalSolution }) => {
                this.state.activeCrossColor = crossColor;
                this.state.scrambleMoves = scrambleMoves;
                this.state.initialCrossState = initialCrossState;
                this.state.currentCrossState = initialCrossState;
                this.state.optimalPar = optimalPar;
                this.state.optimalSolution = optimalSolution;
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
                this.updateXRay();
                this.els.crossColorSwatch.style.backgroundColor = COLOR_CSS[crossColor];
                this.els.badgePar.textContent = `PAR ${optimalPar}`;
                this.els.badgeExtraSep.classList.remove('hidden');
                this.els.badgeExtraText.classList.remove('hidden');
                this.els.badgeExtraText.textContent = 'LIVE CUBE';
                this.updateScrambleBar();
            },
            onPhysicalTurn: (canonMoveId) => {
                Cube3D.animateMove(canonMoveId, 95, () => this.updateXRay());
            },
            onSolved: ({ moves, elapsedMs }) => {
                this.state.elapsedMs = elapsedMs;
                this.handleSolved({ moves, firstTry: true });
            },
            onToast: (msg, tone) => this.showToast(msg, tone)
        });

        SmartCube.on('status', () => this.syncBluetoothUI());
    },

    showFatalError(err) {
        const msg = (err && err.message) ? err.message : String(err);
        const overlay = document.getElementById('loading-overlay');
        if (overlay) {
            overlay.classList.remove('hidden');
            overlay.innerHTML = `
                <div class="modal-card" style="max-width:320px;text-align:center;">
                    <div class="text-rose" style="font-weight:700;font-size:14px;">Engine Startup Error</div>
                    <div class="text-sec" style="font-size:12px;">${msg}</div>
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
            btnBtConnect: $('btn-bt-connect'),
            btBtnLabel: $('bt-btn-label'),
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
            scrambleBar: $('scramble-bar'),
            scrambleOrient: $('scramble-orient'),
            scrambleSeq: $('scramble-seq'),
            btnCopyScramble: $('btn-copy-scramble'),
            btnToggleScramble: $('btn-toggle-scramble'),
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
            soundIconSlot: $('sound-icon-slot'),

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

            dailyModal: $('daily-modal'),
            dailyDateLabel: $('daily-date-label'),
            dailyTodayStatus: $('daily-today-status'),
            btnCloseDaily: $('btn-close-daily'),
            btnStartDailyPlan: $('btn-start-daily-plan'),
            btnStartDailyBlind: $('btn-start-daily-blind'),

            profileModal: $('profile-modal'),
            profileContent: $('profile-content'),
            btnCloseProfile: $('btn-close-profile'),
            btnCloseProfileBottom: $('btn-close-profile-bottom'),
            btnResetStats: $('btn-reset-stats'),

            helpModal: $('help-modal'),
            btnHelp: $('btn-help'),
            btnCloseHelp: $('btn-close-help'),
            btnCloseHelpBottom: $('btn-close-help-bottom'),
            toastContainer: $('toast-container')
        };
    },

    // Build machined 6x3 hardware keypad with subtle precision color pips (zero rainbow borders)
    buildMovePad() {
        this.els.movePadHeaders.innerHTML = '';
        this.els.movePad.innerHTML = '';

        FACES.forEach((face) => {
            const hdr = document.createElement('div');
            hdr.className = 'pad-col-hdr';
            hdr.dataset.faceHeader = face;
            hdr.innerHTML = `<span class="color-pip" style="width:6px;height:6px;" data-face-dot="${face}"></span><span data-face-label="${face}">${face}</span>`;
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
                btn.className = 'keycap';
                btn.innerHTML = `<span>${move.name}</span><span class="keycap-pip" data-key-pip="${face}"></span>`;

                btn.addEventListener('click', () => this.executeUserMove(mId));

                btn.addEventListener('mouseenter', () => {
                    if (window.matchMedia('(hover: hover)').matches) {
                        const isHiddenSide = this.isHiddenCentersActive() && face !== 'U' && face !== 'D';
                        const colorName = this.getViewFaceColor(face);
                        Cube3D.highlightFace(face, isHiddenSide ? 0xa1a1aa : COLOR_HEX[colorName]);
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
        this.els.frontActiveLabel.textContent = COLOR_DISPLAY_NAME[activeFrontColor] || activeFrontColor;

        this.els.frontColorButtons.innerHTML = '';
        SIDE_CYCLE.forEach((canonFace, rotIdx) => {
            const colorName = scheme[canonFace];
            const isActive = (this.state.yRot === rotIdx);

            const btn = document.createElement('button');
            btn.type = 'button';
            btn.title = `Hold ${COLOR_DISPLAY_NAME[colorName]} in Front (F)`;
            btn.className = `front-dot-btn ${isActive ? 'is-active' : ''}`;
            btn.innerHTML = `<span class="front-dot-swatch" style="background:${COLOR_CSS[colorName]};"></span>`;
            btn.addEventListener('click', () => this.setFrontRotation(rotIdx));
            this.els.frontColorButtons.appendChild(btn);
        });
    },

    setFrontRotation(newYRot) {
        const st = this.state;
        if (st.phase === 'replaying' || st.phase === 'executing') return;
        if (this.isHiddenCentersActive()) return;
        if (st.mode === 'blind15' && st.phase === 'blind-entry') {
            this.showToast('Front orientation is locked during blind entry', 'amber');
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
        } else if (st.mode === 'live' && this.liveCtrl) {
            this.liveCtrl.setViewRotation(newYRot);
        } else {
            this.updateHUD();
        }
        this.updateScrambleBar();

        const frontName = COLOR_DISPLAY_NAME[this.getViewFaceColor('F')];
        this.showToast(`Front set to ${frontName}`, 'neutral');
    },

    getViewScrambleText() {
        const moves = this.state.scrambleMoves || [];
        if (moves.length === 0) return '—';
        return moves
            .map((canonId) => MOVES[canonicalMoveToView(canonId, this.state.yRot)].name)
            .join(' ');
    },

    updateScrambleBar() {
        if (!this.els.scrambleBar) return;
        const st = this.state;
        const isReflex = st.mode === 'colorOrder' && st.colorSubMode === 'reflex';
        this.els.scrambleBar.classList.toggle('hidden', isReflex);
        if (isReflex) return;

        const bottomColor = st.activeCrossColor || 'white';
        const frontColor = this.getViewFaceColor('F');
        const bottomName = COLOR_DISPLAY_NAME[bottomColor];
        const frontName = COLOR_DISPLAY_NAME[frontColor];
        const isBlindMasked = st.mode === 'blind15' && st.phase === 'blind-entry';

        if (this.els.scrambleOrient) {
            this.els.scrambleOrient.title = `Hold real solved cube with ${bottomName} on Bottom (D) and ${frontName} in Front (F)`;
            this.els.scrambleOrient.innerHTML = `
                <span>D</span><span class="color-pip" style="width:7px;height:7px;background:${COLOR_CSS[bottomColor]};"></span>
                <span>F</span><span class="color-pip" style="width:7px;height:7px;background:${COLOR_CSS[frontColor]};"></span>
            `;
        }

        if (this.els.scrambleSeq) {
            if (isBlindMasked) {
                this.els.scrambleSeq.textContent = 'Hidden (blind entry)';
                this.els.scrambleSeq.classList.add('is-masked');
            } else if (!st.showScramble) {
                this.els.scrambleSeq.textContent = 'Hidden';
                this.els.scrambleSeq.classList.add('is-masked');
            } else {
                this.els.scrambleSeq.textContent = this.getViewScrambleText();
                this.els.scrambleSeq.classList.remove('is-masked');
            }
        }

        if (this.els.btnToggleScramble) {
            this.els.btnToggleScramble.innerHTML = st.showScramble ? Icons.eye(13) : Icons.eyeOff(13);
            this.els.btnToggleScramble.title = st.showScramble ? 'Hide scramble' : 'Show scramble';
        }
    },

    copyScramble() {
        const st = this.state;
        if (st.mode === 'blind15' && st.phase === 'blind-entry') {
            this.showToast('Scramble locked during blind entry', 'amber');
            return;
        }
        const seq = this.getViewScrambleText();
        const bottomName = COLOR_DISPLAY_NAME[st.activeCrossColor || 'white'];
        const frontName = COLOR_DISPLAY_NAME[this.getViewFaceColor('F')];
        const fullText = `${seq} (${bottomName} D, ${frontName} F)`;

        const markCopied = () => {
            if (this.els.btnCopyScramble) {
                this.els.btnCopyScramble.classList.add('is-copied');
                this.els.btnCopyScramble.innerHTML = Icons.check(13);
                setTimeout(() => {
                    if (this.els.btnCopyScramble) {
                        this.els.btnCopyScramble.classList.remove('is-copied');
                        this.els.btnCopyScramble.innerHTML = Icons.copy(13);
                    }
                }, 1300);
            }
            this.showToast(`Copied scramble (${bottomName} D, ${frontName} F)`, 'emerald');
        };

        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(fullText).then(markCopied).catch(markCopied);
        } else {
            markCopied();
        }
    },

    updateMovePadColors() {
        const hideSides = this.isHiddenCentersActive() || (this.state.mode === 'blind15' && this.state.phase === 'blind-entry');

        FACES.forEach((face) => {
            const isNeutral = hideSides && face !== 'U' && face !== 'D';
            const colorName = this.getViewFaceColor(face);
            const cssColor = isNeutral ? '#52525b' : COLOR_CSS[colorName];

            const dot = this.els.movePadHeaders.querySelector(`[data-face-dot="${face}"]`);
            if (dot) dot.style.backgroundColor = cssColor;

            this.els.movePad.querySelectorAll(`[data-key-pip="${face}"]`).forEach((pip) => {
                pip.style.backgroundColor = cssColor;
                pip.style.opacity = isNeutral ? '0.28' : '0.72';
            });
        });
    },

    bindEvents() {
        const openSheet = () => {
            this.els.settingsSheet.classList.remove('hidden');
            requestAnimationFrame(() => {
                this.els.sheetBackdrop.classList.remove('opacity-0');
                this.els.sheetPanel.classList.remove('sheet-closed');
            });
        };
        const closeSheet = () => {
            this.els.sheetBackdrop.classList.add('opacity-0');
            this.els.sheetPanel.classList.add('sheet-closed');
            setTimeout(() => this.els.settingsSheet.classList.add('hidden'), 230);
        };

        this.els.btnOpenSheet.addEventListener('click', openSheet);
        this.els.btnOpenSheetPill.addEventListener('click', openSheet);
        this.els.btnCloseSheet.addEventListener('click', closeSheet);
        this.els.btnDoneSheet.addEventListener('click', closeSheet);
        this.els.sheetBackdrop.addEventListener('click', closeSheet);

        document.querySelectorAll('[data-mode]').forEach((btn) => {
            btn.addEventListener('click', () => {
                this.switchMode(btn.dataset.mode);
                closeSheet();
            });
        });

        // Daily Modal
        const closeDaily = () => this.els.dailyModal.classList.add('hidden');
        this.els.btnDailyRun.addEventListener('click', () => this.openDailyModal());
        this.els.btnCloseDaily.addEventListener('click', closeDaily);
        this.els.dailyModal.addEventListener('click', (e) => { if (e.target === this.els.dailyModal) closeDaily(); });
        this.els.btnStartDailyPlan.addEventListener('click', () => { closeDaily(); this.startDailyRankedRun('plan'); });
        this.els.btnStartDailyBlind.addEventListener('click', () => { closeDaily(); this.startDailyRankedRun('blind15'); });

        // Profile Modal
        const closeProfile = () => this.els.profileModal.classList.add('hidden');
        this.els.btnProfile.addEventListener('click', () => this.openProfileModal());
        this.els.btnCloseProfile.addEventListener('click', closeProfile);
        this.els.btnCloseProfileBottom.addEventListener('click', closeProfile);
        this.els.profileModal.addEventListener('click', (e) => { if (e.target === this.els.profileModal) closeProfile(); });
        this.els.btnResetStats.addEventListener('click', () => {
            SkillStore.resetAll();
            this.syncSettingsUI();
            this.renderProfileModal();
            this.showToast('Local Skill Profile reset', 'amber');
        });

        // Difficulty & Cross Color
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

        // Toggles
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
            this.showToast(this.state.swipeToTurn ? 'Swipe turns enabled' : 'Swipe turns off', 'neutral');
        });

        this.els.btnSoundToggle.addEventListener('click', () => {
            this.state.soundOn = !this.state.soundOn;
            SoundFX.enabled = this.state.soundOn;
            this.syncSettingsUI();
        });

        // Smart Cube Bluetooth connect/disconnect
        if (this.els.btnBtConnect) {
            this.els.btnBtConnect.addEventListener('click', () => this.handleBluetoothClick());
        }

        // Scramble Copy & Hide/Show toggles
        if (this.els.btnCopyScramble) {
            this.els.btnCopyScramble.addEventListener('click', () => this.copyScramble());
        }
        if (this.els.btnToggleScramble) {
            this.els.btnToggleScramble.addEventListener('click', () => {
                this.state.showScramble = !this.state.showScramble;
                this.updateScrambleBar();
            });
        }

        // Mobile keypad collapse
        this.els.btnTogglePad.addEventListener('click', () => {
            this.state.padCollapsed = !this.state.padCollapsed;
            this.els.keypadWrapper.classList.toggle('hidden', this.state.padCollapsed);
            this.els.iconPadChevron.style.transform = this.state.padCollapsed ? 'rotate(180deg)' : 'rotate(0deg)';
        });

        // Camera controls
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

        // Utility Footer
        this.els.btnUndo.addEventListener('click', () => this.undoMove());
        this.els.btnResetSolve.addEventListener('click', () => this.retryCurrentPuzzle());
        this.els.btnWatchBestBar.addEventListener('click', () => this.playOptimalReplay());
        this.els.btnNewScramble.addEventListener('click', () => this.advancePuzzle());

        window.addEventListener('crosscraft:next-puzzle', () => this.advancePuzzle());

        // Result modal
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
        this.els.helpModal.addEventListener('click', (e) => { if (e.target === this.els.helpModal) closeHelp(); });

        // Keyboard shortcuts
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

    async handleBluetoothClick() {
        const st = SmartCube.getStatus();
        if (st.connected) {
            await SmartCube.disconnect();
            this.showToast('Smart cube disconnected', 'neutral');
            return;
        }
        if (!st.supported) {
            this.showToast('Use Chrome/Edge on Desktop (or Bluefy on iPadOS) for Web Bluetooth', 'amber');
            if (this.state.mode !== 'live') this.switchMode('live');
            return;
        }
        try {
            const requestMac = async (deviceName) => {
                return window.prompt(
                    `Enter Bluetooth MAC address for ${deviceName} (format AA:BB:CC:DD:EE:FF).\nLeave blank to cancel:`,
                    ''
                );
            };
            const connected = await SmartCube.connect(requestMac);
            this.showToast(`Connected to ${connected.deviceName}`, 'emerald');
            if (this.state.mode !== 'live') {
                this.switchMode('live');
            } else {
                this.startNewPuzzle();
            }
        } catch (err) {
            const msg = (err && err.message) ? err.message : 'Bluetooth connection cancelled';
            if (!/cancelled|canceled/i.test(msg)) {
                this.showToast(msg, 'amber');
            }
        }
    },

    syncBluetoothUI() {
        const btn = this.els.btnBtConnect;
        const lbl = this.els.btBtnLabel;
        if (!btn) return;
        const st = SmartCube.getStatus();
        btn.classList.toggle('is-bt-connected', st.connected);
        btn.classList.toggle('hdr-btn-icon', !st.connected);
        if (lbl) {
            if (st.connected) {
                lbl.classList.remove('hidden');
                lbl.textContent = st.batteryLevel !== null ? `${st.batteryLevel}%` : 'GAN';
            } else {
                lbl.classList.add('hidden');
                lbl.textContent = '';
            }
        }
        btn.title = st.connected
            ? `Connected: ${st.deviceName}${st.batteryLevel !== null ? ` (${st.batteryLevel}%)` : ''} — Click to disconnect`
            : 'Connect GAN Smart Cube (Web Bluetooth)';
    },

    switchMode(newMode) {
        this.stopAllTimers();
        if (this.reflexCtrl) this.reflexCtrl.stop();
        if (this.scoutCtrl) this.scoutCtrl.stop();
        if (this.lookaheadCtrl) this.lookaheadCtrl.stop();
        if (this.liveCtrl) this.liveCtrl.stop();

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
        if (this.liveCtrl) this.liveCtrl.stop();

        this.state.dailyActive = true;
        this.state.dailyFormat = format;
        this.state.dailyRound = 0;
        this.state.dailyResults = [];
        this.state.mode = format;
        this.state.edgeCount = 4;
        this.state.guidedHints = false;

        this.syncSettingsUI();
        this.startNewPuzzle();
        this.showToast(`Daily Ranked (${format === 'blind15' ? '15s Blind' : 'Plan & Submit'}) — Round 1/5`, 'neutral');
    },

    stopAllTimers() {
        this.stopTimer();
        this.stopWcaCountdown();
    },

    syncSettingsUI() {
        const st = this.state;
        const metrics = SkillStore.getSummaryMetrics();

        const modeNames = {
            plan: 'Plan',
            blind15: '15s Blind',
            colorOrder: st.colorSubMode === 'reflex' ? 'Reflex' : 'Relative',
            scout: 'CN Scout',
            lookahead: 'Cross + 1',
            live: 'Live Cube'
        };
        const levelShort = {
            '2-3': 'Lv 1',
            '4': 'Lv 2',
            '5': 'Lv 3',
            '6': 'Lv 4',
            '7-8': 'Lv 5'
        };
        const modeDescs = {
            plan: 'Choose your Front face, visualize the full cross sequence, queue moves, and submit to verify.',
            blind15: 'Inspect under a 15-second WCA clock with 8s and 12s warnings, then enter your memorized plan blind.',
            colorOrder: st.colorSubMode === 'reflex'
                ? 'Rapid 10-round WCA color-scheme speed drill.'
                : 'Side centers are hidden — build the 4 cross edges in pure relative color order.',
            scout: 'Scan a 20-move full-cube scramble and identify the shortest cross color.',
            lookahead: 'Track the highlighted F2L corner through the cross solution and predict its landing slot.',
            live: 'Connect your GAN smart cube via Web Bluetooth for guided scrambles, live 3D mirroring, and auto-timed cross solves.'
        };

        if (st.dailyActive) {
            this.els.headerModePill.textContent = `Daily ${st.dailyRound + 1}/5`;
        } else if (st.mode === 'scout' || (st.mode === 'colorOrder' && st.colorSubMode === 'reflex')) {
            this.els.headerModePill.textContent = modeNames[st.mode];
        } else {
            this.els.headerModePill.textContent = `${modeNames[st.mode]} · ${levelShort[st.difficulty]}`;
        }

        this.els.desktopModeDesc.textContent = modeDescs[st.mode];

        const diffDisabled = st.dailyActive || st.mode === 'scout' || (st.mode === 'colorOrder' && st.colorSubMode === 'reflex');
        this.els.difficultyWrapper.style.opacity = diffDisabled ? '0.45' : '1';
        this.els.selectDifficulty.disabled = diffDisabled;

        // Daily header button state
        this.els.btnDailyRun.classList.remove('is-daily-active', 'is-daily-done');
        if (st.dailyActive) {
            this.els.dailyBtnLabel.textContent = `${st.dailyRound + 1}/5`;
            this.els.btnDailyRun.classList.add('is-daily-active');
        } else if (metrics.todayDaily) {
            this.els.dailyBtnLabel.textContent = 'Daily';
            this.els.btnDailyRun.classList.add('is-daily-done');
        } else {
            this.els.dailyBtnLabel.textContent = 'Daily';
        }

        // Stats
        this.els.statStreak.textContent = String(metrics.streak);
        this.els.statStreakSheet.textContent = String(metrics.streak);
        this.els.statSolved.textContent = String(metrics.solved);
        this.els.statAvgEff.textContent = metrics.globalAvgEff !== null ? `${metrics.globalAvgEff}%` : '--';

        // Active mode tabs
        document.querySelectorAll('.desktop-mode-tab').forEach((btn) => {
            btn.classList.toggle('is-active', btn.dataset.mode === st.mode && !st.dailyActive);
        });
        document.querySelectorAll('.sheet-mode-btn').forEach((btn) => {
            btn.classList.toggle('is-active', btn.dataset.mode === st.mode && !st.dailyActive);
        });

        // Toggle tiles
        this.els.btnFocusToggle.classList.toggle('is-on', st.focusMode);
        this.els.btnLabelsToggle.classList.toggle('is-on', st.showLabels);
        this.els.btnSwipeToggle.classList.toggle('is-on', st.swipeToTurn);
        this.els.btnSoundToggle.classList.toggle('is-on', st.soundOn);
        if (this.els.soundIconSlot) {
            this.els.soundIconSlot.innerHTML = st.soundOn ? Icons.volumeOn(16) : Icons.volumeOff(16);
        }

        this.renderModeSubbar();
        this.syncDockVisibility();
    },

    renderModeSubbar() {
        const st = this.state;
        const el = this.els.modeSubbar;
        el.innerHTML = '';

        if (st.dailyActive) {
            const fmtName = st.dailyFormat === 'blind15' ? '15s Blind' : 'Plan & Submit';
            el.innerHTML = `
                <div class="row-gap" style="font-size:12px;font-weight:700;">
                    <span class="text-amber">Daily #${st.dailyRound + 1}/5</span>
                    <span class="text-muted">·</span>
                    <span class="text-sec">${fmtName}</span>
                </div>
                <button id="btn-exit-daily" type="button" class="btn-ghost" style="height:26px;font-size:11px;">Exit Daily</button>
            `;
            el.querySelector('#btn-exit-daily').addEventListener('click', () => {
                st.dailyActive = false;
                this.syncSettingsUI();
                this.startNewPuzzle();
            });
            return;
        }

        if (st.mode === 'plan') {
            const edgeBtns = [2, 3, 4].map((cnt) => `
                <button type="button" data-edge-cnt="${cnt}" class="seg-btn ${st.edgeCount === cnt ? 'is-active' : ''}">${cnt} Edges</button>
            `).join('');

            el.innerHTML = `
                <div class="seg-control">${edgeBtns}</div>
                <button id="btn-toggle-hints" type="button" class="subtle-toggle ${st.guidedHints ? 'is-on' : ''}">
                    ${Icons.sparkles(13)}
                    <span>Hints</span>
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
                <div class="row-gap" style="font-size:12px;font-weight:600;color:var(--text-secondary);">
                    ${Icons.timer(14)}
                    <span>WCA 15s Inspection · 8s &amp; 12s Alerts</span>
                </div>
            `;
            return;
        }

        if (st.mode === 'colorOrder') {
            const isHidden = st.colorSubMode === 'hidden';
            el.innerHTML = `
                <div class="seg-control seg-control-full">
                    <button type="button" data-color-sub="hidden" class="seg-btn ${isHidden ? 'is-active' : ''}">Hidden Centers (3D)</button>
                    <button type="button" data-color-sub="reflex" class="seg-btn ${!isHidden ? 'is-active' : ''}">Color Reflex (10x)</button>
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
                <div class="row-gap" style="font-size:12px;font-weight:600;color:var(--text-secondary);">
                    ${Icons.compass(14)}
                    <span>20-Move Full-Cube CN Scouting</span>
                </div>
            `;
            return;
        }

        if (st.mode === 'lookahead') {
            el.innerHTML = `
                <div class="row-gap" style="font-size:12px;font-weight:600;color:var(--text-secondary);">
                    ${Icons.crosshair(14)}
                    <span>Cross + 1 F2L Corner Lookahead</span>
                </div>
            `;
            return;
        }

        if (st.mode === 'live') {
            el.innerHTML = `
                <div class="row-gap" style="font-size:12px;font-weight:600;color:var(--text-secondary);">
                    ${Icons.bluetooth(14)}
                    <span>GAN Smart Cube · Live Physical Cross</span>
                </div>
            `;
        }
    },

    syncDockVisibility() {
        const st = this.state;
        const isMoveMode = this.isMoveEntryMode();
        const isReflex = st.mode === 'colorOrder' && st.colorSubMode === 'reflex';
        const isCustomPanel = st.mode === 'scout' || st.mode === 'lookahead' || st.mode === 'live';

        this.els.moveStripRow.classList.toggle('hidden', !isMoveMode);
        this.els.keypadWrapper.classList.toggle('hidden', !isMoveMode || st.padCollapsed);
        this.els.bottomThumbBar.classList.toggle('hidden', !isMoveMode);

        const showFrontBar = st.mode === 'plan' || st.mode === 'blind15' || st.mode === 'lookahead' || st.mode === 'live';
        this.els.frontColorBar.classList.toggle('hidden', !showFrontBar);

        this.els.customModePanel.classList.toggle('hidden', !isCustomPanel);

        const showXray = !isReflex && st.mode !== 'scout';
        this.els.btnXrayPeek.classList.toggle('hidden', !showXray);
        this.els.htmWrap.classList.toggle('hidden', !isMoveMode);
        this.els.wcaProgressWrap.classList.toggle('hidden', st.mode !== 'blind15');
        this.els.goalPill.classList.toggle('hidden', isReflex);

        if (this.els.retryBtnLabel) {
            this.els.retryBtnLabel.textContent = st.mode === 'blind15' ? 'Restart' : 'Clear';
        }
        this.updateScrambleBar();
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
        if (this.liveCtrl) this.liveCtrl.stop();

        const st = this.state;

        if (st.mode === 'colorOrder' && st.colorSubMode === 'reflex') {
            this.syncDockVisibility();
            this.reflexCtrl.start(st.colorPref);
            return;
        }

        if (st.mode === 'scout') {
            this.syncDockVisibility();
            this.scoutCtrl.start(st.colorPref === 'dual');
            return;
        }

        if (st.mode === 'lookahead') {
            this.syncDockVisibility();
            const crossColor = this.chooseCrossColor();
            const cappedDepth = Math.max(2, Math.min(5, this.chooseDepth()));
            this.lookaheadCtrl.start({ crossColor, depth: cappedDepth, yRot: st.yRot });
            return;
        }

        if (st.mode === 'live') {
            this.syncDockVisibility();
            const crossColor = this.chooseCrossColor();
            const depth = this.chooseDepth();
            this.liveCtrl.start({ crossColor, depth, difficulty: st.difficulty, yRot: st.yRot });
            return;
        }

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

        if (relativeOnly) st.yRot = 0;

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
        this.els.wcaProgressBar.style.backgroundColor = 'var(--accent-emerald)';
        this.els.timerDisplay.className = 'timer-value text-emerald';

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
                this.els.wcaProgressBar.style.backgroundColor = 'var(--accent-amber)';
                this.els.timerDisplay.className = 'timer-value text-amber';
                this.showToast('8 seconds elapsed', 'amber');
            }

            if (elapsed >= 12000 && !st.wcaWarned12) {
                st.wcaWarned12 = true;
                SoundFX.playWarning(12);
                this.els.wcaProgressBar.style.backgroundColor = 'var(--accent-rose)';
                this.els.timerDisplay.className = 'timer-value text-rose';
                this.showToast('12 seconds elapsed', 'amber');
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
            this.showToast('15s complete — enter your memorized cross', 'amber');
        } else {
            SoundFX.playTurn(false);
        }

        this.els.wcaProgressBar.style.width = '0%';
        this.els.timerDisplay.className = 'timer-value';
        this.els.timerDisplay.textContent = `${(st.wcaInspectMs / 1000).toFixed(2)}s`;

        this.els.centerBannerInner.textContent = 'BLIND ENTRY — ENTER MEMORIZED PLAN';
        this.els.centerBanner.classList.remove('hidden');

        this.renderModeActionBar();
        this.updateHUD();
        this.updateScrambleBar();
    },

    // =========================================================================
    // MOVE INPUT, HINTS & EXECUTION
    // =========================================================================

    isLockedForSwipe() {
        return true;
    },

    executeCanonicalSwipe(canonMoveId) {
        if (!this.isMoveEntryMode()) return;
        const viewMoveId = canonicalMoveToView(canonMoveId, this.state.yRot);
        this.executeUserMove(viewMoveId);
    },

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
            this.showToast('Max 20 moves per plan', 'amber');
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
            this.showToast('Queue your planned moves first', 'amber');
            return;
        }

        this.stopAllTimers();
        this.clearHint();
        st.phase = 'executing';
        st.currentCrossState = st.initialCrossState;
        st.executingIndex = -1;

        const edgeCount = this.getActiveEdgeCount();
        const isHidden = this.isHiddenCentersActive();

        Cube3D.blindHidden = false;
        Cube3D.hiddenSideCenters = false;
        Cube3D.resetSolved();
        st.scrambleMoves.forEach((id) => Cube3D.applyMoveInstant(id));
        this.updateMovePadColors();
        this.updateXRay();

        const frontName = COLOR_DISPLAY_NAME[this.getViewFaceColor('F')];
        this.els.centerBannerInner.textContent = isHidden
            ? 'REVEALING CENTERS · EXECUTING PLAN'
            : `EXECUTING PLAN · ${frontName.toUpperCase()} FRONT`;
        this.els.centerBanner.classList.remove('hidden');
        this.renderModeActionBar();
        this.updateHUD();
        this.updateScrambleBar();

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
                    const alignName = MOVES[alignMove].name;
                    this.els.centerBannerInner.textContent = `VALID RELATIVE CROSS · ALIGNING ${alignName}`;
                    this.showToast(`Valid relative order — aligning with ${alignName}`, 'emerald');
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

        const aligned = edgeCount === 4 && CrossSolver.isRelativeCrossAligned(st.currentCrossState);
        this.handleMissedPlan(rem, aligned);
    },

    handleMissedPlan(rem, isRelativeAligned) {
        const st = this.state;
        st.phase = 'plan-missed';
        this.els.centerBannerInner.textContent = isRelativeAligned
            ? 'OFF BY 1 D-TURN · TAP EDIT TO ADJUST'
            : `${rem} MOVE${rem > 1 ? 'S' : ''} REMAINING · TAP EDIT`;
        this.els.centerBanner.classList.remove('hidden');
        this.renderModeActionBar();
        this.updateHUD();
        this.showToast(
            isRelativeAligned
                ? "Almost — finish with D, D', or D2"
                : `${rem} move${rem > 1 ? 's' : ''} remaining`,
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
            this.showToast('Queued plan solves the cross — ready to Submit', 'emerald');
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
        this.showToast(`Next optimal move: ${move.name} (${FACE_LABELS[move.face]})`, 'emerald');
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
            ? 'OPTIMAL RELATIVE'
            : `OPTIMAL (${COLOR_DISPLAY_NAME[this.getViewFaceColor('F')].toUpperCase()} F)`;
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
                }, 1200);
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

        if (this.isHiddenCentersActive()) {
            this.els.resBadge.textContent = directAligned ? 'DIRECT RELATIVE MATCH' : 'VALID RELATIVE CROSS';
            this.els.resBadge.className = 'status-badge emerald';
            this.els.resTitle.textContent = isPerfect ? 'Optimal Color Order' : 'Relative Cross Built';
            this.els.resSubtitle.textContent = directAligned
                ? 'Relative order matched the hidden centers directly.'
                : `Correct relative order — aligned with ${alignMoveName}.`;
        } else if (st.mode === 'blind15') {
            this.els.resBadge.textContent = firstTry ? 'CLEAN 15S BLIND' : 'BLIND SOLVED';
            this.els.resBadge.className = 'status-badge emerald';
            this.els.resTitle.textContent = isPerfect ? 'Optimal Blind Cross' : 'Blind Execution Clean';
            this.els.resSubtitle.textContent = `Inspected in ${(st.wcaInspectMs / 1000).toFixed(2)}s and executed from memory.`;
        } else if (isPerfect) {
            this.els.resBadge.textContent = 'OPTIMAL PAR';
            this.els.resBadge.className = 'status-badge emerald';
            this.els.resTitle.textContent = 'Perfect Cross';
            this.els.resSubtitle.textContent = 'Matched the shortest mathematically possible solution.';
        } else if (yourCount <= optCount + 2) {
            this.els.resBadge.textContent = `${eff}% EFFICIENCY`;
            this.els.resBadge.className = 'status-badge neutral';
            this.els.resTitle.textContent = 'Clean Cross';
            this.els.resSubtitle.textContent = `${yourCount - optCount} move${yourCount - optCount > 1 ? 's' : ''} above optimal par.`;
        } else {
            this.els.resBadge.textContent = `SOLVED · ${eff}%`;
            this.els.resBadge.className = 'status-badge amber';
            this.els.resTitle.textContent = 'Cross Complete';
            this.els.resSubtitle.textContent = 'Watch Best to inspect a tighter edge chain.';
        }

        this.els.resYourMoves.textContent = String(yourCount);
        this.els.resOptMoves.textContent = String(optCount);
        this.els.resTimeLabel.textContent = st.mode === 'blind15' ? 'Inspect' : 'Time';
        this.els.resTime.textContent = `${(timeMs / 1000).toFixed(2)}s`;

        const frontName = COLOR_DISPLAY_NAME[this.getViewFaceColor('F')];
        this.els.resYourLabel.textContent = this.isHiddenCentersActive()
            ? 'Your Relative Plan'
            : `Your Plan (${frontName} Front)`;
        this.els.resOptLabel.textContent = this.isHiddenCentersActive()
            ? `Optimal Relative (${optCount} moves)`
            : `Optimal (${frontName} Front · ${optCount} moves)`;

        this.els.resYourSeq.textContent = simplified.map((id) => MOVES[id].name).join(' ') || '—';
        this.els.resOptSeq.textContent = st.optimalSolution
            .map((id) => MOVES[canonicalMoveToView(id, st.yRot)].name)
            .join(' ');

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
                this.els.btnModalNext.textContent = 'Finish Daily';
            } else {
                this.els.dailySummaryBox.classList.add('hidden');
                this.els.btnModalNext.textContent = `Round ${st.dailyRound + 2}/5`;
            }
        } else {
            this.els.dailySummaryBox.classList.add('hidden');
            this.els.btnModalNext.textContent = 'Next Cross';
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
            btn.type = 'button';
            btn.className = 'btn-amber';
            btn.innerHTML = `${Icons.eyeOff(13)}<span>Ready</span>`;
            btn.addEventListener('click', () => this.enterBlindPhase(false));
            bar.appendChild(btn);
            return;
        }

        if (st.phase === 'plan-missed') {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'btn-amber';
            btn.innerHTML = `${Icons.edit(13)}<span>Edit</span>`;
            btn.addEventListener('click', () => this.editPlanAfterMiss(false));
            bar.appendChild(btn);
            return;
        }

        if (st.mode === 'plan' && st.guidedHints && !st.dailyActive && st.phase === 'planning') {
            const hintBtn = document.createElement('button');
            hintBtn.type = 'button';
            hintBtn.className = 'btn-ghost';
            hintBtn.style.width = '32px';
            hintBtn.style.padding = '0';
            hintBtn.innerHTML = Icons.sparkles(14);
            hintBtn.title = 'Next optimal move from current plan';
            hintBtn.addEventListener('click', () => this.triggerHint());
            bar.appendChild(hintBtn);
        }

        const hasMoves = st.planMoves.length > 0 && (st.phase === 'planning' || st.phase === 'blind-entry');
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = hasMoves ? 'btn-primary' : 'btn-ghost';
        btn.disabled = !hasMoves;
        btn.innerHTML = st.mode === 'blind15' || this.isHiddenCentersActive()
            ? `${Icons.play(11)}<span>Reveal</span>`
            : `${Icons.play(11)}<span>Submit</span>`;
        btn.addEventListener('click', () => this.submitPlan());
        bar.appendChild(btn);
    },

    updateHUD() {
        const st = this.state;
        if (!this.isMoveEntryMode()) return;

        const edgeCount = this.getActiveEdgeCount();
        const isHidden = this.isHiddenCentersActive();

        this.els.crossColorSwatch.style.backgroundColor = COLOR_CSS[st.activeCrossColor];
        this.els.badgePar.textContent = isHidden ? `REL PAR ${st.optimalPar}` : `PAR ${st.optimalPar}`;

        if (st.mode === 'plan' && st.guidedHints && !st.dailyActive) {
            const plannedState = st.phase === 'executing' ? st.currentCrossState : this.getPlannedCanonicalState();
            const rem = CrossSolver.getDistance(plannedState, edgeCount);
            this.els.badgeExtraSep.classList.remove('hidden');
            this.els.badgeExtraText.classList.remove('hidden');
            this.els.badgeExtraText.textContent = `LEFT ${rem}`;
        } else if (edgeCount < 4) {
            this.els.badgeExtraSep.classList.remove('hidden');
            this.els.badgeExtraText.classList.remove('hidden');
            this.els.badgeExtraText.textContent = `${edgeCount} EDGES`;
        } else {
            this.els.badgeExtraSep.classList.add('hidden');
            this.els.badgeExtraText.classList.add('hidden');
        }

        this.els.htmCount.textContent = String(simplifyMoves(st.planMoves).length);

        const phaseText = {
            planning: isHidden ? 'RELATIVE' : 'PLAN',
            'wca-inspect': 'INSPECT',
            'blind-entry': 'BLIND',
            executing: 'RUNNING',
            'plan-missed': 'MISSED',
            solved: 'SOLVED',
            replaying: 'REPLAY'
        };
        this.els.phaseLabel.textContent = phaseText[st.phase] || 'PLAN';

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
            strip.innerHTML = `<span class="plan-placeholder">${prompt}</span>`;
        } else {
            strip.innerHTML = '';
            st.planMoves.forEach((id, idx) => {
                const chip = document.createElement('span');
                const isActive = (st.phase === 'executing' && idx === st.executingIndex);
                const isDone = (st.phase === 'executing' && idx < st.executingIndex);
                chip.className = isActive ? 'move-token is-active' : (isDone ? 'move-token is-done' : 'move-token');
                chip.textContent = MOVES[id].name;
                strip.appendChild(chip);
            });
            strip.scrollLeft = strip.scrollWidth;
        }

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
            tile.style.borderRadius = '3px';
            tile.style.border = '1px solid rgba(255,255,255,0.08)';

            if (cell && cell.isSolved) solvedEdges++;

            if (!cell || (Cube3D.blindHidden && !cell.isCenter)) {
                tile.style.backgroundColor = '#18181d';
            } else if (cell.isNeonTarget) {
                tile.style.backgroundColor = COLOR_CSS[cell.colorName] || '#fbbf24';
                tile.style.borderColor = '#fbbf24';
                tile.style.boxShadow = '0 0 6px rgba(251, 191, 36, 0.8)';
            } else if (cell.isCenter || cell.isCrossEdge || !Cube3D.focusMode) {
                tile.style.backgroundColor = COLOR_CSS[cell.colorName] || '#26262f';
                tile.style.borderColor = cell.isSolved ? '#34d399' : 'rgba(0,0,0,0.45)';
            } else {
                tile.style.backgroundColor = '#222229';
            }
            this.els.xrayGrid.appendChild(tile);
        });

        this.els.xrayProgress.textContent = Cube3D.blindHidden
            ? 'D · BLIND'
            : `D · ${solvedEdges}/${edgeCount}`;
    },

    // =========================================================================
    // DAILY RANKED & SKILL PROFILE MODALS
    // =========================================================================

    openDailyModal() {
        const dateKey = getTodayDateKey();
        const today = SkillStore.getTodayDailyRun();
        this.els.dailyDateLabel.textContent = `${dateKey} (UTC) · Shared 5-scramble set`;

        if (today) {
            const fmt = today.format === 'blind15' ? 'WCA 15s Blind' : 'Plan & Submit';
            this.els.dailyTodayStatus.innerHTML = `
                <div class="row-between">
                    <span class="text-emerald" style="font-size:12px;font-weight:700;">Today's Run Recorded</span>
                    <span class="text-muted" style="font-size:11px;font-weight:600;">${fmt}</span>
                </div>
                <div class="mono" style="font-size:12px;font-weight:700;">
                    ${today.cleanCount}/${today.totalRounds} Clean · ${today.perfectCount} Optimal · ${today.avgEfficiency}% Eff · ${(today.totalTimeMs / 1000).toFixed(1)}s
                </div>
                <div class="text-muted" style="font-size:11px;">Run again anytime to beat your daily efficiency.</div>
            `;
        } else {
            this.els.dailyTodayStatus.innerHTML = `
                <div style="font-size:12px;font-weight:700;">Not completed today</div>
                <div class="text-sec" style="font-size:11px;line-height:1.45;">Complete 5 escalating crosses (4 → 5 → 5 → 6 → 7 optimal moves) deterministically seeded for everyone today.</div>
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
        const pl = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

        const renderSkillBar = (iconHtml, title, valueText, subText, pct, fillColor) => `
            <div class="skill-bar-card">
                <div class="skill-bar-head">
                    <span class="row-gap" style="gap:7px;">${iconHtml}<span>${title}</span></span>
                    <span class="mono" style="font-weight:700;color:${fillColor};">${valueText}</span>
                </div>
                <div class="skill-track">
                    <div class="skill-fill" style="width:${Math.max(0, Math.min(100, pct || 0))}%;background:${fillColor};"></div>
                </div>
                <div class="text-muted" style="font-size:11px;">${subText}</div>
            </div>
        `;

        const lvNames = [['2-3', 'Lv 1'], ['4', 'Lv 2'], ['5', 'Lv 3'], ['6', 'Lv 4'], ['7-8', 'Lv 5']];
        const lvPills = lvNames.map(([key, lbl]) => {
            const lv = m.planByLevel[key];
            const eff = lv && lv.solves > 0 ? `${Math.round(lv.effSum / lv.solves)}%` : '--';
            return `
                <div class="lv-pill">
                    <div class="text-muted" style="font-size:9px;font-weight:700;">${lbl}</div>
                    <div class="mono" style="font-size:11px;font-weight:700;margin-top:2px;">${eff}</div>
                </div>
            `;
        }).join('');

        const reflexSpeedPct = m.reflexAvgMs !== null ? Math.max(10, Math.min(100, Math.round((2500 - m.reflexAvgMs) / 20))) : 0;

        this.els.profileContent.innerHTML = `
            <div class="metric-grid-3">
                <div class="metric-box">
                    <div class="metric-label">Total Solved</div>
                    <div class="metric-val">${m.solved}</div>
                </div>
                <div class="metric-box">
                    <div class="metric-label">Best Streak</div>
                    <div class="metric-val text-amber">${m.bestStreak}</div>
                </div>
                <div class="metric-box">
                    <div class="metric-label">Daily Runs</div>
                    <div class="metric-val text-emerald">${m.dailyCount}</div>
                </div>
            </div>

            ${renderSkillBar(
                Icons.cube(14),
                'Planning Efficiency',
                m.avgPlanEff !== null ? `${m.avgPlanEff}%` : '--',
                m.planSolves > 0 ? `${m.planSolves === 1 ? '1 planned cross' : `${m.planSolves} planned crosses`} across Levels 1–5` : 'Complete a Plan & Submit solve to track efficiency',
                m.avgPlanEff || 0,
                '#f4f4f6'
            )}

            <div class="lv-grid-5">${lvPills}</div>

            ${renderSkillBar(
                Icons.timer(14),
                'WCA 15s Blind Accuracy',
                m.blindAcc !== null ? `${m.blindAcc}%` : '--',
                m.blindAttempts > 0 ? `${pl(m.blindAttempts, 'attempt')} · Avg inspect ${m.blindAvgInspect}s` : 'Complete a 15s Blind attempt to track first-try accuracy',
                m.blindAcc || 0,
                '#fbbf24'
            )}

            ${renderSkillBar(
                Icons.grid(14),
                'Color Scheme Speed & Relative',
                m.reflexAvgMs !== null ? `${m.reflexAvgMs}ms (${m.reflexAcc}%)` : (m.hiddenAcc !== null ? `${m.hiddenAcc}% Rel` : '--'),
                `${pl(m.reflexQuestions, 'reflex question')} · ${pl(m.hiddenAttempts, 'Hidden Centers run')}${m.hiddenAcc !== null ? ` (${m.hiddenAcc}% valid)` : ''}`,
                m.reflexAvgMs !== null ? reflexSpeedPct : (m.hiddenAcc || 0),
                '#34d399'
            )}

            ${renderSkillBar(
                Icons.compass(14),
                'CN Scouting Accuracy',
                m.scoutAcc !== null ? `${m.scoutAcc}%` : '--',
                m.scoutAttempts > 0 ? `${pl(m.scoutAttempts, 'scramble')} scouted for shortest cross` : 'Scout Dual or Full CN scrambles to build this metric',
                m.scoutAcc || 0,
                '#38bdf8'
            )}

            ${renderSkillBar(
                Icons.crosshair(14),
                'Cross + 1 Lookahead',
                m.lookaheadAcc !== null ? `${m.lookaheadAcc}%` : '--',
                m.lookaheadAttempts > 0 ? `${pl(m.lookaheadAttempts, 'F2L corner prediction')}` : 'Track highlighted F2L corners to eliminate pauses',
                m.lookaheadAcc || 0,
                '#fbbf24'
            )}

            <div class="seq-box" style="font-size:11px;color:var(--text-secondary);line-height:1.45;">
                <strong style="color:var(--text-primary);">Cloud Sync Ready</strong>
                <span>All 5 skill metrics &amp; Daily Runs are persisted locally in v2 schema, ready to connect to Supabase Auth &amp; Global Leaderboards.</span>
            </div>
        `;
    },

    // =========================================================================
    // TIMER, TOASTS & CONFETTI
    // =========================================================================

    startTimer() {
        this.stopTimer();
        this.state.timerStartMs = performance.now() - this.state.elapsedMs;
        this.els.timerDisplay.className = 'timer-value';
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
            this.els.timerDisplay.className = 'timer-value';
        }
    },

    showToast(message, tone) {
        const toast = document.createElement('div');
        toast.className = `studio-toast ${tone === 'emerald' ? 'emerald' : (tone === 'amber' ? 'amber' : '')}`;
        toast.textContent = message;
        this.els.toastContainer.appendChild(toast);
        setTimeout(() => {
            toast.classList.add('is-fading');
            setTimeout(() => toast.remove(), 260);
        }, 2100);
    },

    spawnConfetti() {
        const colors = ['#f4f4f6', '#34d399', '#facc15', '#f97316', '#2563eb', '#dc2626'];
        for (let i = 0; i < 26; i++) {
            const piece = document.createElement('div');
            piece.className = 'confetti-piece';
            piece.style.left = `${12 + Math.random() * 76}%`;
            piece.style.top = `${Math.random() * 18}%`;
            piece.style.backgroundColor = colors[i % colors.length];
            piece.style.animationDelay = `${Math.random() * 0.22}s`;
            this.els.confettiLayer.appendChild(piece);
            setTimeout(() => piece.remove(), 1650);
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
