// =========================================================================
// CONSTANTS, WCA COLOR SCHEMES, 18 HTM MOVES & 3D ROTATION MATH
// =========================================================================

export const COLOR_HEX = {
    white:   0xf8fafc,
    yellow:  0xfacc15,
    green:   0x16a34a,
    blue:    0x2563eb,
    red:     0xdc2626,
    orange:  0xf97316,
    dark:    0x1e293b,
    hidden:  0x334155,
    blind:   0x172033,
    plastic: 0x090d16
};

export const COLOR_CSS = {
    white:  '#f8fafc',
    yellow: '#facc15',
    green:  '#16a34a',
    blue:   '#2563eb',
    red:    '#dc2626',
    orange: '#f97316'
};

export const COLOR_DISPLAY_NAME = {
    white:  'White',
    yellow: 'Yellow',
    green:  'Green',
    blue:   'Blue',
    red:    'Red',
    orange: 'Orange'
};

export const COLOR_KEY_THEME = {
    white:  { text: '#f8fafc', border: 'rgba(248, 250, 252, 0.36)' },
    yellow: { text: '#fde047', border: 'rgba(250, 204, 21, 0.45)' },
    green:  { text: '#4ade80', border: 'rgba(34, 197, 94, 0.45)' },
    blue:   { text: '#60a5fa', border: 'rgba(59, 130, 246, 0.48)' },
    red:    { text: '#f87171', border: 'rgba(239, 68, 68, 0.48)' },
    orange: { text: '#fb923c', border: 'rgba(249, 115, 22, 0.48)' }
};

// Standard WCA Western (BOY) cube orientations with the chosen cross color on Bottom (D)
export const CROSS_SCHEMES = {
    white:  { U: 'yellow', D: 'white',  F: 'green',  B: 'blue',   R: 'orange', L: 'red'    },
    yellow: { U: 'white',  D: 'yellow', F: 'green',  B: 'blue',   R: 'red',    L: 'orange' },
    green:  { U: 'blue',   D: 'green',  F: 'white',  B: 'yellow', R: 'red',    L: 'orange' },
    blue:   { U: 'green',  D: 'blue',   F: 'yellow', B: 'white',  R: 'red',    L: 'orange' },
    red:    { U: 'orange', D: 'red',    F: 'green',  B: 'blue',   R: 'white',  L: 'yellow' },
    orange: { U: 'red',    D: 'orange', F: 'green',  B: 'blue',   R: 'yellow', L: 'white'  }
};

export const ALL_CROSS_COLORS = ['white', 'yellow', 'green', 'blue', 'red', 'orange'];

export const FACES = ['U', 'D', 'R', 'L', 'F', 'B'];
export const FACE_LABELS = {
    U: 'Top',
    D: 'Bottom',
    R: 'Right',
    L: 'Left',
    F: 'Front',
    B: 'Back'
};

// Side-face cycle around Y-axis for player Front-Color orientation (yRot: 0=F, 1=R, 2=B, 3=L)
export const SIDE_CYCLE = ['F', 'R', 'B', 'L'];

// Outward face normals & right-handed CW rotation parameters (looking at face from outside)
export const FACE_DEF = {
    U: { axis: 'y', layer:  1, cwSign: -1, normal: [ 0,  1,  0] },
    D: { axis: 'y', layer: -1, cwSign:  1, normal: [ 0, -1,  0] },
    R: { axis: 'x', layer:  1, cwSign: -1, normal: [ 1,  0,  0] },
    L: { axis: 'x', layer: -1, cwSign:  1, normal: [-1,  0,  0] },
    F: { axis: 'z', layer:  1, cwSign: -1, normal: [ 0,  0,  1] },
    B: { axis: 'z', layer: -1, cwSign:  1, normal: [ 0,  0, -1] }
};

export const NORMAL_TO_FACE = {
    '0,1,0':  'U',
    '0,-1,0': 'D',
    '1,0,0':  'R',
    '-1,0,0': 'L',
    '0,0,1':  'F',
    '0,0,-1': 'B'
};

// 18 HTM moves: 0..17 (faceIdx * 3 + turnIdx where turnIdx 0=CW, 1=CCW, 2=180)
export const MOVES = [];
export const MOVE_NAME_TO_ID = {};
export const MOVE_INVERSE = [];

FACES.forEach((face, fIdx) => {
    const suffixes = ['', "'", '2'];
    const quarters = [1, -1, 2]; // +1 = CW, -1 = CCW, 2 = 180
    suffixes.forEach((suf, tIdx) => {
        const id = fIdx * 3 + tIdx;
        const name = face + suf;
        MOVES.push({
            id,
            name,
            face,
            faceIdx: fIdx,
            turnIdx: tIdx,
            quarters: quarters[tIdx],
            axis: FACE_DEF[face].axis,
            layer: FACE_DEF[face].layer,
            axisSteps: FACE_DEF[face].cwSign * quarters[tIdx]
        });
        MOVE_NAME_TO_ID[name] = id;
    });
    MOVE_INVERSE[fIdx * 3 + 0] = fIdx * 3 + 1;
    MOVE_INVERSE[fIdx * 3 + 1] = fIdx * 3 + 0;
    MOVE_INVERSE[fIdx * 3 + 2] = fIdx * 3 + 2;
});

// Rotate an integer 3D vector by `steps` * 90 deg around positive X, Y, or Z axis
export function rotateIntVec(vec, axis, steps) {
    let [x, y, z] = vec;
    const n = ((steps % 4) + 4) % 4;
    for (let i = 0; i < n; i++) {
        if (axis === 'x') {
            const ny = -z, nz = y;
            y = ny; z = nz;
        } else if (axis === 'y') {
            const nx = z, nz = -x;
            x = nx; z = nz;
        } else {
            const nx = -y, ny = x;
            x = nx; y = ny;
        }
    }
    return [x, y, z];
}

export function viewFaceToCanonical(viewFace, yRot) {
    const idx = SIDE_CYCLE.indexOf(viewFace);
    if (idx === -1) return viewFace;
    return SIDE_CYCLE[(idx + yRot) % 4];
}

export function canonicalFaceToView(canonFace, yRot) {
    const idx = SIDE_CYCLE.indexOf(canonFace);
    if (idx === -1) return canonFace;
    return SIDE_CYCLE[(idx - yRot + 4) % 4];
}

export function viewMoveToCanonical(viewMoveId, yRot) {
    const m = MOVES[viewMoveId];
    const canonFace = viewFaceToCanonical(m.face, yRot);
    return FACES.indexOf(canonFace) * 3 + m.turnIdx;
}

export function canonicalMoveToView(canonMoveId, yRot) {
    const m = MOVES[canonMoveId];
    const viewFace = canonicalFaceToView(m.face, yRot);
    return FACES.indexOf(viewFace) * 3 + m.turnIdx;
}

// Simplify a move sequence in Half-Turn Metric (e.g. R + R -> R2, R + R' -> empty)
export function simplifyMoves(moveIds) {
    const out = [];
    for (let i = 0; i < moveIds.length; i++) {
        const m = MOVES[moveIds[i]];
        if (out.length > 0) {
            const prev = MOVES[out[out.length - 1]];
            if (prev.faceIdx === m.faceIdx) {
                const prevQ = prev.quarters === -1 ? 3 : prev.quarters;
                const curQ = m.quarters === -1 ? 3 : m.quarters;
                const sum = (prevQ + curQ) % 4;
                out.pop();
                if (sum === 1) out.push(m.faceIdx * 3 + 0);
                else if (sum === 3) out.push(m.faceIdx * 3 + 1);
                else if (sum === 2) out.push(m.faceIdx * 3 + 2);
                continue;
            }
        }
        out.push(moveIds[i]);
    }
    return out;
}

// Deterministic PRNG (Mulberry32) for Daily Ranked consistency
export function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
        a |= 0;
        a = (a + 0x6D2B79F5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

export function getTodayDateKey() {
    const d = new Date();
    const yyyy = d.getUTCFullYear();
    const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(d.getUTCDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
}

export function getTodaySeed() {
    const d = new Date();
    return d.getUTCFullYear() * 10000 + (d.getUTCMonth() + 1) * 100 + d.getUTCDate();
}

// =========================================================================
// RIGID 3D CUBE ORIENTATION GROUP (24 PROPER ROTATIONS)
// Maps a white-bottom cube scramble into any targetColor-bottom frame!
// =========================================================================

function applyMat3(mat, vec) {
    return [
        mat[0][0] * vec[0] + mat[0][1] * vec[1] + mat[0][2] * vec[2],
        mat[1][0] * vec[0] + mat[1][1] * vec[1] + mat[1][2] * vec[2],
        mat[2][0] * vec[0] + mat[2][1] * vec[1] + mat[2][2] * vec[2]
    ];
}

function generateAll24Rotations() {
    const identity = [
        [1, 0, 0],
        [0, 1, 0],
        [0, 0, 1]
    ];
    const keyOf = (m) => m.flat().join(',');
    const seen = new Map();
    seen.set(keyOf(identity), identity);
    const queue = [identity];
    const axes = ['x', 'y', 'z'];

    while (queue.length > 0) {
        const cur = queue.shift();
        for (const axis of axes) {
            // Rotate columns of cur by +90 deg around axis
            const c0 = rotateIntVec([cur[0][0], cur[1][0], cur[2][0]], axis, 1);
            const c1 = rotateIntVec([cur[0][1], cur[1][1], cur[2][1]], axis, 1);
            const c2 = rotateIntVec([cur[0][2], cur[1][2], cur[2][2]], axis, 1);
            const next = [
                [c0[0], c1[0], c2[0]],
                [c0[1], c1[1], c2[1]],
                [c0[2], c1[2], c2[2]]
            ];
            const k = keyOf(next);
            if (!seen.has(k)) {
                seen.set(k, next);
                queue.push(next);
            }
        }
    }
    return Array.from(seen.values());
}

const ALL_24_ROTATIONS = generateAll24Rotations();

// SCHEME_FACE_MAP[targetColor][whiteFrameFace] = targetFrameFace
// Because every rotation in ALL_24_ROTATIONS has det = +1, face turns preserve CW/CCW direction!
export const SCHEME_FACE_MAP = {};

ALL_CROSS_COLORS.forEach((targetColor) => {
    const whiteScheme = CROSS_SCHEMES.white;
    const targetScheme = CROSS_SCHEMES[targetColor];
    let foundMap = null;

    for (const mat of ALL_24_ROTATIONS) {
        let matches = true;
        const faceMap = {};
        for (const f of FACES) {
            const rotNorm = applyMat3(mat, FACE_DEF[f].normal);
            const mappedFace = NORMAL_TO_FACE[rotNorm.join(',')];
            if (targetScheme[mappedFace] !== whiteScheme[f]) {
                matches = false;
                break;
            }
            faceMap[f] = mappedFace;
        }
        if (matches) {
            foundMap = faceMap;
            break;
        }
    }

    if (!foundMap) {
        throw new Error(`No rigid 3D rotation found for cross scheme: ${targetColor}`);
    }
    SCHEME_FACE_MAP[targetColor] = foundMap;
});

// Map a move ID from white-bottom frame to targetColor-bottom frame
export function remapMoveToCrossColor(moveId, targetColor) {
    const m = MOVES[moveId];
    const mappedFace = SCHEME_FACE_MAP[targetColor][m.face];
    return FACES.indexOf(mappedFace) * 3 + m.turnIdx;
}

// =========================================================================
// CORNER SLOTS (VIEW-RELATIVE <-> CANONICAL 3D COORDINATES)
// =========================================================================

// 8 view-relative corner slots (when yRot === 0: +X=R, +Y=U, +Z=F)
export const CORNER_SLOT_NAMES = ['UBL', 'UBR', 'UFL', 'UFR', 'DBL', 'DBR', 'DFL', 'DFR'];

export const VIEW_CORNER_COORDS = {
    UBL: [-1,  1, -1],
    UBR: [ 1,  1, -1],
    UFL: [-1,  1,  1],
    UFR: [ 1,  1,  1],
    DBL: [-1, -1, -1],
    DBR: [ 1, -1, -1],
    DFL: [-1, -1,  1],
    DFR: [ 1, -1,  1]
};

// Convert a canonical [x, y, z] corner position into view-relative slot name (respecting yRot)
// Note: yRot = 1 means view Front is canonical R (+X), view Right is canonical B (-Z), etc.
// That corresponds to rotating canonical coords by +yRot * 90 deg around +Y? Let's verify:
// For yRot=1: canonical R (+1, 0, 0) should become view F (0, 0, +1).
// rotateIntVec([1, 0, 0], 'y', -1): n=3 -> (1,0,0) -> (0,0,-1) -> (-1,0,0) -> (0,0,1)!
// Let's verify with yRot=1, view R (1,0,0) -> canonical B (0,0,-1):
// rotateIntVec([0,0,-1], 'y', -1) -> (1,0,0) (Wait: step1: nx=z=-1,nz=-x=0 -> (-1,0,0); step2: (0,0,1); step3: (1,0,0))!
// YES! Canonical -> View is rotateIntVec(pos, 'y', -yRot); View -> Canonical is rotateIntVec(pos, 'y', +yRot).
export function canonicalCornerToViewSlot(canonPos, yRot) {
    const [vx, vy, vz] = rotateIntVec(canonPos, 'y', -yRot);
    const yStr = vy > 0 ? 'U' : 'D';
    const zStr = vz > 0 ? 'F' : 'B';
    const xStr = vx > 0 ? 'R' : 'L';
    return `${yStr}${zStr}${xStr}`;
}

export function viewSlotToCanonicalCorner(slotName, yRot) {
    const viewPos = VIEW_CORNER_COORDS[slotName];
    if (!viewPos) return null;
    return rotateIntVec(viewPos, 'y', yRot);
}

// Given bottom cross color and front color (must be adjacent, not same/opposite),
// return { U, D, F, B, R, L } physical colors for Color Reflex questions.
export function getOrientationColors(bottomColor, frontColor) {
    const base = CROSS_SCHEMES[bottomColor];
    if (!base) return null;
    const sideColors = SIDE_CYCLE.map((f) => base[f]);
    const frontIdx = sideColors.indexOf(frontColor);
    if (frontIdx === -1) return null;
    return {
        U: base.U,
        D: base.D,
        F: sideColors[frontIdx],
        R: sideColors[(frontIdx + 1) % 4],
        B: sideColors[(frontIdx + 2) % 4],
        L: sideColors[(frontIdx + 3) % 4]
    };
}
