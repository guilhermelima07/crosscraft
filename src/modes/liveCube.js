// =========================================================================
// LIVE CUBE CONTROLLER (GAN Smart Cube Bluetooth Training Mode)
// Workflow:
//   1. Connect GAN i4 / 16 ui / Gen2-Gen4 via Web Bluetooth
//   2. Guided Scramble: verifies each physical turn live (handles 180° & undo)
//   3. Inspection: optional 15s WCA clock; first physical turn auto-starts!
//   4. Live Solve: 60fps 3D mirror, live TPS & HTM, auto-stop on cross solved!
// =========================================================================

import {
    MOVES,
    MOVE_INVERSE,
    canonicalMoveToView,
    simplifyMoves
} from '../constants.js';
import { CrossSolver } from '../solver.js';
import { SoundFX } from '../audio.js';
import { Icons } from '../icons.js';
import { SmartCube, ganMoveToCanonicalId } from '../smartcube.js';

export class LiveCubeController {
    constructor({
        panelEl,
        timerEl,
        phaseEl,
        onConnectClick,
        onLoadPuzzle,
        onPhysicalTurn,
        onSolved,
        onToast
    }) {
        this.panelEl = panelEl;
        this.timerEl = timerEl;
        this.phaseEl = phaseEl;
        this.onConnectClick = onConnectClick;
        this.onLoadPuzzle = onLoadPuzzle;
        this.onPhysicalTurn = onPhysicalTurn;
        this.onSolved = onSolved;
        this.onToast = onToast;

        this.active = false;
        this.crossColor = 'white';
        this.yRot = 0;
        this.difficulty = '4';
        this.puzzle = null;
        this.currentCrossState = 0;

        // 'scrambling' | 'inspecting' | 'solving' | 'solved'
        this.phase = 'scrambling';
        this.scrambleIdx = 0;
        this.halfTurnDone = false; // Tracks 1st quarter of a 180° scramble move
        this.undoStack = [];       // Canonical inverse moves needed if user turned wrong face

        this.solveMoves = [];      // Canonical moves executed during live solve
        this.solveStartMs = 0;
        this.solveElapsedMs = 0;
        this.timerRaf = null;

        this.unsubMove = SmartCube.on('move', (evt) => this.handleHardwareMove(evt));
        this.unsubStatus = SmartCube.on('status', () => {
            if (this.active) this.render();
        });
    }

    start({ crossColor, depth, difficulty, yRot }) {
        this.active = true;
        this.stopTimer();
        this.crossColor = crossColor || 'white';
        this.yRot = yRot || 0;
        this.difficulty = difficulty || '4';

        this.puzzle = CrossSolver.generateScramble(depth || 4, Math.random, { edgeCount: 4 });
        this.currentCrossState = this.puzzle.initialCrossState;

        this.scrambleIdx = 0;
        this.halfTurnDone = false;
        this.undoStack = [];
        this.solveMoves = [];
        this.solveElapsedMs = 0;
        this.phase = SmartCube.connected ? 'scrambling' : 'inspecting';

        this.onLoadPuzzle({
            crossColor: this.crossColor,
            scrambleMoves: this.puzzle.scrambleMoves,
            initialCrossState: this.puzzle.initialCrossState,
            optimalPar: this.puzzle.optimalPar,
            optimalSolution: this.puzzle.optimalSolution
        });

        this.updateTimerHud('0.00s', this.phase === 'scrambling' ? 'SCRAMBLE' : 'READY');
        this.render();
    }

    stop() {
        this.active = false;
        this.stopTimer();
    }

    setViewRotation(newYRot) {
        this.yRot = newYRot;
        if (this.active) this.render();
    }

    skipScramble() {
        if (!this.active || !this.puzzle) return;
        this.scrambleIdx = this.puzzle.scrambleMoves.length;
        this.halfTurnDone = false;
        this.undoStack = [];
        this.phase = 'inspecting';
        this.currentCrossState = this.puzzle.initialCrossState;
        this.solveMoves = [];
        this.solveElapsedMs = 0;
        this.updateTimerHud('0.00s', 'INSPECT');
        if (this.onToast) this.onToast('Cube synced — make your first turn to start!', 'emerald');
        this.render();
    }

    handleHardwareMove({ ganMove }) {
        if (!this.active || !this.puzzle) return;
        const canonId = ganMoveToCanonicalId(ganMove, this.crossColor);
        if (canonId === null) return;
        this.processCanonicalTurn(canonId);
    }

    processCanonicalTurn(canonId) {
        if (!this.active || !this.puzzle || this.phase === 'solved') return;

        // ---- PHASE 1: GUIDED SCRAMBLE VERIFICATION ----
        if (this.phase === 'scrambling') {
            SoundFX.playTurn(false);

            // If user previously made a wrong turn, check if they undid it
            if (this.undoStack.length > 0) {
                const expectedUndo = this.undoStack[this.undoStack.length - 1];
                if (canonId === expectedUndo) {
                    this.undoStack.pop();
                } else {
                    this.undoStack.push(MOVE_INVERSE[canonId]);
                }
                this.render();
                return;
            }

            const targetId = this.puzzle.scrambleMoves[this.scrambleIdx];
            const targetMove = MOVES[targetId];
            const actualMove = MOVES[canonId];

            if (targetMove.quarters === 2) {
                if (actualMove.faceIdx === targetMove.faceIdx) {
                    if (!this.halfTurnDone) {
                        this.halfTurnDone = true;
                    } else {
                        this.halfTurnDone = false;
                        this.scrambleIdx++;
                    }
                } else {
                    this.undoStack.push(MOVE_INVERSE[canonId]);
                }
            } else if (canonId === targetId) {
                this.scrambleIdx++;
            } else {
                this.undoStack.push(MOVE_INVERSE[canonId]);
            }

            if (this.scrambleIdx >= this.puzzle.scrambleMoves.length && this.undoStack.length === 0) {
                this.phase = 'inspecting';
                this.currentCrossState = this.puzzle.initialCrossState;
                this.solveMoves = [];
                this.updateTimerHud('0.00s', 'INSPECT');
                SoundFX.playHint();
                if (this.onToast) this.onToast('Scramble complete — inspect & start turning!', 'emerald');
            }
            this.render();
            return;
        }

        // ---- PHASE 2 & 3: AUTO-START & LIVE CROSS SOLVE ----
        if (this.phase === 'inspecting') {
            this.phase = 'solving';
            this.solveStartMs = performance.now();
            this.solveMoves = [];
            this.startTimer();
        }

        if (this.phase === 'solving') {
            SoundFX.playTurn(false);
            this.solveMoves.push(canonId);
            this.currentCrossState = CrossSolver.applyMove(this.currentCrossState, canonId, 4);

            if (this.onPhysicalTurn) {
                this.onPhysicalTurn(canonId);
            }

            // Auto-stop the exact millisecond the 4 cross edges are solved!
            if (CrossSolver.getDistance(this.currentCrossState, 4) === 0) {
                this.stopTimer();
                this.solveElapsedMs = Math.max(10, Math.round(performance.now() - this.solveStartMs));
                this.phase = 'solved';
                this.updateTimerHud(`${(this.solveElapsedMs / 1000).toFixed(2)}s`, 'SOLVED');

                const viewMoves = this.solveMoves.map((id) => canonicalMoveToView(id, this.yRot));
                if (this.onSolved) {
                    this.onSolved({
                        moves: viewMoves,
                        elapsedMs: this.solveElapsedMs
                    });
                }
            }
            this.render();
        }
    }

    startTimer() {
        this.stopTimer();
        const tick = (now) => {
            if (!this.active || this.phase !== 'solving') return;
            this.solveElapsedMs = now - this.solveStartMs;
            this.updateTimerHud(`${(this.solveElapsedMs / 1000).toFixed(2)}s`, 'LIVE');
            this.timerRaf = requestAnimationFrame(tick);
        };
        this.timerRaf = requestAnimationFrame(tick);
    }

    stopTimer() {
        if (this.timerRaf) {
            cancelAnimationFrame(this.timerRaf);
            this.timerRaf = null;
        }
    }

    updateTimerHud(timeText, phaseText) {
        if (this.timerEl) {
            this.timerEl.className = 'timer-value';
            this.timerEl.textContent = timeText;
        }
        if (this.phaseEl) {
            this.phaseEl.textContent = phaseText;
        }
    }

    render() {
        if (!this.panelEl || !this.puzzle) return;
        const st = SmartCube.getStatus();

        if (!st.connected) {
            const btnLabel = st.connecting
                ? 'Connecting...'
                : (st.driverLoading ? 'Loading BLE Driver...' : 'Connect GAN Cube');
            const errHtml = st.lastError
                ? `<div class="status-badge amber" style="width:100%;justify-content:center;text-transform:none;letter-spacing:0;font-family:var(--font-sans);font-size:11px;padding:6px 10px;">${st.lastError}</div>`
                : '';

            this.panelEl.innerHTML = `
                <div class="seq-box" style="gap:12px;text-align:center;padding:18px 14px;">
                    <div style="display:flex;flex-direction:column;align-items:center;gap:6px;">
                        <span class="status-badge neutral">${Icons.bluetooth(12)} SMART CUBE LINK</span>
                        <div style="font-size:14px;font-weight:700;color:var(--text-primary);margin-top:2px;">Connect Your GAN Smart Cube</div>
                        <div class="text-sec" style="font-size:12px;line-height:1.45;max-width:300px;">
                            Supports GAN i4, 16 ui, 14 ui, 12 ui, i3, and i Carry over Web Bluetooth. Mirror every physical turn at 60fps with auto-start/stop timing and TPS.
                        </div>
                    </div>

                    ${errHtml}

                    <button id="btn-live-connect" type="button" class="btn-primary" style="width:100%;height:42px;">
                        ${Icons.bluetooth(15)}
                        <span>${btnLabel}</span>
                    </button>

                    <div class="text-muted" style="font-size:11px;">
                        ${st.supported
                            ? 'Works in Chrome / Edge / Brave on Desktop & Android.'
                            : 'Web Bluetooth unavailable here — open in Desktop Chrome/Edge or Bluefy on iPadOS.'}
                    </div>
                </div>
            `;

            const btn = this.panelEl.querySelector('#btn-live-connect');
            if (btn && this.onConnectClick) {
                btn.disabled = st.connecting;
                btn.addEventListener('click', () => this.onConnectClick());
            }
            return;
        }

        // Connected view: Guided Scramble -> Inspect -> Live Solve
        const htmCount = simplifyMoves(this.solveMoves).length;
        const tps = this.solveElapsedMs > 120
            ? (htmCount / (this.solveElapsedMs / 1000)).toFixed(1)
            : '0.0';

        let bodyHtml = '';

        if (this.phase === 'scrambling') {
            const tokensHtml = this.puzzle.scrambleMoves.map((canonId, idx) => {
                const viewName = MOVES[canonicalMoveToView(canonId, this.yRot)].name;
                const cls = idx < this.scrambleIdx
                    ? 'move-token is-done'
                    : (idx === this.scrambleIdx ? 'move-token is-active' : 'move-token');
                return `<span class="${cls}">${viewName}</span>`;
            }).join('');

            const undoBanner = this.undoStack.length > 0
                ? `<div class="status-badge amber" style="width:fit-content;">Undo turn: ${MOVES[canonicalMoveToView(this.undoStack[this.undoStack.length - 1], this.yRot)].name}</div>`
                : (this.halfTurnDone
                    ? '<div class="text-sec mono" style="font-size:11px;">Turn same face 1 more quarter for 180°</div>'
                    : '<div class="text-muted" style="font-size:11px;">Turn your GAN cube to match each highlighted move.</div>');

            bodyHtml = `
                <div class="seq-box" style="gap:10px;">
                    <div class="row-between">
                        <span class="section-label" style="margin:0;">Guided Scramble (${this.scrambleIdx}/${this.puzzle.scrambleMoves.length})</span>
                        <button id="btn-live-skip-scramble" type="button" class="btn-ghost" style="height:26px;font-size:11px;">Already Scrambled</button>
                    </div>
                    <div class="row-gap" style="flex-wrap:wrap;gap:5px;">
                        ${tokensHtml}
                    </div>
                    ${undoBanner}
                </div>
            `;
        } else {
            const liveSeq = this.solveMoves.length > 0
                ? simplifyMoves(this.solveMoves).map((id) => MOVES[canonicalMoveToView(id, this.yRot)].name).join(' ')
                : 'Make your first physical turn to auto-start...';

            bodyHtml = `
                <div class="metric-grid-3">
                    <div class="metric-box">
                        <div class="metric-label">HTM</div>
                        <div class="metric-val">${htmCount}</div>
                    </div>
                    <div class="metric-box">
                        <div class="metric-label">Optimal</div>
                        <div class="metric-val text-emerald">${this.puzzle.optimalPar}</div>
                    </div>
                    <div class="metric-box">
                        <div class="metric-label">TPS</div>
                        <div class="metric-val text-amber">${tps}</div>
                    </div>
                </div>
                <div class="seq-box" style="gap:6px;">
                    <div class="metric-label">${this.phase === 'inspecting' ? 'Ready — Inspect Real Cube' : 'Live Physical Turns'}</div>
                    <div class="mono" style="font-size:12px;color:${this.solveMoves.length ? 'var(--text-primary)' : 'var(--text-muted)'};word-break:break-word;">${liveSeq}</div>
                </div>
            `;
        }

        this.panelEl.innerHTML = `
            <div class="col-gap" style="gap:10px;">
                <div class="row-between">
                    <span class="status-badge emerald">
                        ${Icons.bluetooth(11)} ${st.deviceName}${st.batteryLevel !== null ? ` · ${st.batteryLevel}%` : ''}
                    </span>
                    <button id="btn-live-next" type="button" class="util-btn-next" style="height:30px;padding:0 12px;font-size:11px;">
                        <span>Next</span> ${Icons.arrowRight(13)}
                    </button>
                </div>
                ${bodyHtml}
            </div>
        `;

        const skipBtn = this.panelEl.querySelector('#btn-live-skip-scramble');
        if (skipBtn) skipBtn.addEventListener('click', () => this.skipScramble());

        const nextBtn = this.panelEl.querySelector('#btn-live-next');
        if (nextBtn) {
            nextBtn.addEventListener('click', () => {
                window.dispatchEvent(new CustomEvent('crosscraft:next-puzzle'));
            });
        }
    }
}
