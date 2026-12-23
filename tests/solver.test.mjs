import test from 'node:test';
import assert from 'node:assert/strict';

import {
    ALL_CROSS_COLORS,
    CROSS_SCHEMES,
    SCHEME_FACE_MAP,
    MOVES,
    MOVE_NAME_TO_ID,
    mulberry32,
    canonicalCornerToViewSlot,
    viewSlotToCanonicalCorner,
    getOrientationColors,
    remapMoveToCrossColor
} from '../src/constants.js';
import { CrossSolver, trackPositionThroughMoves } from '../src/solver.js';
import { ganFaceToCanonical, ganMoveToCanonicalId } from '../src/smartcube.js';

CrossSolver.init();

test('CrossSolver initializes all 4 BFS tables with exact reachability', () => {
    assert.equal(CrossSolver.ready, true);

    // Every state in 4-edge, 3-edge, 2-edge, and relative 4-edge must be reachable (dist !== 255)
    for (let i = 0; i < CrossSolver.dist4.length; i++) {
        assert.notEqual(CrossSolver.dist4[i], 255);
        assert.ok(CrossSolver.dist4[i] <= 8, 'Max 4-edge cross depth is 8 HTM');
        assert.notEqual(CrossSolver.relDist4[i], 255);
        assert.ok(CrossSolver.relDist4[i] <= CrossSolver.dist4[i]);
    }
    for (let i = 0; i < CrossSolver.dist3.length; i++) {
        assert.notEqual(CrossSolver.dist3[i], 255);
    }
    for (let i = 0; i < CrossSolver.dist2.length; i++) {
        assert.notEqual(CrossSolver.dist2[i], 255);
    }
});

test('Progressive 2-edge, 3-edge, and 4-edge scrambles solve to distance 0', () => {
    const rng = mulberry32(42);
    for (const edgeCount of [2, 3, 4]) {
        for (let depth = 2; depth <= 6; depth++) {
            const p = CrossSolver.generateScramble(depth, rng, { edgeCount });
            assert.equal(p.optimalSolution.length, p.optimalPar);
            const after = CrossSolver.applyMoves(p.initialCrossState, p.optimalSolution, edgeCount);
            assert.equal(CrossSolver.getDistance(after, edgeCount), 0);
        }
    }
});

test('Relative Cross BFS solves to valid relative alignment (dist 0 or 1 D-turn away)', () => {
    const rng = mulberry32(1337);
    for (let depth = 2; depth <= 6; depth++) {
        const p = CrossSolver.generateScramble(depth, rng, { edgeCount: 4, relativeOnly: true });
        assert.equal(p.optimalSolution.length, p.optimalPar);
        const after = CrossSolver.applyMoves(p.initialCrossState, p.optimalSolution, 4);
        assert.equal(CrossSolver.getRelativeDistance(after), 0);
        const alignMove = CrossSolver.getAlignmentMove(after);
        if (alignMove === null) {
            assert.equal(CrossSolver.getDistance(after, 4), 0);
        } else {
            assert.notEqual(alignMove, -1);
            const fullySolved = CrossSolver.applyMove(after, alignMove, 4);
            assert.equal(CrossSolver.getDistance(fullySolved, 4), 0);
        }
    }
});

test('All 6 CROSS_SCHEMES have valid rigid 3D face remappings and Best Cross Scout solves cleanly', () => {
    ALL_CROSS_COLORS.forEach((color) => {
        const map = SCHEME_FACE_MAP[color];
        assert.equal(Object.keys(map).length, 6);
        // Verify white's color on face f equals target scheme's color on mapped face
        for (const [origFace, mappedFace] of Object.entries(map)) {
            assert.equal(CROSS_SCHEMES[color][mappedFace], CROSS_SCHEMES.white[origFace]);
        }
    });

    const rng = mulberry32(999);
    const scoutDual = CrossSolver.generateScoutPuzzle(true, rng);
    assert.deepEqual(scoutDual.candidateColors, ['white', 'yellow']);

    const scoutCN = CrossSolver.generateScoutPuzzle(false, rng);
    assert.equal(scoutCN.candidateColors.length, 6);

    for (const color of ALL_CROSS_COLORS) {
        const info = scoutCN.resultsByColor[color];
        const solved4 = CrossSolver.getSolvedState(4);
        const scrambled = CrossSolver.applyMoves(solved4, info.mappedScramble, 4);
        assert.equal(scrambled, info.stateId);
        const afterOpt = CrossSolver.applyMoves(scrambled, info.optimalSolution, 4);
        assert.equal(CrossSolver.getDistance(afterOpt, 4), 0);
    }

    // Turning R (orange face) rotates orange cross by 90° (1 move to solve), while opposite red cross is untouched (0 moves)!
    const justR = CrossSolver.evaluateAllCrossColors([MOVE_NAME_TO_ID['R']]);
    assert.equal(justR.orange.par, 1, 'Turning orange face (R) offsets orange cross by 1 move');
    assert.equal(justR.red.par, 0, 'Turning opposite face (R=orange) does not disturb red cross at all!');
    assert.equal(justR.white.par, 1);
});

test('Corner slot view/canonical round-trip and Cross+1 lookahead puzzle verification', () => {
    const slots = ['UBL', 'UBR', 'UFL', 'UFR', 'DBL', 'DBR', 'DFL', 'DFR'];
    for (let yRot = 0; yRot < 4; yRot++) {
        for (const slot of slots) {
            const canon = viewSlotToCanonicalCorner(slot, yRot);
            const back = canonicalCornerToViewSlot(canon, yRot);
            assert.equal(back, slot);
        }
    }

    const rng = mulberry32(2026);
    for (let i = 0; i < 10; i++) {
        const p = CrossSolver.generateCrossPlusOnePuzzle(4, rng);
        const recomputedStart = trackPositionThroughMoves(p.targetCornerHomePos, p.scrambleMoves);
        const recomputedEnd = trackPositionThroughMoves(recomputedStart, p.optimalSolution);
        assert.deepEqual(recomputedStart, p.startPos);
        assert.deepEqual(recomputedEnd, p.endPos);
    }
});

test('Color Reflex orientation helper matches WCA BOY scheme', () => {
    // White bottom, Green front -> Orange right, Red left, Blue back, Yellow top
    const wg = getOrientationColors('white', 'green');
    assert.deepEqual(wg, { U: 'yellow', D: 'white', F: 'green', R: 'orange', B: 'blue', L: 'red' });

    // White bottom, Blue front -> Red right, Orange left, Green back
    const wb = getOrientationColors('white', 'blue');
    assert.deepEqual(wb, { U: 'yellow', D: 'white', F: 'blue', R: 'red', B: 'green', L: 'orange' });

    // Yellow bottom, Green front -> Red right, Orange left
    const yg = getOrientationColors('yellow', 'green');
    assert.deepEqual(yg, { U: 'white', D: 'yellow', F: 'green', R: 'red', B: 'blue', L: 'orange' });
});

test('GAN hardware moves (White-Top / Green-Front) map cleanly into all 6 cross-color frames', () => {
    // White cross on Bottom: GAN U (white) -> D, GAN D (yellow) -> U, GAN R (red) -> L, GAN L (orange) -> R
    assert.equal(ganFaceToCanonical('U', 'white'), 'D');
    assert.equal(ganFaceToCanonical('D', 'white'), 'U');
    assert.equal(ganFaceToCanonical('F', 'white'), 'F');
    assert.equal(ganFaceToCanonical('B', 'white'), 'B');
    assert.equal(ganFaceToCanonical('R', 'white'), 'L');
    assert.equal(ganFaceToCanonical('L', 'white'), 'R');

    assert.equal(ganMoveToCanonicalId("U'", 'white'), MOVE_NAME_TO_ID["D'"]);
    assert.equal(ganMoveToCanonicalId('R2', 'white'), MOVE_NAME_TO_ID['L2']);

    // Yellow cross on Bottom: GAN frame is already identical to CROSS_SCHEMES.yellow!
    assert.equal(ganFaceToCanonical('U', 'yellow'), 'U');
    assert.equal(ganFaceToCanonical('R', 'yellow'), 'R');
    assert.equal(ganMoveToCanonicalId("F'", 'yellow'), MOVE_NAME_TO_ID["F'"]);
});
