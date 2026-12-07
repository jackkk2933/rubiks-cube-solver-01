// Rubik's Cube solver for make.fun's rubiks-cube-solver-01-run-20261206.
//
// A from-scratch implementation of Kociemba's two-phase algorithm, written
// for this competition. No code is taken from any existing solver: the cube
// model, the coordinate tables, the pruning tables and both searches below
// were written here, from the published description of the algorithm and
// from the competition kit's definition of the 18 face turns.
//
// How it works
// ------------
// Phase 1 drives the cube into the subgroup G1 (all corners and edges
// correctly oriented, the four middle-slice edges inside the middle slice)
// using any of the 18 face turns. Phase 2 finishes the cube from G1 using
// only the 10 turns that stay inside G1 (quarter turns of U and D, half
// turns of R, L, F and B). Both phases are searched with iterative
// deepening A* (IDA*) over small integer coordinates, guided by pruning
// tables built at run time by breadth-first search:
//
//   phase 1 coordinates: corner twist (3^7), edge flip (2^11),
//                        middle-slice edge choice (C(12,4))
//   phase 1 pruning:    twist depth, and the combined flip+slice depth
//   phase 2 coordinates: corner permutation (8!), U/D edge permutation
//                        (8!), middle-slice permutation (4!)
//   phase 2 pruning:    the combined corner+slice and edge+slice depths
//
// The search is budgeted by a fixed number of nodes, never by the wall
// clock, so two runs on the same set write byte-identical answers.
//
// Usage: node main.ts reads /input/<id>/cube.txt (or $MAKEFUN_INPUT_DIR)
// and writes /output/<id>/solution.txt (or $MAKEFUN_OUTPUT_DIR).
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// ---------------------------------------------------------------------------
// Cube model: cubie form (corner/edge permutation + orientation).
// ---------------------------------------------------------------------------

const FACES = 'URFDLB';
// Corners URF, UFL, ULB, UBR, DFR, DLF, DBL, DRB and edges UR, UF, UL, UB,
// DR, DF, DL, DB, FR, FL, BL, BR, numbered so.
const [URF, UFL, ULB, UBR, DFR, DLF, DBL, DRB] = [0, 1, 2, 3, 4, 5, 6, 7];
const [UR, UF, UL, UB, DR, DF, DL, DB, FR, FL, BL, BR] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];

// The six quarter-turn face moves, as cubie permutations and orientation
// changes. These are the competition's own move definitions: turning face
// F clockwise as seen from outside moves the corner now at URF to UFL and
// so on; the tables below state, for each face, where each cubie goes and
// how its orientation changes.
const BASIC = [
  { cp: [UBR, URF, UFL, ULB, DFR, DLF, DBL, DRB], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [UB, UR, UF, UL, DR, DF, DL, DB, FR, FL, BL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [DFR, UFL, ULB, URF, DRB, DLF, DBL, UBR], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [FR, UF, UL, UB, BR, DF, DL, DB, DR, FL, BL, UR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [UFL, DLF, ULB, UBR, URF, DFR, DBL, DRB], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [UR, FL, UL, UB, DR, FR, DL, DB, UF, DF, BL, BR], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [URF, UFL, ULB, UBR, DLF, DBL, DRB, DFR], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [UR, UF, UL, UB, DF, DL, DB, DR, FR, FL, BL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [URF, ULB, DBL, UBR, DFR, UFL, DLF, DRB], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [UR, UF, BL, UB, DR, DF, FL, DB, FR, UL, DL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [URF, UFL, UBR, DRB, DFR, DLF, ULB, DBL], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [UR, UF, UL, BR, DR, DF, DL, BL, FR, FL, UB, DB], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

// Facelet indices (Kociemba's order: faces U, R, F, D, L, B, nine facelets
// each, row by row as the face is seen from outside). f(face, n) is the
// index of the n'th facelet of that face.
const fi = (face, n) => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [fi('U', 9), fi('R', 1), fi('F', 3)], [fi('U', 7), fi('F', 1), fi('L', 3)],
  [fi('U', 1), fi('L', 1), fi('B', 3)], [fi('U', 3), fi('B', 1), fi('R', 3)],
  [fi('D', 3), fi('F', 9), fi('R', 7)], [fi('D', 1), fi('L', 9), fi('F', 7)],
  [fi('D', 7), fi('B', 9), fi('L', 7)], [fi('D', 9), fi('R', 9), fi('B', 7)],
];
const EDGE_FACELET = [
  [fi('U', 6), fi('R', 2)], [fi('U', 8), fi('F', 2)], [fi('U', 4), fi('L', 2)], [fi('U', 2), fi('B', 2)],
  [fi('D', 6), fi('R', 8)], [fi('D', 2), fi('F', 8)], [fi('D', 4), fi('L', 8)], [fi('D', 8), fi('B', 8)],
  [fi('F', 6), fi('R', 4)], [fi('F', 4), fi('L', 6)], [fi('B', 6), fi('L', 4)], [fi('B', 4), fi('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

/** The 18 moves: move m is face (m / 3) turned (m % 3) + 1 quarter turns. */
const MOVE_FACE = new Int8Array(18);
const MOVE_NAME = new Array(18);
for (let m = 0; m < 18; m++) {
  MOVE_FACE[m] = (m / 3) | 0;
  MOVE_NAME[m] = FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];
}

// Composed cubie transform of each of the 18 moves: applying move m to a
// cube sends the cubie at position `to` from position moveCp[m][to], with
// the orientation change moveCo[m][to] (corners, mod 3) / moveEo[m][to]
// (edges, mod 2). Built by composing the quarter-turn table above.
const moveCp = new Array(18);
const moveCo = new Array(18);
const moveEp = new Array(18);
const moveEo = new Array(18);
{
  const ident = { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
  // compose(a, b): the transform of doing a, then b.
  const compose = (a, b) => {
    const cp = new Array(8);
    const co = new Array(8);
    const ep = new Array(12);
    const eo = new Array(12);
    for (let to = 0; to < 8; to++) { cp[to] = a.cp[b.cp[to]]; co[to] = (a.co[b.cp[to]] + b.co[to]) % 3; }
    for (let to = 0; to < 12; to++) { ep[to] = a.ep[b.ep[to]]; eo[to] = (a.eo[b.ep[to]] + b.eo[to]) % 2; }
    return { cp, co, ep, eo };
  };
  for (let m = 0; m < 18; m++) {
    let t = ident;
    for (let k = 0; k <= m % 3; k++) t = compose(t, BASIC[(m / 3) | 0]);
    moveCp[m] = t.cp;
    moveCo[m] = t.co;
    moveEp[m] = t.ep;
    moveEo[m] = t.eo;
  }
}

/** A cube in cubie form. */
function makeCube(cp, co, ep, eo) {
  return { cp, co, ep, eo };
}
function solvedCube() {
  return makeCube([0, 1, 2, 3, 4, 5, 6, 7], [0, 0, 0, 0, 0, 0, 0, 0],
    [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
}
function isSolvedCube(c) {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}
/** The cube after applying the given move numbers, in order. */
function applyMoves(c, moves, len) {
  const cp = c.cp.slice();
  const co = c.co.slice();
  const ep = c.ep.slice();
  const eo = c.eo.slice();
  for (let k = 0; k < len; k++) {
    const m = moves[k];
    const mc = moveCp[m];
    const mo = moveCo[m];
    const me = moveEp[m];
    const mz = moveEo[m];
    const cp2 = new Array(8);
    const co2 = new Array(8);
    const ep2 = new Array(12);
    const eo2 = new Array(12);
    for (let to = 0; to < 8; to++) { cp2[to] = cp[mc[to]]; co2[to] = (co[mc[to]] + mo[to]) % 3; }
    for (let to = 0; to < 12; to++) { ep2[to] = ep[me[to]]; eo2[to] = (eo[me[to]] + mz[to]) % 2; }
    for (let to = 0; to < 8; to++) { cp[to] = cp2[to]; co[to] = co2[to]; }
    for (let to = 0; to < 12; to++) { ep[to] = ep2[to]; eo[to] = eo2[to]; }
  }
  return makeCube(cp, co, ep, eo);
}

/** The inverse cube: the state that undoes this one. */
function inverseCube(c) {
  const cp = new Array(8);
  const co = new Array(8);
  const ep = new Array(12);
  const eo = new Array(12);
  for (let i = 0; i < 8; i++) { cp[c.cp[i]] = i; co[c.cp[i]] = (3 - c.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { ep[c.ep[i]] = i; eo[c.ep[i]] = c.eo[i]; }
  return makeCube(cp, co, ep, eo);
}
/** The inverse of a move list: reversed, each move inverted. A sequence
 * that solves the inverse cube, inverted, solves the original cube. */
function invertMoves(moves) {
  const out = new Array(moves.length);
  for (let i = 0; i < moves.length; i++) {
    const m = moves[moves.length - 1 - i];
    out[i] = ((m / 3) | 0) * 3 + (2 - (m % 3));
  }
  return out;
}

/** The cube a 54-letter facelet string names, or null when it names none. */
function fromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = solvedCube();
  const seenC = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    c.cp[i] = j;
    c.co[i] = ori;
  }
  const seenE = new Set();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) {
      j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
      o = 1;
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    c.ep[i] = j;
    c.eo[i] = o;
  }
  return c;
}

/** The 54-letter facelet string of a cube. */
function toFacelets(c) {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + c.co[i]) % 3]] = CORNER_COLOR[c.cp[i]][n];
  for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + c.eo[i]) % 2]] = EDGE_COLOR[c.ep[i]][n];
  return out.join('');
}

// ---------------------------------------------------------------------------
// Whole-cube rotations, for solving the same cube on a different axis.
// ---------------------------------------------------------------------------
//
// A rotation relabels the faces by a permutation sigma and moves every
// facelet to a new position. The two-phase search treats U/D as its
// vertical axis, so solving the rotated cube searches a genuinely different
// decomposition; a solution for the rotated cube maps back by relabelling
// each move letter by sigma^-1 (a rotation is orientation-preserving, so
// clockwise stays clockwise). Rotations about the same axis give the same
// optimum, so the three axes below are all there are: the identity, the
// F/B axis, and the R/L axis.
//
// A facelet's 3D position, with +X = R, +Y = U, +Z = F: face f, row r,
// column c (0..2 each) sits at the coordinates below. A facelet is a
// (cubie position, face normal) pair: the three facelets of one corner
// share a position but have different normals, so both must be rotated.
function faceletPos(f, r, c) {
  switch (f) {
    case 0: return [c - 1, 1, r - 1]; // U
    case 1: return [1, 1 - r, 1 - c]; // R
    case 2: return [c - 1, 1 - r, 1]; // F
    case 3: return [c - 1, -1, 1 - r]; // D
    case 4: return [-1, 1 - r, c - 1]; // L (L1 is the ULB corner, z = -1)
    default: return [1 - c, 1 - r, -1]; // B
  }
}
const FACE_NORMAL = [[0, 1, 0], [1, 0, 0], [0, 0, 1], [0, -1, 0], [-1, 0, 0], [0, 0, -1]];
function normalToFace(x, y, z) {
  if (y === 1) return 0;
  if (x === 1) return 1;
  if (z === 1) return 2;
  if (y === -1) return 3;
  if (x === -1) return 4;
  return 5;
}
// Row/column of a cubie position within a face (the inverse of faceletPos).
function gridFromPos(f, x, y, z) {
  switch (f) {
    case 0: return [z + 1, x + 1]; // U
    case 1: return [1 - y, 1 - z]; // R
    case 2: return [1 - y, x + 1]; // F
    case 3: return [1 - z, x + 1]; // D
    case 4: return [1 - y, z + 1]; // L
    default: return [1 - y, 1 - x]; // B
  }
}
// Each axis: the rotation (as a coordinate map) and the face permutation it
// induces (sigma[old face] = new face).
const AXES = [
  { rot: (x, y, z) => [x, y, z], sigma: [0, 1, 2, 3, 4, 5] }, // U/D axis
  { rot: (x, y, z) => [x, -z, y], sigma: [2, 1, 3, 5, 4, 0] }, // F/B axis
  { rot: (x, y, z) => [-y, x, z], sigma: [4, 0, 2, 1, 3, 5] }, // R/L axis
];
function invertSigma(sigma) {
  const inv = new Array(6);
  for (let i = 0; i < 6; i++) inv[sigma[i]] = i;
  return inv;
}
// The facelet string of the cube rotated by the given axis (0, 1 or 2).
function rotateFacelets(s, axis) {
  if (axis === 0) return s;
  const { rot, sigma } = AXES[axis];
  const out = new Array(54);
  for (let i = 0; i < 54; i++) {
    const f = (i / 9) | 0;
    const r = ((i % 9) / 3) | 0;
    const c = i % 3;
    const [x, y, z] = faceletPos(f, r, c);
    const [nx, ny, nz] = FACE_NORMAL[f];
    const [x2, y2, z2] = rot(x, y, z);
    const [ax, ay, az] = rot(nx, ny, nz);
    const f2 = normalToFace(ax, ay, az);
    const [r2, c2] = gridFromPos(f2, x2, y2, z2);
    out[9 * f2 + 3 * r2 + c2] = FACES[sigma[FACES.indexOf(s[i])]];
  }
  return out.join('');
}
// A move list relabelled by a face permutation (turn direction preserved).
function relabelMoves(moves, sigma) {
  return moves.map((m) => sigma[(m / 3) | 0] * 3 + (m % 3));
}

// ---------------------------------------------------------------------------
// Coordinates: small integer encodings of a cube's state.
// ---------------------------------------------------------------------------

// Binomial coefficients C(n, k), n <= 12, k <= 4.
const BINOM = [];
for (let n = 0; n <= 12; n++) {
  BINOM[n] = [];
  for (let k = 0; k <= 4; k++) {
    if (k === 0 || k === n) BINOM[n][k] = 1;
    else if (k > n) BINOM[n][k] = 0;
    else BINOM[n][k] = BINOM[n - 1][k - 1] + BINOM[n - 1][k];
  }
}

// Corner twist: base-3 number over the first seven corners (the eighth
// follows from the orientation sum being 0 mod 3).
const POW3 = [1, 3, 9, 27, 81, 243, 729];
function twistOf(co) {
  let t = 0;
  for (let i = 0; i < 7; i++) t += co[i] * POW3[6 - i];
  return t;
}
function twistDecode(t, co) {
  let sum = 0;
  for (let i = 0; i < 7; i++) { co[i] = (t / POW3[6 - i]) | 0; t -= co[i] * POW3[6 - i]; sum += co[i]; }
  co[7] = (3 - (sum % 3)) % 3;
}
// Edge flip: bits of the first eleven edges (the twelfth follows from the
// orientation sum being 0 mod 2).
function flipOf(eo) {
  let f = 0;
  for (let i = 0; i < 11; i++) f = (f << 1) | eo[i];
  return f;
}
function flipDecode(f, eo) {
  let sum = 0;
  for (let i = 10; i >= 0; i--) { eo[i] = f & 1; f >>= 1; sum += eo[i]; }
  eo[11] = sum % 2;
}
// Middle-slice choice: which four of the twelve edge positions hold a
// middle-slice edge (FR, FL, BL, BR), ranked in colex order.
function sliceOf(ep) {
  const pos = [];
  for (let p = 0; p < 12; p++) if (ep[p] >= 8) pos.push(p);
  return BINOM[pos[0]][1] + BINOM[pos[1]][2] + BINOM[pos[2]][3] + BINOM[pos[3]][4];
}
function sliceDecode(s, occ) {
  for (let i = 0; i < 12; i++) occ[i] = 0;
  let k = 4;
  let rest = s;
  // Largest position c with C(c, k) <= rest, descending.
  for (let c = 11; c >= 0 && k > 0; c--) {
    const b = BINOM[c][k];
    if (rest >= b) { occ[c] = 1; rest -= b; k--; }
  }
}
// The slice coordinate of the solved cube: the four middle-slice edges sit
// at positions 8..11, which colex-ranks to 494, not 0. Phase 1 is done
// only when the slice coordinate equals this.
const SLICE_SOLVED = sliceOf([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
function permIndex(p, n) {
  let idx = 0;
  for (let i = 0; i < n - 1; i++) {
    let smaller = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) smaller++;
    idx = idx * (n - i) + smaller;
  }
  return idx;
}
function permDecode(idx, n, p) {
  const pool = [];
  for (let i = 0; i < n; i++) pool.push(i);
  for (let i = 0; i < n; i++) {
    const f = fact(n - 1 - i);
    const q = (idx / f) | 0;
    idx -= q * f;
    p[i] = pool.splice(q, 1)[0];
  }
}
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
function fact(n) { return FACT[n]; }

// ---------------------------------------------------------------------------
// Move tables for the coordinates.
// ---------------------------------------------------------------------------

const N_TWIST = 2187;
const N_FLIP = 2048;
const N_SLICE = 495;
const N_CP = 40320;
const N_EP = 40320;
const N_SP = 24;

// The ten phase-2 moves (quarter turns of U and D, half turns of R, L, F, B).
const P2_MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];
const P2_FACE = P2_MOVES.map((m) => MOVE_FACE[m]);

const twistMove = new Uint16Array(N_TWIST * 18);
const flipMove = new Uint16Array(N_FLIP * 18);
const sliceMove = new Uint16Array(N_SLICE * 18);
const cpMove = new Uint16Array(N_CP * 10);
const epMove = new Uint16Array(N_EP * 10);
const spMove = new Uint8Array(N_SP * 10);

function buildMoveTables() {
  const co = new Array(8);
  const co2 = new Array(8);
  for (let t = 0; t < N_TWIST; t++) {
    twistDecode(t, co);
    for (let m = 0; m < 18; m++) {
      const mc = moveCp[m];
      const mz = moveCo[m];
      for (let to = 0; to < 8; to++) co2[to] = (co[mc[to]] + mz[to]) % 3;
      twistMove[t * 18 + m] = twistOf(co2);
    }
  }
  const eo = new Array(12);
  const eo2 = new Array(12);
  for (let f = 0; f < N_FLIP; f++) {
    flipDecode(f, eo);
    for (let m = 0; m < 18; m++) {
      const me = moveEp[m];
      const mz = moveEo[m];
      for (let to = 0; to < 12; to++) eo2[to] = eo[me[to]] ^ mz[to];
      flipMove[f * 18 + m] = flipOf(eo2);
    }
  }
  const occ = new Array(12);
  const occ2 = new Array(12);
  for (let s = 0; s < N_SLICE; s++) {
    sliceDecode(s, occ);
    for (let m = 0; m < 18; m++) {
      const me = moveEp[m];
      for (let to = 0; to < 12; to++) occ2[to] = occ[me[to]];
      sliceMove[s * 18 + m] = sliceOfFromOcc(occ2);
    }
  }
  // Phase-2 tables: corner permutation, U/D edge permutation, slice perm.
  const p = new Array(8);
  const p2 = new Array(8);
  for (let c = 0; c < N_CP; c++) {
    permDecode(c, 8, p);
    for (let j = 0; j < 10; j++) {
      const mc = moveCp[P2_MOVES[j]];
      for (let to = 0; to < 8; to++) p2[to] = p[mc[to]];
      cpMove[c * 10 + j] = permIndex(p2, 8);
    }
  }
  // The eight U/D edge positions, in order UR UF UL UB DR DF DL DB.
  const UD_POS = [0, 1, 2, 3, 4, 5, 6, 7];
  const udIndexOfPos = new Int8Array(12).fill(-1);
  UD_POS.forEach((pos, i) => { udIndexOfPos[pos] = i; });
  const q = new Array(8);
  const q2 = new Array(8);
  for (let e = 0; e < N_EP; e++) {
    permDecode(e, 8, q);
    for (let j = 0; j < 10; j++) {
      const me = moveEp[P2_MOVES[j]];
      for (let a = 0; a < 8; a++) q2[a] = q[udIndexOfPos[me[UD_POS[a]]]];
      epMove[e * 10 + j] = permIndex(q2, 8);
    }
  }
  // The four middle-slice edge positions, in order FR FL BL BR.
  const SL_POS = [8, 9, 10, 11];
  const slIndexOfPos = new Int8Array(12).fill(-1);
  SL_POS.forEach((pos, i) => { slIndexOfPos[pos] = i; });
  const r = new Array(4);
  const r2 = new Array(4);
  for (let s = 0; s < N_SP; s++) {
    permDecode(s, 4, r);
    for (let j = 0; j < 10; j++) {
      const me = moveEp[P2_MOVES[j]];
      for (let a = 0; a < 4; a++) r2[a] = r[slIndexOfPos[me[SL_POS[a]]]];
      spMove[s * 10 + j] = permIndex(r2, 4);
    }
  }
}
// sliceOf from an occupancy array (positions holding a slice edge).
function sliceOfFromOcc(occ) {
  let rank = 0;
  let k = 1;
  for (let p = 0; p < 12; p++) {
    if (occ[p]) { rank += BINOM[p][k]; k++; }
  }
  return rank;
}

// ---------------------------------------------------------------------------
// Pruning tables: exact depths by breadth-first search.
// ---------------------------------------------------------------------------

const twistDepth = new Int8Array(N_TWIST).fill(-1);
const flipDepth = new Int8Array(N_FLIP).fill(-1);
const sliceDepth = new Int8Array(N_SLICE).fill(-1);
const flipSliceDepth = new Int8Array(N_FLIP * N_SLICE).fill(-1);
const cpDepth = new Int8Array(N_CP).fill(-1);
const epDepth = new Int8Array(N_EP).fill(-1);
const spDepth = new Int8Array(N_SP).fill(-1);
const cpSliceDepth = new Int8Array(N_CP * N_SP).fill(-1);
const epSliceDepth = new Int8Array(N_EP * N_SP).fill(-1);
const flipBase = new Int32Array(N_FLIP);
for (let f = 0; f < N_FLIP; f++) flipBase[f] = f * N_SLICE;

// Generic BFS over a coordinate with a move table (row-major: table[x * w + m]).
// start is the solved state of that coordinate.
function bfsSmall(n, w, moveTable, depth, start) {
  const q = new Int32Array(n);
  let head = 0;
  let tail = 0;
  q[tail++] = start;
  depth[start] = 0;
  let level = 0;
  while (head < tail) {
    const count = tail - head;
    level++;
    for (let i = 0; i < count; i++) {
      const s = q[head++];
      const base = s * w;
      for (let m = 0; m < w; m++) {
        const ns = moveTable[base + m];
        if (depth[ns] < 0) { depth[ns] = level; q[tail++] = ns; }
      }
    }
  }
}

// Combined flip+slice BFS: state packs (flip, slice); the queue packs them
// as flip * 512 + slice so neither needs a division to recover. The solved
// state is (flip 0, slice SLICE_SOLVED).
function bfsFlipSlice() {
  const depth = flipSliceDepth;
  const q = new Int32Array(N_FLIP * N_SLICE);
  let head = 0;
  let tail = 0;
  q[tail++] = SLICE_SOLVED;
  depth[SLICE_SOLVED] = 0;
  let level = 0;
  while (head < tail) {
    const count = tail - head;
    level++;
    for (let i = 0; i < count; i++) {
      const packed = q[head++];
      const f = packed >> 9;
      const s = packed & 511;
      const fb = f * 18;
      const sb = s * 18;
      for (let m = 0; m < 18; m++) {
        const ns = flipBase[flipMove[fb + m]] + sliceMove[sb + m];
        if (depth[ns] < 0) { depth[ns] = level; q[tail++] = (flipMove[fb + m] << 9) | sliceMove[sb + m]; }
      }
    }
  }
}

// Combined corner-permutation + slice and edge-permutation + slice BFS for
// phase 2 (10 moves). State packs (perm, slice) as perm * 32 + slice.
function bfsPermSlice(nPerm, moveTable, depth) {
  const q = new Int32Array(nPerm * N_SP);
  let head = 0;
  let tail = 0;
  q[tail++] = 0;
  depth[0] = 0;
  let level = 0;
  while (head < tail) {
    const count = tail - head;
    level++;
    for (let i = 0; i < count; i++) {
      const packed = q[head++];
      const p = packed >> 5;
      const s = packed & 31;
      const pb = p * 10;
      const sb = s * 10;
      for (let j = 0; j < 10; j++) {
        const np = moveTable[pb + j];
        const ns2 = spMove[sb + j];
        const ns = np * N_SP + ns2;
        if (depth[ns] < 0) { depth[ns] = level; q[tail++] = (np << 5) | ns2; }
      }
    }
  }
}

function buildPruningTables() {
  bfsSmall(N_TWIST, 18, twistMove, twistDepth, 0);
  bfsSmall(N_FLIP, 18, flipMove, flipDepth, 0);
  bfsSmall(N_SLICE, 18, sliceMove, sliceDepth, SLICE_SOLVED);
  bfsFlipSlice();
  bfsSmall(N_CP, 10, cpMove, cpDepth, 0);
  bfsSmall(N_EP, 10, epMove, epDepth, 0);
  bfsSmall(N_SP, 10, spMove, spDepth, 0);
  bfsPermSlice(N_CP, cpMove, cpSliceDepth);
  bfsPermSlice(N_EP, epMove, epSliceDepth);
}

// ---------------------------------------------------------------------------
// Search: fixed node budget, no clock.
// ---------------------------------------------------------------------------

const BUDGET = Symbol('budget');
let nodes = 0;
let nodeBudget = 0;
let bestTotal = 99;
let bestMoves = null;
let startCube = null;
// Diagnostics (not used by the search itself).
let statP1Tried = 0;
let statP2Calls = 0;
let statBudgetHit = false;
let statNodesUsed = 0;
let statNodes1 = 0;
let statNodes2 = 0;
function getStats() {
  return { nodes: statNodesUsed, nodes1: statNodes1, nodes2: statNodes2, bestTotal, p1Tried: statP1Tried, p2Calls: statP2Calls, budgetHit: statBudgetHit };
}
const p1Stack = new Int8Array(13);
const p2Stack = new Int8Array(19);
let foundDepth2 = -1;

// Phase-2 coordinates of a cube that is already in G1.
function phase2Coords(c) {
  const cp = permIndex(c.cp, 8);
  // U/D edges (0..7) in their eight positions, in position order.
  const ud = [];
  for (let p = 0; p < 8; p++) ud.push(c.ep[p]);
  const ep = permIndex(ud, 8);
  // Slice edges (8..11) in the four slice positions, in position order.
  const sl = [];
  for (let p = 8; p < 12; p++) sl.push(c.ep[p] - 8);
  const sp = permIndex(sl, 4);
  return [cp, ep, sp];
}

function dfs2(cp, ep, sp, depth, limit, lastFace) {
  if (++nodes > nodeBudget) throw BUDGET;
  statNodes2++;
  if (cp === 0 && ep === 0 && sp === 0) { foundDepth2 = depth; return true; }
  if (depth === limit) return false;
  const a = cpSliceDepth[cp * N_SP + sp];
  const b = epSliceDepth[ep * N_SP + sp];
  if (depth + (a > b ? a : b) > limit) return false;
  for (let j = 0; j < 10; j++) {
    const f = P2_FACE[j];
    if (f === lastFace) continue;
    if (lastFace >= 0 && (f + 3) % 6 === lastFace && f < lastFace) continue;
    p2Stack[depth] = P2_MOVES[j];
    if (dfs2(cpMove[cp * 10 + j], epMove[ep * 10 + j], spMove[sp * 10 + j], depth + 1, limit, f)) return true;
  }
  return false;
}

// Try to finish a phase-1 solution of length d1 (moves in p1Stack).
function tryPhase2(d1) {
  statP1Tried++;
  const c = applyMoves(startCube, p1Stack, d1);
  const [cp, ep, sp] = phase2Coords(c);
  const a = cpSliceDepth[cp * N_SP + sp];
  const b = epSliceDepth[ep * N_SP + sp];
  const lb2 = a > b ? a : b;
  const maxD2 = Math.min(18, bestTotal - 1 - d1);
  if (lb2 > maxD2) return;
  for (let lim = lb2; lim <= maxD2; lim++) {
    foundDepth2 = -1;
    statP2Calls++;
    if (dfs2(cp, ep, sp, 0, lim, -1)) {
      const total = d1 + foundDepth2;
      if (total < bestTotal) {
        bestTotal = total;
        const moves = [];
        for (let i = 0; i < d1; i++) moves.push(p1Stack[i]);
        for (let i = 0; i < foundDepth2; i++) moves.push(p2Stack[i]);
        bestMoves = moves;
      }
      return;
    }
  }
}

function dfs1(twist, flip, slice, depth, limit, lastFace) {
  if (++nodes > nodeBudget) throw BUDGET;
  statNodes1++;
  if (twist === 0 && flip === 0 && slice === SLICE_SOLVED) {
    // In G1. Only run phase 2 when this solution is first reached, at its
    // own depth limit; shorter solutions were already tried in earlier
    // passes, and extending from G1 can never beat them.
    if (depth === limit) tryPhase2(depth);
    return;
  }
  if (depth === limit) return;
  const a = twistDepth[twist];
  const b = flipSliceDepth[flip * N_SLICE + slice];
  if (depth + (a > b ? a : b) > limit) return;
  const tb = twist * 18;
  const fb = flip * 18;
  const sb = slice * 18;
  for (let m = 0; m < 18; m++) {
    const f = MOVE_FACE[m];
    if (f === lastFace) continue;
    if (lastFace >= 0 && (f + 3) % 6 === lastFace && f < lastFace) continue;
    p1Stack[depth] = m;
    dfs1(twistMove[tb + m], flipMove[fb + m], sliceMove[sb + m], depth + 1, limit, f);
  }
}

// Solve one cube. budget is a fixed node count. Returns an array of move
// numbers, or null when nothing was found within the budget.
function solveCube(cube, budget) {
  nodes = 0;
  nodeBudget = budget;
  bestTotal = 99;
  bestMoves = null;
  startCube = cube;
  statP1Tried = 0;
  statP2Calls = 0;
  statBudgetHit = false;
  statNodes1 = 0;
  statNodes2 = 0;
  statNodesUsed = 0;
  if (isSolvedCube(cube)) return [];
  const twist0 = twistOf(cube.co);
  const flip0 = flipOf(cube.eo);
  const slice0 = sliceOf(cube.ep);
  const a = twistDepth[twist0];
  const b = flipSliceDepth[flip0 * N_SLICE + slice0];
  const lb1 = a > b ? a : b;
  try {
    for (let limit = lb1; limit <= 12; limit++) {
      if (limit >= bestTotal) break;
      dfs1(twist0, flip0, slice0, 0, limit, -1);
    }
  } catch (e) {
    if (e !== BUDGET) throw e;
    statBudgetHit = true;
  }
  statNodesUsed = nodes;
  return bestMoves;
}

// Solve one cube on all three axes, the cube and its inverse on each, and
// keep the shortest solution. The six searches are independent draws from
// the same distribution, and the shortest of them is typically a move or
// two shorter than any one alone. budget is split evenly across the six.
function solveCubeFull(cube, facelets, budget) {
  if (isSolvedCube(cube)) return { moves: [], used: 0 };
  const per = Math.floor(budget / 6);
  let best = null;
  let used = 0;
  for (let a = 0; a < 3; a++) {
    const rotCube = fromFacelets(rotateFacelets(facelets, a));
    const inv = invertSigma(AXES[a].sigma);
    const s1 = solveCube(rotCube, per);
    used += getStats().nodes;
    if (s1) {
      const m = relabelMoves(s1, inv);
      if (!best || m.length < best.length) best = m;
    }
    const s2 = solveCube(inverseCube(rotCube), per);
    used += getStats().nodes;
    if (s2) {
      const m = relabelMoves(invertMoves(s2), inv);
      if (!best || m.length < best.length) best = m;
    }
  }
  return { moves: best, used };
}

// Total node budget for the whole set, split across the cubes that remain:
// a cube that finishes early leaves its share to the ones after it.
const TOTAL_NODES = 450000000;

function main() {
  const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  buildMoveTables();
  buildPruningTables();
  const ids = readdirSync(I).sort();
  let pool = TOTAL_NODES;
  for (let k = 0; k < ids.length; k++) {
    const id = ids[k];
    const facelets = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
    const cube = fromFacelets(facelets);
    const share = Math.floor(pool / (ids.length - k));
    let result = cube ? solveCubeFull(cube, facelets, share) : { moves: null, used: 0 };
    pool -= result.used;
    let moves = result.moves;
    if (!moves) {
      // Emergency second attempt with a fixed extra budget: still no
      // clock, still deterministic. This should never trigger on a
      // 16-18 move scramble, but an unanswered instance scores 0.
      moves = cube ? solveCube(cube, 5000000) : null;
    }
    const text = moves ? moves.map((m) => MOVE_NAME[m]).join(' ') + '\n' : '\n';
    mkdirSync(join(O, id), { recursive: true });
    writeFileSync(join(O, id, 'solution.txt'), text);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();

export { buildMoveTables, buildPruningTables, solveCube, solveCubeFull, getStats, fromFacelets, toFacelets, rotateFacelets, relabelMoves, invertSigma, AXES, applyMoves, isSolvedCube, inverseCube, invertMoves, twistOf, flipOf, sliceOf, twistDecode, flipDecode, sliceDecode, phase2Coords, twistMove, flipMove, sliceMove, cpMove, epMove, spMove, twistDepth, flipDepth, sliceDepth, flipSliceDepth, cpDepth, epDepth, spDepth, cpSliceDepth, epSliceDepth, MOVE_NAME, TOTAL_NODES };
