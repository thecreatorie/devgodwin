// Fire choreography simulation engine.
// All motion is defined in performer-local 3D space (meters):
//   x → stage left/right from the audience's view
//   y → height above the floor
//   z → depth upstage (0 = downstage edge, closest to audience)
// Moves are periodic functions of the performer's local beat count, so any
// two performers running at the same speed stay phase-locked to the music.

export const TAU = Math.PI * 2;

export type PropType = "staff" | "hoop";
export type Plane = "wall" | "floor";

export interface Vec3 {
    x: number;
    y: number;
    z: number;
}

export interface MoveFrame {
    cx: number;
    cy: number;
    cz: number;
    plane: Plane;
    angle: number;
}

export interface MoveDef {
    id: string;
    name: string;
    hint: string;
    frame: (b: number, dir: 1 | -1) => MoveFrame;
}

export const STAFF_HALF = 0.75; // wick-to-center, meters (1.5m contact staff)
export const HOOP_R = 0.55; // hoop radius, meters
export const STAGE_W = 10; // meters, x ∈ [-5, 5]
export const STAGE_D = 8; // meters, z ∈ [0, 8]

// Rough max wick reach from the performer's center, per prop — used for the
// spacing/clearance rings in the floor plan.
export const PROP_REACH: Record<PropType, number> = {
    staff: 1.45,
    hoop: 1.15,
};

/** A point at `angle`/`r` in the frame's spin plane, in performer-local space. */
function planePoint(f: MoveFrame, angle: number, r: number): Vec3 {
    const dx = Math.cos(angle) * r;
    const dy = Math.sin(angle) * r;
    return f.plane === "wall"
        ? { x: f.cx + dx, y: f.cy + dy, z: f.cz }
        : { x: f.cx + dx, y: f.cy, z: f.cz + dy };
}

/** Positions of every burning wick for a prop in a given move frame. */
export function wickPositions(prop: PropType, f: MoveFrame): Vec3[] {
    if (prop === "staff") {
        return [
            planePoint(f, f.angle, STAFF_HALF),
            planePoint(f, f.angle + Math.PI, STAFF_HALF),
        ];
    }
    // Hoop: three wicks spaced 120° around the rim.
    return [0, 1, 2].map((k) => planePoint(f, f.angle + (k * TAU) / 3, HOOP_R));
}

/** Sampled outline of the prop body (staff shaft / hoop rim) for dim rendering. */
export function propOutline(prop: PropType, f: MoveFrame): Vec3[] {
    if (prop === "staff") {
        const n = 8;
        const pts: Vec3[] = [];
        for (let i = 0; i <= n; i++) {
            const r = -STAFF_HALF + (i / n) * STAFF_HALF * 2;
            pts.push(planePoint(f, f.angle, r));
        }
        return pts;
    }
    const n = 28;
    const pts: Vec3[] = [];
    for (let i = 0; i <= n; i++) {
        pts.push(planePoint(f, (i / n) * TAU, HOOP_R));
    }
    return pts;
}

// ---------------------------------------------------------------------------
// Move library
// ---------------------------------------------------------------------------
// Base rates: staffs spin ~1 rev/beat, hoops ~1 rev/2 beats (their circle of
// wicks reads faster than it turns). Orbit-based moves resolve over 2–4 beats
// so combinations land back together on phrase boundaries.

const CHEST = 1.3;
const SHOULDER = 1.4;

export const STAFF_MOVES: MoveDef[] = [
    {
        id: "spin",
        name: "Basic Spin",
        hint: "Flat spin held at chest height. 1 rev per beat.",
        frame: (b, d) => ({
            cx: 0,
            cy: CHEST,
            cz: 0,
            plane: "wall",
            angle: TAU * b * d,
        }),
    },
    {
        id: "weave",
        name: "Figure-8 Weave",
        hint: "Spin carried side to side across the body over 2 beats.",
        frame: (b, d) => ({
            cx: 0.5 * Math.sin(Math.PI * b),
            cy: CHEST + 0.12 * Math.sin(TAU * b),
            cz: 0,
            plane: "wall",
            angle: TAU * b * d,
        }),
    },
    {
        id: "windmill",
        name: "Windmill",
        hint: "Spin while the staff orbits the shoulders, 2-beat orbit.",
        frame: (b, d) => {
            const o = ((TAU * b) / 2) * d;
            return {
                cx: 0.35 * Math.cos(o),
                cy: SHOULDER + 0.35 * Math.sin(o),
                cz: 0,
                plane: "wall",
                angle: TAU * b * d,
            };
        },
    },
    {
        id: "anti4",
        name: "Antispin Flower",
        hint: "4-petal antispin at arm's length, 4-beat orbit.",
        frame: (b, d) => {
            const o = ((TAU * b) / 4) * d;
            return {
                cx: 0.62 * Math.cos(o),
                cy: 1.38 + 0.62 * Math.sin(o),
                cz: 0,
                plane: "wall",
                angle: -3 * o,
            };
        },
    },
    {
        id: "in4",
        name: "Inspin Flower",
        hint: "4-petal inspin at arm's length, 4-beat orbit.",
        frame: (b, d) => {
            const o = ((TAU * b) / 4) * d;
            return {
                cx: 0.62 * Math.cos(o),
                cy: 1.38 + 0.62 * Math.sin(o),
                cz: 0,
                plane: "wall",
                angle: 5 * o,
            };
        },
    },
    {
        id: "heli",
        name: "Helicopter",
        hint: "Flat overhead spin — best read in the floor plan.",
        frame: (b, d) => ({
            cx: 0,
            cy: 2.05,
            cz: 0,
            plane: "floor",
            angle: TAU * b * d,
        }),
    },
];

export const HOOP_MOVES: MoveDef[] = [
    {
        id: "iso",
        name: "Isolation",
        hint: "Hoop spins in place — wicks trace one perfect circle.",
        frame: (b, d) => ({
            cx: 0,
            cy: 1.25,
            cz: 0,
            plane: "wall",
            angle: ((TAU * b) / 2) * d,
        }),
    },
    {
        id: "pointiso",
        name: "Point Isolation",
        hint: "One wick pinned dead-still while the other two sweep wide.",
        frame: (b, d) => {
            const s = ((TAU * b) / 2) * d;
            return {
                cx: -HOOP_R * Math.cos(s),
                cy: 1.25 - HOOP_R * Math.sin(s),
                cz: 0,
                plane: "wall",
                angle: s,
            };
        },
    },
    {
        id: "orbit",
        name: "Iso Orbit",
        hint: "Spinning hoop carried around a slow 4-beat circle.",
        frame: (b, d) => {
            const o = ((TAU * b) / 4) * d;
            return {
                cx: 0.4 * Math.cos(o),
                cy: 1.3 + 0.4 * Math.sin(o),
                cz: 0,
                plane: "wall",
                angle: ((TAU * b) / 2) * d,
            };
        },
    },
    {
        id: "waist",
        name: "Waist Hooping",
        hint: "Flat spin around the hips — a ring of fire in the floor plan.",
        frame: (b, d) => ({
            cx: 0.1 * Math.sin(Math.PI * b),
            cy: 1.02 + 0.05 * Math.sin(TAU * b),
            cz: 0,
            plane: "floor",
            angle: TAU * b * d,
        }),
    },
    {
        id: "halo",
        name: "Overhead Halo",
        hint: "Flat spin floated above the head.",
        frame: (b, d) => ({
            cx: 0,
            cy: 2.0,
            cz: 0,
            plane: "floor",
            angle: TAU * b * d * 0.75,
        }),
    },
];

export const MOVES: Record<PropType, MoveDef[]> = {
    staff: STAFF_MOVES,
    hoop: HOOP_MOVES,
};

export function getMove(prop: PropType, id: string): MoveDef {
    const list = MOVES[prop];
    return list.find((m) => m.id === id) ?? list[0];
}

// ---------------------------------------------------------------------------
// Projections
// ---------------------------------------------------------------------------
// Drawing, hit-testing, and dragging must agree exactly on where a performer
// lands on screen, so both views expose their forward and inverse transforms
// from a single factory rather than repeating the constants.

/** Screen point plus the perspective scale applied at that depth. */
export interface Projected {
    x: number;
    y: number;
    s: number;
}

export interface Projection {
    /** Performer-local metres → canvas device pixels. */
    project: (p: Vec3) => Projected;
    /** Canvas device pixels → floor position, inverting `project`. */
    unproject: (px: number, py: number, hintZ: number) => { x: number; z: number };
    /** Device pixels per metre at the downstage edge. */
    pxm: number;
    /** Screen y of a performer's torso at depth z — the drag/grab anchor. */
    torsoY: (z: number) => number;
}

const FRONT_VIEW_W = 12.5; // metres of stage width across the canvas
const FRONT_HORIZON = 0.9; // downstage floor line, as a fraction of height
const FRONT_RAKE = 0.045; // vertical rise per metre of depth, fraction of height
const FRONT_SHRINK = 0.32; // perspective size falloff across full stage depth
const TORSO_H = 0.8; // torso anchor height in metres

export function frontProjection(w: number, h: number): Projection {
    const pxm = w / FRONT_VIEW_W;
    const scaleAt = (z: number) => 1 - (z / STAGE_D) * FRONT_SHRINK;
    const floorY = (z: number) => h * FRONT_HORIZON - z * h * FRONT_RAKE;
    const torsoY = (z: number) => floorY(z) - TORSO_H * pxm * scaleAt(z);

    return {
        pxm,
        torsoY,
        project: (p) => {
            const s = scaleAt(p.z);
            return {
                x: w / 2 + p.x * pxm * s,
                y: floorY(p.z) - p.y * pxm * s,
                s,
            };
        },
        // torsoY(z) is mildly nonlinear in z (the perspective term), so invert it
        // by fixed-point iteration — it settles in a couple of passes.
        unproject: (px, py, hintZ) => {
            let z = hintZ;
            for (let i = 0; i < 4; i++) {
                z = (h * FRONT_HORIZON - TORSO_H * pxm * scaleAt(z) - py) / (h * FRONT_RAKE);
                z = Math.min(STAGE_D - 0.4, Math.max(0.4, z));
            }
            return { x: (px - w / 2) / (pxm * scaleAt(z)), z };
        },
    };
}

const TOP_PAD_X = 1.6; // metres of margin around the stage box
const TOP_PAD_Z = 2.4;
const TOP_FOOT = 1.4; // metres of gutter below z=0 for the audience label

export function topProjection(w: number, h: number): Projection {
    const pxm = Math.min(w / (STAGE_W + TOP_PAD_X), h / (STAGE_D + TOP_PAD_Z));
    const originY = h - pxm * TOP_FOOT;
    return {
        pxm,
        torsoY: (z) => originY - z * pxm,
        project: (p) => ({ x: w / 2 + p.x * pxm, y: originY - p.z * pxm, s: 1 }),
        unproject: (px, py) => ({
            x: (px - w / 2) / pxm,
            z: (originY - py) / pxm,
        }),
    };
}
