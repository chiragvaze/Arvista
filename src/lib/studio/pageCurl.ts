/**
 * How a sketchbook leaf bends. The same model runs in the page shader (PAGE_CURL_GLSL), on the CPU for pointer
 * hit tests (deformLeaf), and in the unit tests, which check it against the CPU version.
 *
 * Paper bends but does not stretch, so a leaf is modelled as a developable surface: every deformation below keeps
 * distances measured along the paper. A leaf is bound along one edge and is described in its own coordinates: u is
 * the distance from the binding (negative for the strip beyond it), v runs along the binding. In the book's own
 * space the binding runs along z (z = -v), the desk is y = 0, and an unturned leaf lies toward +x with its front
 * (recto) facing up.
 *
 * Two bends are combined:
 *  1. A curl within the leaf: beyond a fold line (parallel to the binding, or tilted when a corner is lifted), the
 *     paper rolls around a cylinder by `curlAngle` over `curlLength`, then continues straight.
 *  2. Its cross-section: from where it is bound, the leaf leaves the binding at `spineAngle`, bends through a gutter
 *     (a circular arc of length `gutterLength`; none on a wire binding) to `pageAngle`, then lies straight at that
 *     angle. Turning a page moves pageAngle from 0 (unturned) to π (turned over).
 */

export interface LeafShape {
  /** Where the leaf is bound into the spine (x, y), in metres. */
  attachX: number;
  attachY: number;
  /** Direction in which the leaf leaves the spine, in radians from +x (counter-clockwise seen from the head). */
  spineAngle: number;
  /** Direction of the leaf beyond the gutter: 0 lying on the right, π/2 upright, π lying on the left. */
  pageAngle: number;
  /** Length of paper over which the leaf turns from spineAngle to pageAngle. */
  gutterLength: number;
  /** Where the fold line crosses the middle of the leaf (v = 0), as a distance from the spine. */
  foldU: number;
  /** Tilt of the fold line, du/dv: 0 runs parallel to the spine. */
  foldSlope: number;
  /** Total bend beyond the fold line, in radians; positive bends toward the leaf's front. */
  curlAngle: number;
  /** Length of paper over which that bend is made. */
  curlLength: number;
}

export interface CurlPoint {
  x: number;
  y: number;
  z: number;
  /** Unit normal of the leaf's front (recto) face. */
  nx: number;
  ny: number;
  nz: number;
}

/** sin(x) / x, stable near 0. */
function sinc(x: number): number {
  return Math.abs(x) < 1e-4 ? 1 - (x * x) / 6 : Math.sin(x) / x;
}

/** (1 - cos x) / x, stable near 0. */
function versinc(x: number): number {
  return Math.abs(x) < 1e-4 ? x / 2 : (1 - Math.cos(x)) / x;
}

export function createCurlPoint(): CurlPoint {
  return { x: 0, y: 0, z: 0, nx: 0, ny: 1, nz: 0 };
}

/** Where the point (u, v) of a leaf lies in the book, and the leaf's front normal there. Writes into `out`. */
export function deformLeaf(u: number, v: number, s: LeafShape, out: CurlPoint): CurlPoint {
  // 1. Curl beyond the fold line. n is the fold line's unit normal in (u, v), pointing toward the free edge.
  const length = Math.sqrt(1 + s.foldSlope * s.foldSlope);
  const nu = 1 / length;
  const nv = -s.foldSlope / length;
  const d = (u - s.foldU) * nu + v * nv;
  let pu = u;
  let pv = v;
  let w = 0;
  let bend = 0;
  if (d > 0 && s.curlAngle !== 0) {
    const k = s.curlAngle / s.curlLength;
    const e = Math.min(d, s.curlLength);
    const a = k * e;
    const tail = d - e;
    const across = e * sinc(a) + tail * Math.cos(a);
    w = e * versinc(a) + tail * Math.sin(a);
    pu += (across - d) * nu;
    pv += (across - d) * nv;
    bend = a;
  }
  // The curled part's normal in the leaf's own frame (u, v, w).
  const localU = -nu * Math.sin(bend);
  const localV = -nv * Math.sin(bend);
  const localW = Math.cos(bend);

  // 2. Cross-section: the gutter arc, then a straight run at pageAngle.
  const gutter = Math.max(s.gutterLength, 1e-6);
  const k = (s.pageAngle - s.spineAngle) / gutter;
  const along = Math.min(pu, gutter);
  const half = (k * along) / 2;
  const chord = along * sinc(half);
  const direction = s.spineAngle + half;
  const beyond = Math.max(pu - gutter, 0);
  const cx = s.attachX + chord * Math.cos(direction) + beyond * Math.cos(s.pageAngle);
  const cy = s.attachY + chord * Math.sin(direction) + beyond * Math.sin(s.pageAngle);
  const phi = s.spineAngle + k * along;
  const tx = Math.cos(phi);
  const ty = Math.sin(phi);
  // The leaf's front normal before curling (+w) is the tangent turned a quarter turn counter-clockwise.
  out.x = cx - w * ty;
  out.y = cy + w * tx;
  out.z = -pv;
  out.nx = localU * tx - localW * ty;
  out.ny = localU * ty + localW * tx;
  out.nz = -localV;
  return out;
}

/**
 * The same deformation in GLSL, for the page material and its shadow (depth) material. Uniforms:
 *   uLeafA = (attachX, attachY, spineAngle, pageAngle)
 *   uLeafB = (gutterLength, foldU, foldSlope, curlAngle)
 *   uCurlLength = curlLength
 */
export const PAGE_CURL_GLSL = /* glsl */ `
uniform vec4 uLeafA;
uniform vec4 uLeafB;
uniform float uCurlLength;

float pageSinc(float x) { return abs(x) < 1e-4 ? 1.0 - x * x / 6.0 : sin(x) / x; }
float pageVersinc(float x) { return abs(x) < 1e-4 ? x * 0.5 : (1.0 - cos(x)) / x; }

void deformLeaf(vec2 page, out vec3 leafPosition, out vec3 leafNormal) {
  vec2 n = vec2(1.0, -uLeafB.z) / sqrt(1.0 + uLeafB.z * uLeafB.z);
  float d = (page.x - uLeafB.y) * n.x + page.y * n.y;
  vec2 p = page;
  float w = 0.0;
  float bend = 0.0;
  if (d > 0.0 && uLeafB.w != 0.0) {
    float k = uLeafB.w / uCurlLength;
    float e = min(d, uCurlLength);
    float a = k * e;
    float tail = d - e;
    float across = e * pageSinc(a) + tail * cos(a);
    w = e * pageVersinc(a) + tail * sin(a);
    p += (across - d) * n;
    bend = a;
  }
  vec3 local = vec3(-n * sin(bend), cos(bend));

  float gutter = max(uLeafB.x, 1e-6);
  float k = (uLeafA.w - uLeafA.z) / gutter;
  float along = min(p.x, gutter);
  float halfTurn = k * along * 0.5;
  float chord = along * pageSinc(halfTurn);
  float direction = uLeafA.z + halfTurn;
  float beyond = max(p.x - gutter, 0.0);
  vec2 c = uLeafA.xy + chord * vec2(cos(direction), sin(direction)) + beyond * vec2(cos(uLeafA.w), sin(uLeafA.w));
  float phi = uLeafA.z + k * along;
  vec2 t = vec2(cos(phi), sin(phi));
  vec2 up = vec2(-t.y, t.x);
  leafPosition = vec3(c + w * up, -p.y);
  leafNormal = vec3(local.x * t + local.z * up, -local.y);
}
`;

/** Rise angle of a resting leaf where it leaves the spine (radians above its stack). */
export const GUTTER_ANGLE = 0.95;

/**
 * Length of the gutter arc that lifts a leaf by `rise` from where it is bound to the top of its stack, leaving
 * the binding at GUTTER_ANGLE and ending level (a circular arc: rise = length (1 - cos a) / a). A leaf bound level
 * with where it rests (as on a wire binding) has no gutter.
 */
export function gutterLengthFor(rise: number, angle = GUTTER_ANGLE): number {
  return rise > 0 ? (rise * angle) / (1 - Math.cos(angle)) : 0;
}

/** The leaf's angle about its binding at `progress` through a turn: an ease in and out from 0 to π. */
export function turnAngle(progress: number): number {
  const p = Math.min(1, Math.max(0, progress));
  return Math.PI * p * p * (3 - 2 * p);
}

/** How a page turn bends the leaf (tuned by eye; see turnShape). */
export const TURN = {
  /** Bend toward the destination while the leaf is lifted (the free edge leads). */
  lead: 1.0,
  /** Share of the turn over which it leads; after that the free edge trails as the leaf falls. */
  leadEnd: 0.55,
  /** Bend away from the destination while the leaf falls (the free edge trails). */
  trail: 0.5,
  /** Fold line at the start and end of the turn, as a share of the leaf's length from the binding. */
  foldStart: 0.6,
  foldEnd: 0.28,
  /** Length of paper in the bend, as a share of the leaf's length. */
  curlShare: 0.6,
  /** Fold-line tilt (du/dv) when a corner is lifted; it straightens as the turn proceeds. */
  cornerTilt: 0.55,
  /** The curl never brings the bent part closer than this share of the remaining angle to either stack. */
  clearance: 0.92,
} as const;

export interface TurnInput {
  /** 0 = lying unturned (pageAngle 0), 1 = turned over (pageAngle π). */
  progress: number;
  /** 1 while turning over (forward), -1 while turning back. */
  direction: 1 | -1;
  /** Where the leaf is held along its free edge: -1 and 1 at its two corners, 0 for a straight turn. */
  tilt: number;
  attachX: number;
  attachY: number;
  /** Height above the binding of the stack top on which the leaf rests unturned and turned (0 on a wire binding). */
  riseUnturned: number;
  riseTurned: number;
  /** The leaf's extent from the binding (u) and along it (v). */
  length: number;
  width: number;
  /** How readily the leaf bends: 1 for paper, less for a card cover. */
  stiffness?: number;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * The leaf's shape at a point of a turn. The leaf's body swings over the binding with an ease in and out; the
 * paper beyond the fold leads toward the destination while the leaf is lifted and trails behind it as it falls;
 * a lifted corner first peels along a tilted fold that straightens as the turn proceeds. Playing a turn backwards
 * retraces the same shapes, so a page that is let go springs back along the path it came.
 */
export function turnShape(input: TurnInput, out?: LeafShape): LeafShape {
  const p = Math.min(1, Math.max(0, input.progress));
  const travel = input.direction > 0 ? p : 1 - p;
  const pageAngle = turnAngle(p);
  const share = pageAngle / Math.PI;

  const unturned = gutterLengthFor(input.riseUnturned);
  const turned = gutterLengthFor(input.riseTurned);
  // A leaf with no gutter leaves its binding straight, along its own direction.
  const riseAngleUnturned = unturned > 0 ? GUTTER_ANGLE : 0;
  const riseAngleTurned = turned > 0 ? GUTTER_ANGLE : 0;
  // Flat at either end of the turn (exactly, so a resting leaf needs no curl).
  const bump =
    travel <= 0 || travel >= 1
      ? 0
      : travel < TURN.leadEnd
        ? TURN.lead * Math.sin((Math.PI * travel) / TURN.leadEnd)
        : -TURN.trail * Math.sin((Math.PI * (travel - TURN.leadEnd)) / (1 - TURN.leadEnd));
  const bend = input.direction * bump * (input.stiffness ?? 1);
  const curl = Math.min(TURN.clearance * (Math.PI - pageAngle), Math.max(-TURN.clearance * pageAngle, bend));

  const slope = -input.tilt * TURN.cornerTilt * (1 - smoothstep(0, 0.65, travel));
  const foldAtHeldEdge = input.length * (TURN.foldStart - (TURN.foldStart - TURN.foldEnd) * smoothstep(0, 0.55, travel));
  // The fold position is set where the leaf is held (one of its corners) and pivots about it as it tilts.
  const heldV = (input.tilt * input.width) / 2;

  const shape = out ?? ({} as LeafShape);
  shape.attachX = input.attachX;
  shape.attachY = input.attachY;
  shape.spineAngle = riseAngleUnturned + (Math.PI - riseAngleTurned - riseAngleUnturned) * share;
  shape.pageAngle = pageAngle;
  shape.gutterLength = unturned + (turned - unturned) * share;
  shape.foldU = foldAtHeldEdge - slope * heldV;
  shape.foldSlope = slope;
  shape.curlAngle = curl;
  shape.curlLength = input.length * TURN.curlShare;
  return shape;
}
