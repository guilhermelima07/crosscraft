// =========================================================================
// EXACT MULTI-MODE CFOP CROSS SOLVER
// - 4-Edge Exact BFS (190,080 states)
// - Relative 4-Edge Exact BFS (4 D-rotation goal states)
// - 3-Edge Progressive Exact BFS (10,560 states)
// - 2-Edge Progressive Exact BFS (528 states)
// - Full 6-Color CN Best Cross Scout Evaluator
// - Exact 3D F2L Corner Lookahead Tracker (Cross + 1)
// =========================================================================

import {
    ALL_CROSS_COLORS,
    MOVES,
    MOVE_NAME_TO_ID,
    MOVE_INVERSE,
    rotateIntVec,
    simplifyMoves,
    remapMoveToCrossColor
} from './constants.js';

const TOTAL_STATES_4 = 190080; // P(12,4) * 2^4
const TOTAL_STATES_3 = 10560;  // P(12,3) * 2^3
const TOTAL_STATES_2 = 528;    // P(12,2) * 2^2

// 12 edge slots: 0..3 are the 4 D-face cross edges (DF, DR, DB, DL)
export const EDGE_SLOTS = [
    { pos: [ 0, -1,  1], primary: [ 0, -1,  0] }, // 0: DF
    { pos: [ 1, -1,  0], primary: [ 0, -1,  0] }, // 1: DR
    { pos: [ 0, -1, -1], primary: [ 0, -1,  0] }, // 2: DB
    { pos: [-1, -1,  0], primary: [ 0, -1,  0] }, // 3: DL
    { pos: [ 1,  0,  1], primary: [ 0,  0,  1] }, // 4: FR
    { pos: [-1,  0,  1], primary: [ 0,  0,  1] }, // 5: FL
    { pos: [-1,  0, -1], primary: [ 0,  0, -1] }, // 6: BL
    { pos: [ 1,  0, -1], primary: [ 0,  0, -1] }, // 7: BR
    { pos: [ 0,  1,  1], primary: [ 0,  1,  0] }, // 8: UF
    { pos: [ 1,  1,  0], primary: [ 0,  1,  0] }, // 9: UR
    { pos: [ 0,  1, -1], primary: [ 0,  1,  0] }, // 10: UB
    { pos: [-1,  1,  0], primary: [ 0,  1,  0] }  // 11: UL
];

// The 4 D-layer F2L corners (home positions on bottom layer)
export const F2L_CORNER_HOMES = [
    [ 1, -1,  1], // DFR
    [-1, -1,  1], // DFL
    [ 1, -1, -1], // DBR
    [-1, -1, -1]  // DBL
];

// Track a single 3D integer cubie position through a sequence of canonical moves
export function trackPositionThroughMoves(startPos, moveIds) {
    let pos = [...startPos];
    for (let i = 0; i < moveIds.length; i++) {
        const move = MOVES[moveIds[i]];
        const axisIdx = move.axis === 'x' ? 0 : (move.axis === 'y' ? 1 : 2);
        if (pos[axisIdx] === move.layer) {
            pos = rotateIntVec(pos, move.axis, move.axisSteps);
        }
    }
    return pos;
}

export const CrossSolver = {
    TOTAL_STATES: TOTAL_STATES_4,
    edgeMoveSlot: null,   // [18][12] destination edge slot
    edgeMoveFlip: null,   // [18][12] orientation flip (0 or 1)

    dist4: null,          // Uint8Array(190080) exact optimal 4-edge HTM distance
    relDist4: null,       // Uint8Array(190080) exact optimal relative 4-edge distance
    dist3: null,          // Uint8Array(10560)  exact optimal 3-edge HTM distance
    dist2: null,          // Uint8Array(528)    exact optimal 2-edge HTM distance

    depthBuckets4: null,
    relDepthBuckets4: null,
    depthBuckets3: null,
    depthBuckets2: null,

    ready: false,

    init() {
        if (this.ready) return;

        // 1. Build exact 12-edge move lookup tables directly from 3D rotation math
        const posToSlot = new Map();
        EDGE_SLOTS.forEach((slot, idx) => {
            posToSlot.set(slot.pos.join(','), idx);
        });

        this.edgeMoveSlot = Array.from({ length: 18 }, () => new Uint8Array(12));
        this.edgeMoveFlip = Array.from({ length: 18 }, () => new Uint8Array(12));

        for (let mId = 0; mId < 18; mId++) {
            const move = MOVES[mId];
            const axisIdx = move.axis === 'x' ? 0 : (move.axis === 'y' ? 1 : 2);
            for (let s = 0; s < 12; s++) {
                const slot = EDGE_SLOTS[s];
                if (slot.pos[axisIdx] === move.layer) {
                    const newPos = rotateIntVec(slot.pos, move.axis, move.axisSteps);
                    const newNorm = rotateIntVec(slot.primary, move.axis, move.axisSteps);
                    const destSlot = posToSlot.get(newPos.join(','));
                    const destPrim = EDGE_SLOTS[destSlot].primary;
                    const sameNorm = (
                        newNorm[0] === destPrim[0] &&
                        newNorm[1] === destPrim[1] &&
                        newNorm[2] === destPrim[2]
                    );
                    this.edgeMoveSlot[mId][s] = destSlot;
                    this.edgeMoveFlip[mId][s] = sameNorm ? 0 : 1;
                } else {
                    this.edgeMoveSlot[mId][s] = s;
                    this.edgeMoveFlip[mId][s] = 0;
                }
            }
        }

        // 2. Full 4-Edge Exact BFS (190,080 states)
        const solved4 = this.encode4(0, 1, 2, 3, 0, 0, 0, 0);
        const res4 = this._runBFS4([solved4]);
        this.dist4 = res4.dist;
        this.depthBuckets4 = res4.buckets;

        // 3. Relative 4-Edge Exact BFS (seeded with solved + D, D', D2 rotations)
        const relGoals = [
            solved4,
            this.applyMove4(solved4, MOVE_NAME_TO_ID['D']),
            this.applyMove4(solved4, MOVE_NAME_TO_ID["D'"]),
            this.applyMove4(solved4, MOVE_NAME_TO_ID['D2'])
        ];
        const resRel = this._runBFS4(relGoals);
        this.relDist4 = resRel.dist;
        this.relDepthBuckets4 = resRel.buckets;

        // 4. Progressive 3-Edge Exact BFS (10,560 states: DF, DR, DB)
        const res3 = this._runBFS3();
        this.dist3 = res3.dist;
        this.depthBuckets3 = res3.buckets;

        // 5. Progressive 2-Edge Exact BFS (528 states: DF, DR)
        const res2 = this._runBFS2();
        this.dist2 = res2.dist;
        this.depthBuckets2 = res2.buckets;

        this.ready = true;
    },

    // --- 4-Edge Encoding / Decoding / BFS ---
    encode4(p0, p1, p2, p3, o0, o1, o2, o3) {
        const r0 = p0;
        const r1 = p1 - (p1 > p0 ? 1 : 0);
        const r2 = p2 - (p2 > p0 ? 1 : 0) - (p2 > p1 ? 1 : 0);
        const r3 = p3 - (p3 > p0 ? 1 : 0) - (p3 > p1 ? 1 : 0) - (p3 > p2 ? 1 : 0);
        const posIdx = ((r0 * 11 + r1) * 10 + r2) * 9 + r3;
        const oriIdx = (o0 << 3) | (o1 << 2) | (o2 << 1) | o3;
        return (posIdx << 4) | oriIdx;
    },

    decode4Into(stateId, outP, outO) {
        const oriIdx = stateId & 15;
        outO[0] = (oriIdx >> 3) & 1;
        outO[1] = (oriIdx >> 2) & 1;
        outO[2] = (oriIdx >> 1) & 1;
        outO[3] = oriIdx & 1;

        let posIdx = stateId >> 4;
        const r3 = posIdx % 9; posIdx = (posIdx - r3) / 9;
        const r2 = posIdx % 10; posIdx = (posIdx - r2) / 10;
        const r1 = posIdx % 11;
        const r0 = (posIdx - r1) / 11;

        let used = 0;
        const ranks = [r0, r1, r2, r3];
        for (let k = 0; k < 4; k++) {
            let rem = ranks[k];
            let val = 0;
            while (true) {
                if ((used & (1 << val)) === 0) {
                    if (rem === 0) break;
                    rem--;
                }
                val++;
            }
            outP[k] = val;
            used |= (1 << val);
        }
    },

    applyMove4(stateId, mId) {
        const p = [0, 0, 0, 0];
        const o = [0, 0, 0, 0];
        this.decode4Into(stateId, p, o);
        const ms = this.edgeMoveSlot[mId];
        const mf = this.edgeMoveFlip[mId];
        return this.encode4(
            ms[p[0]], ms[p[1]], ms[p[2]], ms[p[3]],
            o[0] ^ mf[p[0]], o[1] ^ mf[p[1]], o[2] ^ mf[p[2]], o[3] ^ mf[p[3]]
        );
    },

    _runBFS4(goalStates) {
        const dist = new Uint8Array(TOTAL_STATES_4);
        dist.fill(255);
        const queue = new Int32Array(TOTAL_STATES_4);
        let qHead = 0;
        let qTail = 0;

        const buckets = Array.from({ length: 9 }, () => []);
        for (const g of goalStates) {
            if (dist[g] === 255) {
                dist[g] = 0;
                queue[qTail++] = g;
                buckets[0].push(g);
            }
        }

        const tmpP = [0, 0, 0, 0];
        const tmpO = [0, 0, 0, 0];

        while (qHead < qTail) {
            const stateId = queue[qHead++];
            const nextD = dist[stateId] + 1;

            this.decode4Into(stateId, tmpP, tmpO);
            const p0 = tmpP[0], p1 = tmpP[1], p2 = tmpP[2], p3 = tmpP[3];
            const o0 = tmpO[0], o1 = tmpO[1], o2 = tmpO[2], o3 = tmpO[3];

            for (let mId = 0; mId < 18; mId++) {
                const ms = this.edgeMoveSlot[mId];
                const mf = this.edgeMoveFlip[mId];
                const nextId = this.encode4(
                    ms[p0], ms[p1], ms[p2], ms[p3],
                    o0 ^ mf[p0], o1 ^ mf[p1], o2 ^ mf[p2], o3 ^ mf[p3]
                );
                if (dist[nextId] === 255) {
                    dist[nextId] = nextD;
                    queue[qTail++] = nextId;
                    if (nextD <= 8 && buckets[nextD].length < 4000) {
                        buckets[nextD].push(nextId);
                    }
                }
            }
        }
        return { dist, buckets };
    },

    // --- 3-Edge Encoding / Decoding / BFS ---
    encode3(p0, p1, p2, o0, o1, o2) {
        const r0 = p0;
        const r1 = p1 - (p1 > p0 ? 1 : 0);
        const r2 = p2 - (p2 > p0 ? 1 : 0) - (p2 > p1 ? 1 : 0);
        const posIdx = (r0 * 11 + r1) * 10 + r2;
        const oriIdx = (o0 << 2) | (o1 << 1) | o2;
        return (posIdx << 3) | oriIdx;
    },

    decode3Into(stateId, outP, outO) {
        const oriIdx = stateId & 7;
        outO[0] = (oriIdx >> 2) & 1;
        outO[1] = (oriIdx >> 1) & 1;
        outO[2] = oriIdx & 1;

        let posIdx = stateId >> 3;
        const r2 = posIdx % 10; posIdx = (posIdx - r2) / 10;
        const r1 = posIdx % 11;
        const r0 = (posIdx - r1) / 11;

        let used = 0;
        const ranks = [r0, r1, r2];
        for (let k = 0; k < 3; k++) {
            let rem = ranks[k];
            let val = 0;
            while (true) {
                if ((used & (1 << val)) === 0) {
                    if (rem === 0) break;
                    rem--;
                }
                val++;
            }
            outP[k] = val;
            used |= (1 << val);
        }
    },

    applyMove3(stateId, mId) {
        const p = [0, 0, 0];
        const o = [0, 0, 0];
        this.decode3Into(stateId, p, o);
        const ms = this.edgeMoveSlot[mId];
        const mf = this.edgeMoveFlip[mId];
        return this.encode3(
            ms[p[0]], ms[p[1]], ms[p[2]],
            o[0] ^ mf[p[0]], o[1] ^ mf[p[1]], o[2] ^ mf[p[2]]
        );
    },

    _runBFS3() {
        const dist = new Uint8Array(TOTAL_STATES_3);
        dist.fill(255);
        const queue = new Int32Array(TOTAL_STATES_3);
        let qHead = 0;
        let qTail = 0;

        const solved3 = this.encode3(0, 1, 2, 0, 0, 0);
        dist[solved3] = 0;
        queue[qTail++] = solved3;

        const buckets = Array.from({ length: 9 }, () => []);
        buckets[0].push(solved3);

        const tmpP = [0, 0, 0];
        const tmpO = [0, 0, 0];

        while (qHead < qTail) {
            const stateId = queue[qHead++];
            const nextD = dist[stateId] + 1;
            this.decode3Into(stateId, tmpP, tmpO);
            const p0 = tmpP[0], p1 = tmpP[1], p2 = tmpP[2];
            const o0 = tmpO[0], o1 = tmpO[1], o2 = tmpO[2];

            for (let mId = 0; mId < 18; mId++) {
                const ms = this.edgeMoveSlot[mId];
                const mf = this.edgeMoveFlip[mId];
                const nextId = this.encode3(
                    ms[p0], ms[p1], ms[p2],
                    o0 ^ mf[p0], o1 ^ mf[p1], o2 ^ mf[p2]
                );
                if (dist[nextId] === 255) {
                    dist[nextId] = nextD;
                    queue[qTail++] = nextId;
                    if (nextD <= 8 && buckets[nextD].length < 2500) {
                        buckets[nextD].push(nextId);
                    }
                }
            }
        }
        return { dist, buckets };
    },

    // --- 2-Edge Encoding / Decoding / BFS ---
    encode2(p0, p1, o0, o1) {
        const r0 = p0;
        const r1 = p1 - (p1 > p0 ? 1 : 0);
        const posIdx = r0 * 11 + r1;
        const oriIdx = (o0 << 1) | o1;
        return (posIdx << 2) | oriIdx;
    },

    decode2Into(stateId, outP, outO) {
        const oriIdx = stateId & 3;
        outO[0] = (oriIdx >> 1) & 1;
        outO[1] = oriIdx & 1;

        const posIdx = stateId >> 2;
        const r1 = posIdx % 11;
        const r0 = (posIdx - r1) / 11;

        outP[0] = r0;
        outP[1] = r1 >= r0 ? r1 + 1 : r1;
    },

    applyMove2(stateId, mId) {
        const p = [0, 0];
        const o = [0, 0];
        this.decode2Into(stateId, p, o);
        const ms = this.edgeMoveSlot[mId];
        const mf = this.edgeMoveFlip[mId];
        return this.encode2(
            ms[p[0]], ms[p[1]],
            o[0] ^ mf[p[0]], o[1] ^ mf[p[1]]
        );
    },

    _runBFS2() {
        const dist = new Uint8Array(TOTAL_STATES_2);
        dist.fill(255);
        const queue = new Int32Array(TOTAL_STATES_2);
        let qHead = 0;
        let qTail = 0;

        const solved2 = this.encode2(0, 1, 0, 0);
        dist[solved2] = 0;
        queue[qTail++] = solved2;

        const buckets = Array.from({ length: 9 }, () => []);
        buckets[0].push(solved2);

        const tmpP = [0, 0];
        const tmpO = [0, 0];

        while (qHead < qTail) {
            const stateId = queue[qHead++];
            const nextD = dist[stateId] + 1;
            this.decode2Into(stateId, tmpP, tmpO);
            const p0 = tmpP[0], p1 = tmpP[1];
            const o0 = tmpO[0], o1 = tmpO[1];

            for (let mId = 0; mId < 18; mId++) {
                const ms = this.edgeMoveSlot[mId];
                const mf = this.edgeMoveFlip[mId];
                const nextId = this.encode2(
                    ms[p0], ms[p1],
                    o0 ^ mf[p0], o1 ^ mf[p1]
                );
                if (dist[nextId] === 255) {
                    dist[nextId] = nextD;
                    queue[qTail++] = nextId;
                    if (nextD <= 8) {
                        buckets[nextD].push(nextId);
                    }
                }
            }
        }
        return { dist, buckets };
    },

    // --- Unified API across 2 / 3 / 4 edges ---
    getSolvedState(edgeCount = 4) {
        if (edgeCount === 2) return this.encode2(0, 1, 0, 0);
        if (edgeCount === 3) return this.encode3(0, 1, 2, 0, 0, 0);
        return this.encode4(0, 1, 2, 3, 0, 0, 0, 0);
    },

    applyMove(stateId, mId, edgeCount = 4) {
        if (edgeCount === 2) return this.applyMove2(stateId, mId);
        if (edgeCount === 3) return this.applyMove3(stateId, mId);
        return this.applyMove4(stateId, mId);
    },

    applyMoves(stateId, moveIds, edgeCount = 4) {
        let s = stateId;
        for (let i = 0; i < moveIds.length; i++) {
            s = this.applyMove(s, moveIds[i], edgeCount);
        }
        return s;
    },

    getDistance(stateId, edgeCount = 4) {
        if (!this.ready) return 0;
        if (edgeCount === 2) return this.dist2[stateId];
        if (edgeCount === 3) return this.dist3[stateId];
        return this.dist4[stateId];
    },

    getRelativeDistance(stateId) {
        return this.relDist4 ? this.relDist4[stateId] : 0;
    },

    solve(stateId, edgeCount = 4) {
        const solution = [];
        let cur = stateId;
        let d = this.getDistance(cur, edgeCount);
        let guard = 0;
        while (d > 0 && guard < 12) {
            guard++;
            let foundMove = -1;
            for (let mId = 0; mId < 18; mId++) {
                const nxt = this.applyMove(cur, mId, edgeCount);
                if (this.getDistance(nxt, edgeCount) === d - 1) {
                    foundMove = mId;
                    cur = nxt;
                    d--;
                    break;
                }
            }
            if (foundMove === -1) break;
            solution.push(foundMove);
        }
        return solution;
    },

    solveRelative(stateId) {
        const solution = [];
        let cur = stateId;
        let d = this.relDist4[cur];
        let guard = 0;
        while (d > 0 && guard < 12) {
            guard++;
            let foundMove = -1;
            for (let mId = 0; mId < 18; mId++) {
                const nxt = this.applyMove4(cur, mId);
                if (this.relDist4[nxt] === d - 1) {
                    foundMove = mId;
                    cur = nxt;
                    d--;
                    break;
                }
            }
            if (foundMove === -1) break;
            solution.push(foundMove);
        }
        return solution;
    },

    // Returns null if already solved, D/D'/D2 moveId if relative-aligned, or -1 if not relative-aligned
    getAlignmentMove(stateId) {
        if (this.dist4[stateId] === 0) return null;
        if (this.relDist4[stateId] !== 0) return -1;
        const dMoves = [MOVE_NAME_TO_ID['D'], MOVE_NAME_TO_ID["D'"], MOVE_NAME_TO_ID['D2']];
        for (let i = 0; i < dMoves.length; i++) {
            if (this.dist4[this.applyMove4(stateId, dMoves[i])] === 0) {
                return dMoves[i];
            }
        }
        return -1;
    },

    isRelativeCrossAligned(stateId) {
        return this.dist4 && this.relDist4 && this.relDist4[stateId] === 0 && this.dist4[stateId] === 1;
    },

    // Generate a depth-exact scramble for 2, 3, or 4 edges (or relative 4-edge)
    generateScramble(targetDepth, rngFn, options = {}) {
        const rand = rngFn || Math.random;
        const edgeCount = options.edgeCount || 4;
        const relativeOnly = Boolean(options.relativeOnly && edgeCount === 4);

        const buckets = relativeOnly
            ? this.relDepthBuckets4
            : (edgeCount === 2 ? this.depthBuckets2 : (edgeCount === 3 ? this.depthBuckets3 : this.depthBuckets4));

        // Clamp targetDepth to available non-empty depth buckets
        let depth = Math.max(1, Math.min(8, targetDepth));
        while (depth > 1 && (!buckets[depth] || buckets[depth].length === 0)) {
            depth--;
        }
        const bucket = buckets[depth];
        const targetState = bucket[Math.floor(rand() * bucket.length)];
        const optForTarget = relativeOnly
            ? this.solveRelative(targetState)
            : this.solve(targetState, edgeCount);

        // If relativeOnly, prepend a random D rotation before inverting so final centers vary naturally
        const dRots = [null, MOVE_NAME_TO_ID['D'], MOVE_NAME_TO_ID["D'"], MOVE_NAME_TO_ID['D2']];
        const scrambleMoves = [];
        if (relativeOnly) {
            const randD = dRots[Math.floor(rand() * dRots.length)];
            if (randD !== null) scrambleMoves.push(randD);
        }
        for (let i = optForTarget.length - 1; i >= 0; i--) {
            scrambleMoves.push(MOVE_INVERSE[optForTarget[i]]);
        }

        // Prepend a harmless U turn so the U-layer looks varied without changing cross distance
        const uMoves = [MOVE_NAME_TO_ID['U'], MOVE_NAME_TO_ID["U'"], MOVE_NAME_TO_ID['U2']];
        const fullScramble = simplifyMoves([uMoves[Math.floor(rand() * 3)], ...scrambleMoves]);

        const initialCrossState = this.applyMoves(this.getSolvedState(edgeCount), fullScramble, edgeCount);
        const optimalPar = relativeOnly
            ? this.getRelativeDistance(initialCrossState)
            : this.getDistance(initialCrossState, edgeCount);
        const optimalSolution = relativeOnly
            ? this.solveRelative(initialCrossState)
            : this.solve(initialCrossState, edgeCount);

        return {
            scrambleMoves: fullScramble,
            initialCrossState,
            optimalPar,
            optimalSolution,
            edgeCount,
            relativeOnly
        };
    },

    // Generate a standard 20-move WCA-style random move scramble (non-redundant axes)
    generateFullCubeScramble(length = 20, rngFn) {
        const rand = rngFn || Math.random;
        const moves = [];
        const axisOf = (faceIdx) => Math.floor(faceIdx / 2); // 0=U/D, 1=R/L, 2=F/B
        let lastFace = -1;
        let prevAxis = -1;

        while (moves.length < length) {
            const faceIdx = Math.floor(rand() * 6);
            const axis = axisOf(faceIdx);
            if (faceIdx === lastFace) continue;
            if (moves.length >= 2 && axis === axisOf(lastFace) && axis === prevAxis) continue;
            const turnIdx = Math.floor(rand() * 3);
            moves.push(faceIdx * 3 + turnIdx);
            prevAxis = lastFace === -1 ? -1 : axisOf(lastFace);
            lastFace = faceIdx;
        }
        return moves;
    },

    // Evaluate exact optimal cross distance for ALL 6 colors on a full-cube scramble
    evaluateAllCrossColors(scrambleMoves) {
        const solved4 = this.getSolvedState(4);
        const results = {};

        ALL_CROSS_COLORS.forEach((color) => {
            const mappedScramble = scrambleMoves.map((mId) => remapMoveToCrossColor(mId, color));
            const stateId = this.applyMoves(solved4, mappedScramble, 4);
            const par = this.dist4[stateId];
            results[color] = {
                color,
                par,
                stateId,
                mappedScramble,
                optimalSolution: this.solve(stateId, 4)
            };
        });

        return results;
    },

    // Generate an engaging Best Cross Scout puzzle (Dual W/Y or Full CN 6 colors)
    generateScoutPuzzle(isDual, rngFn) {
        const rand = rngFn || Math.random;
        const candidateColors = isDual ? ['white', 'yellow'] : [...ALL_CROSS_COLORS];

        let fallback = null;
        for (let attempt = 0; attempt < 45; attempt++) {
            const scrambleMoves = this.generateFullCubeScramble(20, rand);
            const resultsByColor = this.evaluateAllCrossColors(scrambleMoves);

            let bestPar = 99;
            let worstPar = 0;
            candidateColors.forEach((c) => {
                const p = resultsByColor[c].par;
                if (p < bestPar) bestPar = p;
                if (p > worstPar) worstPar = p;
            });

            const bestColors = candidateColors.filter((c) => resultsByColor[c].par === bestPar);
            const puzzle = {
                scrambleMoves,
                candidateColors,
                resultsByColor,
                bestPar,
                bestColors,
                isDual
            };
            fallback = puzzle;

            // Prefer puzzles with a crisp unique winner and clear contrast
            const minSpread = isDual ? 1 : 2;
            if (bestColors.length === 1 && (worstPar - bestPar) >= minSpread && bestPar >= 2 && bestPar <= 6) {
                return puzzle;
            }
        }
        return fallback;
    },

    // Generate a Cross + 1 Tracker lookahead puzzle:
    // Picks a cross scramble + optimal cross solution + 1 glowing D-layer F2L corner that actually moves!
    generateCrossPlusOnePuzzle(targetDepth, rngFn) {
        const rand = rngFn || Math.random;
        const depth = Math.max(2, Math.min(6, targetDepth || 4));

        for (let attempt = 0; attempt < 25; attempt++) {
            const base = this.generateScramble(depth, rand, { edgeCount: 4 });
            // Track all 4 D-layer corners through scrambleMoves -> startPos, then optimalSolution -> endPos
            const candidates = F2L_CORNER_HOMES.map((homePos, idx) => {
                const startPos = trackPositionThroughMoves(homePos, base.scrambleMoves);
                const endPos = trackPositionThroughMoves(startPos, base.optimalSolution);
                const moved = (
                    startPos[0] !== endPos[0] ||
                    startPos[1] !== endPos[1] ||
                    startPos[2] !== endPos[2]
                );
                return { idx, homePos, startPos, endPos, moved };
            });

            const moving = candidates.filter((c) => c.moved);
            if (moving.length > 0) {
                const picked = moving[Math.floor(rand() * moving.length)];
                return {
                    ...base,
                    targetCornerHomePos: picked.homePos,
                    startPos: picked.startPos,
                    endPos: picked.endPos
                };
            }
        }

        // Guaranteed fallback
        const base = this.generateScramble(depth, rand, { edgeCount: 4 });
        const homePos = F2L_CORNER_HOMES[0];
        const startPos = trackPositionThroughMoves(homePos, base.scrambleMoves);
        const endPos = trackPositionThroughMoves(startPos, base.optimalSolution);
        return {
            ...base,
            targetCornerHomePos: homePos,
            startPos,
            endPos
        };
    }
};
