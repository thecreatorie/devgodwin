"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
    frontProjection,
    getMove,
    MOVES,
    PROP_REACH,
    propOutline,
    STAGE_D,
    STAGE_W,
    topProjection,
    wickPositions,
    type PropType,
    type Vec3,
} from "@/lib/firesim/engine";
import styles from "./firesim.module.scss";

// ---------------------------------------------------------------------------
// Config types & defaults
// ---------------------------------------------------------------------------

export interface PerformerCfg {
    id: string;
    label: string;
    prop: PropType;
    color: string; // hex
    x: number; // stage x, meters, negative = stage right (audience's left)
    z: number; // depth upstage, meters
    move: string;
    speed: 0.5 | 1 | 2;
    dir: 1 | -1;
    phase: number; // beats
}

const DEFAULT_PERFORMERS: PerformerCfg[] = [
    {
        id: "p1",
        label: "EMBER",
        prop: "staff",
        color: "#FF7A29",
        x: -2.2,
        z: 2,
        move: "weave",
        speed: 1,
        dir: 1,
        phase: 0,
    },
    {
        id: "p2",
        label: "ROSE",
        prop: "staff",
        color: "#FF4FD8",
        x: 2.2,
        z: 2,
        move: "weave",
        speed: 1,
        dir: -1,
        phase: 0,
    },
    {
        id: "p3",
        label: "GLOW",
        prop: "hoop",
        color: "#4FE3C1",
        x: 0,
        z: 4.2,
        move: "iso",
        speed: 1,
        dir: 1,
        phase: 0,
    },
];

const FORMATIONS: Record<string, { x: number; z: number }[]> = {
    LINE: [
        { x: -2.8, z: 3 },
        { x: 2.8, z: 3 },
        { x: 0, z: 3 },
    ],
    TRIANGLE: [
        { x: -2.2, z: 2 },
        { x: 2.2, z: 2 },
        { x: 0, z: 4.2 },
    ],
    DIAGONAL: [
        { x: -3, z: 1.2 },
        { x: 0, z: 3 },
        { x: 3, z: 4.8 },
    ],
};

interface TrailPoint {
    x: number;
    y: number;
    z: number;
    t: number; // sim seconds at capture
}

interface RGB {
    r: number;
    g: number;
    b: number;
}

function hexToRgb(hex: string): RGB {
    const n = parseInt(hex.slice(1), 16);
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

const clamp = (v: number, lo: number, hi: number) =>
    Math.min(hi, Math.max(lo, v));

const viewProjection = (view: "front" | "top", w: number, h: number) =>
    view === "top" ? topProjection(w, h) : frontProjection(w, h);

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export default function FireSimulator() {
    const [performers, setPerformers] = useState<PerformerCfg[]>(
        DEFAULT_PERFORMERS,
    );
    const [playing, setPlaying] = useState(true);
    const [bpm, setBpm] = useState(80);
    const [trailSec, setTrailSec] = useState(1.8);

    const frontRef = useRef<HTMLCanvasElement>(null);
    const topRef = useRef<HTMLCanvasElement>(null);

    // Live mirrors so the animation loop never waits on React renders.
    const cfgRef = useRef(performers);
    const playingRef = useRef(playing);
    const bpmRef = useRef(bpm);
    const trailRef = useRef(trailSec);
    useEffect(() => {
        cfgRef.current = performers;
        playingRef.current = playing;
        bpmRef.current = bpm;
        trailRef.current = trailSec;
    }, [performers, playing, bpm, trailSec]);

    // Per-performer accumulated beats (so speed changes stay continuous),
    // trails per wick, and the sim clock (only advances while playing).
    const beatsRef = useRef<Record<string, number>>({});
    const trailsRef = useRef<Record<string, TrailPoint[][]>>({});
    const simTimeRef = useRef(0);

    const resync = useCallback(() => {
        beatsRef.current = {};
        trailsRef.current = {};
        simTimeRef.current = 0;
        setPerformers((ps) => ps.map((p) => ({ ...p, phase: 0 })));
    }, []);

    const applyFormation = useCallback((name: string) => {
        const spots = FORMATIONS[name];
        if (!spots) return;
        setPerformers((ps) => ps.map((p, i) => ({ ...p, ...spots[i] })));
    }, []);

    const update = useCallback(
        (id: string, patch: Partial<PerformerCfg>) => {
            setPerformers((ps) =>
                ps.map((p) => (p.id === id ? { ...p, ...patch } : p)),
            );
        },
        [],
    );

    // -----------------------------------------------------------------------
    // Animation loop
    // -----------------------------------------------------------------------
    useEffect(() => {
        const front = frontRef.current;
        const top = topRef.current;
        if (!front || !top) return;
        const fctx = front.getContext("2d");
        const tctx = top.getContext("2d");
        if (!fctx || !tctx) return;

        const ro = new ResizeObserver(() => {
            for (const c of [front, top]) {
                const rect = c.parentElement!.getBoundingClientRect();
                const dpr = Math.min(window.devicePixelRatio || 1, 2);
                c.width = Math.max(2, Math.round(rect.width * dpr));
                c.height = Math.max(2, Math.round(rect.height * dpr));
            }
        });
        ro.observe(front.parentElement!);
        ro.observe(top.parentElement!);

        const rgbCache: Record<string, RGB> = {};
        const rgbOf = (hex: string) => (rgbCache[hex] ??= hexToRgb(hex));

        let raf = 0;
        let last = performance.now();

        const tick = (now: number) => {
            raf = requestAnimationFrame(tick);
            const dt = Math.min(0.05, (now - last) / 1000);
            last = now;

            const cfg = cfgRef.current;
            const isPlaying = playingRef.current;
            const trailMax = trailRef.current;

            // --- simulate ------------------------------------------------
            if (isPlaying) {
                simTimeRef.current += dt;
                const beatDt = (dt * bpmRef.current) / 60;
                for (const p of cfg) {
                    beatsRef.current[p.id] =
                        (beatsRef.current[p.id] ?? 0) + beatDt * p.speed;
                }
            }
            const simT = simTimeRef.current;

            // Current wick positions in world space, per performer.
            const wicksNow: Record<string, Vec3[]> = {};
            for (const p of cfg) {
                const b = (beatsRef.current[p.id] ?? 0) + p.phase;
                const frame = getMove(p.prop, p.move).frame(b, p.dir);
                wicksNow[p.id] = wickPositions(p.prop, frame).map((w) => ({
                    x: w.x + p.x,
                    y: w.y,
                    z: w.z + p.z,
                }));
                if (isPlaying) {
                    const store = (trailsRef.current[p.id] ??= wicksNow[
                        p.id
                    ].map(() => []));
                    wicksNow[p.id].forEach((w, i) => {
                        const arr = store[i];
                        arr.push({ ...w, t: simT });
                        while (arr.length && simT - arr[0].t > trailMax + 0.2) {
                            arr.shift();
                        }
                    });
                }
            }

            // --- draw ------------------------------------------------------
            drawFront(fctx, front, cfg, wicksNow, simT, trailMax, rgbOf);
            drawTop(tctx, top, cfg, wicksNow, simT, trailMax, rgbOf);
        };

        raf = requestAnimationFrame(tick);
        return () => {
            cancelAnimationFrame(raf);
            ro.disconnect();
        };

        // --- front (audience) view -----------------------------------------
        function drawFront(
            ctx: CanvasRenderingContext2D,
            canvas: HTMLCanvasElement,
            cfg: PerformerCfg[],
            wicksNow: Record<string, Vec3[]>,
            simT: number,
            trailMax: number,
            rgbOf: (hex: string) => RGB,
        ) {
            const w = canvas.width;
            const h = canvas.height;
            const { project: proj, pxm } = frontProjection(w, h);
            const floorY = (z: number) => proj({ x: 0, y: 0, z }).y;

            // Night sky + faint stage-floor wash.
            ctx.globalCompositeOperation = "source-over";
            ctx.fillStyle = "#0A0706";
            ctx.fillRect(0, 0, w, h);
            const wash = ctx.createRadialGradient(
                w / 2,
                h * 0.95,
                0,
                w / 2,
                h * 0.95,
                w * 0.65,
            );
            wash.addColorStop(0, "rgba(120, 70, 30, 0.10)");
            wash.addColorStop(1, "rgba(120, 70, 30, 0)");
            ctx.fillStyle = wash;
            ctx.fillRect(0, 0, w, h);

            // Floor depth lines every 2 m.
            ctx.strokeStyle = "rgba(255, 235, 210, 0.05)";
            ctx.lineWidth = 1;
            for (let z = 0; z <= STAGE_D; z += 2) {
                const y = floorY(z);
                const half = (STAGE_W / 2) * pxm * proj({ x: 0, y: 0, z }).s;
                ctx.beginPath();
                ctx.moveTo(w / 2 - half, y);
                ctx.lineTo(w / 2 + half, y);
                ctx.stroke();
            }

            // Performers back-to-front: shadow, silhouette, dim prop.
            const ordered = [...cfg].sort((a, b) => b.z - a.z);
            for (const p of ordered) {
                const base = proj({ x: p.x, y: 0, z: p.z });
                const s = pxm * base.s;

                // ground glow in the performer's color
                const glow = ctx.createRadialGradient(
                    base.x,
                    base.y,
                    0,
                    base.x,
                    base.y,
                    s * 0.9,
                );
                const c = rgbOf(p.color);
                glow.addColorStop(0, `rgba(${c.r}, ${c.g}, ${c.b}, 0.14)`);
                glow.addColorStop(1, `rgba(${c.r}, ${c.g}, ${c.b}, 0)`);
                ctx.fillStyle = glow;
                ctx.beginPath();
                ctx.ellipse(base.x, base.y, s * 0.9, s * 0.22, 0, 0, Math.PI * 2);
                ctx.fill();

                // stick-figure silhouette
                ctx.strokeStyle = "#3A322D";
                ctx.lineCap = "round";
                ctx.lineWidth = Math.max(2, s * 0.05);
                const seg = (x1: number, y1: number, x2: number, y2: number) => {
                    ctx.beginPath();
                    ctx.moveTo(base.x + x1 * s, base.y - y1 * s);
                    ctx.lineTo(base.x + x2 * s, base.y - y2 * s);
                    ctx.stroke();
                };
                seg(0, 0.95, -0.14, 0); // legs
                seg(0, 0.95, 0.14, 0);
                seg(0, 0.95, 0, 1.5); // torso
                seg(0, 1.42, -0.3, 1.2); // arms
                seg(0, 1.42, 0.3, 1.2);
                ctx.beginPath(); // head
                ctx.arc(base.x, base.y - 1.63 * s, 0.11 * s, 0, Math.PI * 2);
                ctx.stroke();

                // name tag
                ctx.fillStyle = `rgba(${c.r}, ${c.g}, ${c.b}, 0.85)`;
                ctx.font = `${Math.max(9, s * 0.11)}px "IBM Plex Mono", monospace`;
                ctx.textAlign = "center";
                ctx.fillText(p.label, base.x, base.y + s * 0.18);

                // dim prop body
                const b = (beatsRef.current[p.id] ?? 0) + p.phase;
                const frame = getMove(p.prop, p.move).frame(b, p.dir);
                const outline = propOutline(p.prop, frame).map((pt) =>
                    proj({ x: pt.x + p.x, y: pt.y, z: pt.z + p.z }),
                );
                ctx.strokeStyle = "rgba(200, 180, 160, 0.22)";
                ctx.lineWidth = Math.max(1.5, s * 0.02);
                ctx.beginPath();
                outline.forEach((pt, i) =>
                    i === 0 ? ctx.moveTo(pt.x, pt.y) : ctx.lineTo(pt.x, pt.y),
                );
                ctx.stroke();
            }

            // Fire pass — additive.
            ctx.globalCompositeOperation = "lighter";
            for (const p of cfg) {
                const c = rgbOf(p.color);
                const trails = trailsRef.current[p.id] ?? [];
                for (const arr of trails) {
                    drawTrail(ctx, arr, simT, trailMax, c, proj, pxm, false);
                }
                for (const wick of wicksNow[p.id]) {
                    drawFlame(ctx, proj(wick), c, pxm);
                }
            }
            ctx.globalCompositeOperation = "source-over";
        }

        // --- top-down floor plan ---------------------------------------------
        function drawTop(
            ctx: CanvasRenderingContext2D,
            canvas: HTMLCanvasElement,
            cfg: PerformerCfg[],
            wicksNow: Record<string, Vec3[]>,
            simT: number,
            trailMax: number,
            rgbOf: (hex: string) => RGB,
        ) {
            const w = canvas.width;
            const h = canvas.height;
            const { project: proj, pxm } = topProjection(w, h);
            const ox = w / 2;
            const oy = proj({ x: 0, y: 0, z: 0 }).y; // z = 0 (downstage) near the bottom

            ctx.globalCompositeOperation = "source-over";
            ctx.fillStyle = "#0A0706";
            ctx.fillRect(0, 0, w, h);

            // stage bounds + metric grid
            const left = ox - (STAGE_W / 2) * pxm;
            const topY = oy - STAGE_D * pxm;
            ctx.strokeStyle = "rgba(255, 235, 210, 0.05)";
            ctx.lineWidth = 1;
            for (let gx = -STAGE_W / 2; gx <= STAGE_W / 2; gx += 1) {
                ctx.beginPath();
                ctx.moveTo(ox + gx * pxm, topY);
                ctx.lineTo(ox + gx * pxm, oy);
                ctx.stroke();
            }
            for (let gz = 0; gz <= STAGE_D; gz += 1) {
                ctx.beginPath();
                ctx.moveTo(left, oy - gz * pxm);
                ctx.lineTo(left + STAGE_W * pxm, oy - gz * pxm);
                ctx.stroke();
            }
            ctx.strokeStyle = "rgba(255, 235, 210, 0.18)";
            ctx.strokeRect(left, topY, STAGE_W * pxm, STAGE_D * pxm);

            // center line + audience edge
            ctx.setLineDash([4, 6]);
            ctx.strokeStyle = "rgba(255, 235, 210, 0.10)";
            ctx.beginPath();
            ctx.moveTo(ox, topY);
            ctx.lineTo(ox, oy);
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.fillStyle = "rgba(255, 235, 210, 0.35)";
            ctx.font = `${Math.max(9, pxm * 0.32)}px "IBM Plex Mono", monospace`;
            ctx.textAlign = "center";
            ctx.fillText("A U D I E N C E", ox, oy + pxm * 0.85);

            // clearance rings — amber when two performers' reach overlaps
            for (const p of cfg) {
                const reach = PROP_REACH[p.prop];
                const tight = cfg.some(
                    (q) =>
                        q.id !== p.id &&
                        Math.hypot(q.x - p.x, q.z - p.z) <
                            reach + PROP_REACH[q.prop],
                );
                const pt = proj({ x: p.x, y: 0, z: p.z });
                ctx.strokeStyle = tight
                    ? "rgba(255, 170, 60, 0.5)"
                    : "rgba(255, 235, 210, 0.12)";
                ctx.setLineDash(tight ? [] : [3, 5]);
                ctx.lineWidth = tight ? 1.5 : 1;
                ctx.beginPath();
                ctx.arc(pt.x, pt.y, reach * pxm, 0, Math.PI * 2);
                ctx.stroke();
                ctx.setLineDash([]);
            }

            // fire pass
            ctx.globalCompositeOperation = "lighter";
            for (const p of cfg) {
                const c = rgbOf(p.color);
                const trails = trailsRef.current[p.id] ?? [];
                for (const arr of trails) {
                    drawTrail(ctx, arr, simT, trailMax, c, proj, pxm, true);
                }
                for (const wick of wicksNow[p.id]) {
                    drawFlame(ctx, proj(wick), c, pxm * 0.55);
                }
            }
            ctx.globalCompositeOperation = "source-over";

            // performer handles on top so they're always grabbable
            for (const p of cfg) {
                const c = rgbOf(p.color);
                const pt = proj({ x: p.x, y: 0, z: p.z });
                ctx.fillStyle = "#0A0706";
                ctx.beginPath();
                ctx.arc(pt.x, pt.y, pxm * 0.24, 0, Math.PI * 2);
                ctx.fill();
                ctx.strokeStyle = p.color;
                ctx.lineWidth = 2;
                ctx.stroke();
                ctx.fillStyle = `rgba(${c.r}, ${c.g}, ${c.b}, 0.9)`;
                ctx.font = `${Math.max(9, pxm * 0.3)}px "IBM Plex Mono", monospace`;
                ctx.textAlign = "center";
                ctx.fillText(p.label, pt.x, pt.y - pxm * 0.42);
            }
        }

        function drawTrail(
            ctx: CanvasRenderingContext2D,
            arr: TrailPoint[],
            simT: number,
            trailMax: number,
            c: RGB,
            proj: (p: Vec3) => { x: number; y: number },
            pxm: number, // device px per meter — trail thickness is in meters
            thin: boolean,
        ) {
            ctx.lineCap = "round";
            let prev: { x: number; y: number } | null = null;
            for (let i = 0; i < arr.length; i++) {
                const p = arr[i];
                const age = simT - p.t;
                if (age > trailMax) {
                    prev = null;
                    continue;
                }
                const cur = proj(p);
                if (prev) {
                    const k = 1 - age / trailMax; // 1 = fresh, 0 = dying
                    const base = pxm * (thin ? 0.02 + 0.05 * k : 0.03 + 0.08 * k);
                    ctx.beginPath();
                    ctx.moveTo(prev.x, prev.y);
                    ctx.lineTo(cur.x, cur.y);
                    if (!thin) {
                        // wide ember glow
                        ctx.strokeStyle = `rgba(${c.r}, ${c.g}, ${c.b}, ${0.03 + 0.07 * k})`;
                        ctx.lineWidth = base * 2.4;
                        ctx.stroke();
                    }
                    // mid flame
                    ctx.strokeStyle = `rgba(${c.r}, ${c.g}, ${c.b}, ${0.08 + 0.3 * k})`;
                    ctx.lineWidth = base;
                    ctx.stroke();
                    // white-hot core
                    const kk = k * k;
                    ctx.strokeStyle = `rgba(${255 - (255 - c.r) * 0.25}, ${
                        255 - (255 - c.g) * 0.25
                    }, ${255 - (255 - c.b) * 0.25}, ${0.75 * kk})`;
                    ctx.lineWidth = base * 0.35;
                    ctx.stroke();
                }
                prev = cur;
            }
        }

        function drawFlame(
            ctx: CanvasRenderingContext2D,
            pt: { x: number; y: number; s?: number },
            c: RGB,
            pxm: number,
        ) {
            const flick = 0.85 + Math.random() * 0.4;
            const r = pxm * 0.13 * flick * (pt.s ?? 1);
            const g = ctx.createRadialGradient(pt.x, pt.y, 0, pt.x, pt.y, r);
            g.addColorStop(0, "rgba(255, 252, 240, 0.95)");
            g.addColorStop(0.35, `rgba(${c.r}, ${c.g}, ${c.b}, 0.8)`);
            g.addColorStop(1, `rgba(${c.r}, ${c.g}, ${c.b}, 0)`);
            ctx.fillStyle = g;
            ctx.beginPath();
            ctx.arc(pt.x, pt.y, r, 0, Math.PI * 2);
            ctx.fill();
        }
    }, []);

    // -----------------------------------------------------------------------
    // Dragging (both views)
    // -----------------------------------------------------------------------
    const dragRef = useRef<{ view: "front" | "top"; id: string } | null>(null);

    const hitTest = useCallback(
        (view: "front" | "top", canvas: HTMLCanvasElement, px: number, py: number) => {
            const w = canvas.width;
            const h = canvas.height;
            const pr = viewProjection(view, w, h);
            let best: { id: string; d: number } | null = null;
            for (const p of cfgRef.current) {
                const sx = pr.project({ x: p.x, y: 0, z: p.z }).x;
                const sy = pr.torsoY(p.z);
                const d = Math.hypot(px - sx, py - sy);
                const grab = view === "top" ? w * 0.045 : w * 0.06;
                if (d < grab && (!best || d < best.d)) best = { id: p.id, d };
            }
            return best?.id ?? null;
        },
        [],
    );

    const canvasPos = (canvas: HTMLCanvasElement, e: React.PointerEvent) => {
        const rect = canvas.getBoundingClientRect();
        return {
            x: ((e.clientX - rect.left) / rect.width) * canvas.width,
            y: ((e.clientY - rect.top) / rect.height) * canvas.height,
        };
    };

    const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
        const canvas = e.currentTarget;
        const view = canvas.dataset.view as "front" | "top";
        const { x, y } = canvasPos(canvas, e);
        const id = hitTest(view, canvas, x, y);
        if (id) {
            dragRef.current = { view, id };
            canvas.setPointerCapture(e.pointerId);
        }
    };

    const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
        const canvas = e.currentTarget;
        const view = canvas.dataset.view as "front" | "top";
        const drag = dragRef.current;
        if (!drag || drag.view !== view) return;
        const { x, y } = canvasPos(canvas, e);
        const cur = cfgRef.current.find((p) => p.id === drag.id);
        if (!cur) return;
        // Horizontal drag sets stage x, vertical drag sets depth.
        const { x: nx, z: nz } = viewProjection(
            view,
            canvas.width,
            canvas.height,
        ).unproject(x, y, cur.z);
        update(drag.id, {
            x: clamp(nx, -STAGE_W / 2, STAGE_W / 2),
            z: clamp(nz, 0.4, STAGE_D - 0.4),
        });
    };

    const onPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
        dragRef.current = null;
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
            e.currentTarget.releasePointerCapture(e.pointerId);
        }
    };

    // -----------------------------------------------------------------------
    // UI
    // -----------------------------------------------------------------------
    const beatDur = useMemo(() => 60 / bpm, [bpm]);

    return (
        <div className={styles.page}>
            <header className={styles.header}>
                <div className={styles.brand}>
                    <h1>FIREDECK</h1>
                    <p>fire choreography simulator · 2 staff + 1 hoop</p>
                </div>
                <div className={styles.transport}>
                    <button
                        type="button"
                        className={styles.playBtn}
                        onClick={() => setPlaying((v) => !v)}
                        aria-label={playing ? "Pause" : "Play"}
                    >
                        {playing ? "❚❚" : "▶"}
                    </button>
                    <span
                        className={`${styles.beatDot} ${playing ? "" : styles.beatPaused}`}
                        style={{ animationDuration: `${beatDur}s` }}
                        aria-hidden
                    />
                    <label className={styles.knob}>
                        <span>
                            TEMPO <b>{bpm} BPM</b>
                        </span>
                        <input
                            type="range"
                            min={40}
                            max={160}
                            value={bpm}
                            onChange={(e) => setBpm(Number(e.target.value))}
                        />
                    </label>
                    <label className={styles.knob}>
                        <span>
                            FIRE TAIL <b>{trailSec.toFixed(1)}s</b>
                        </span>
                        <input
                            type="range"
                            min={0.3}
                            max={3.5}
                            step={0.1}
                            value={trailSec}
                            onChange={(e) => setTrailSec(Number(e.target.value))}
                        />
                    </label>
                    <button type="button" className={styles.ghostBtn} onClick={resync}>
                        SYNC ALL
                    </button>
                </div>
            </header>

            <div className={styles.main}>
                <div className={styles.stageCol}>
                    <section className={`${styles.viewCard} ${styles.frontCard}`}>
                        <div className={styles.viewHead}>
                            <h2>FRONT · AUDIENCE VIEW</h2>
                            <span>drag a performer to move · up = upstage</span>
                        </div>
                        <div className={styles.canvasWrap}>
                            <canvas
                                ref={frontRef}
                                data-view="front"
                                onPointerDown={onPointerDown}
                                onPointerMove={onPointerMove}
                                onPointerUp={onPointerUp}
                                onPointerCancel={onPointerUp}
                            />
                        </div>
                    </section>

                    <section className={`${styles.viewCard} ${styles.topCard}`}>
                        <div className={styles.viewHead}>
                            <h2>TOP · FLOOR PLAN</h2>
                            <div className={styles.presets}>
                                {Object.keys(FORMATIONS).map((f) => (
                                    <button
                                        key={f}
                                        type="button"
                                        className={styles.ghostBtn}
                                        onClick={() => applyFormation(f)}
                                    >
                                        {f}
                                    </button>
                                ))}
                            </div>
                        </div>
                        <div className={styles.canvasWrap}>
                            <canvas
                                ref={topRef}
                                data-view="top"
                                onPointerDown={onPointerDown}
                                onPointerMove={onPointerMove}
                                onPointerUp={onPointerUp}
                                onPointerCancel={onPointerUp}
                            />
                        </div>
                    </section>
                </div>

                <aside className={styles.panel}>
                    {performers.map((p) => {
                        const moves = MOVES[p.prop];
                        const move = getMove(p.prop, p.move);
                        return (
                            <section
                                key={p.id}
                                className={styles.card}
                                style={{ "--pc": p.color } as React.CSSProperties}
                            >
                                <header className={styles.cardHead}>
                                    <span className={styles.swatch} />
                                    <h3>{p.label}</h3>
                                    <span className={styles.propTag}>
                                        {p.prop === "staff"
                                            ? "STAFF · 2 WICKS"
                                            : "HOOP · 3 WICKS"}
                                    </span>
                                </header>

                                <label className={styles.field}>
                                    <span>MOVE</span>
                                    <select
                                        value={p.move}
                                        onChange={(e) =>
                                            update(p.id, { move: e.target.value })
                                        }
                                    >
                                        {moves.map((m) => (
                                            <option key={m.id} value={m.id}>
                                                {m.name}
                                            </option>
                                        ))}
                                    </select>
                                </label>
                                <p className={styles.hint}>{move.hint}</p>

                                <div className={styles.row}>
                                    <div className={styles.field}>
                                        <span>SPEED</span>
                                        <div className={styles.seg}>
                                            {([0.5, 1, 2] as const).map((s) => (
                                                <button
                                                    key={s}
                                                    type="button"
                                                    className={
                                                        p.speed === s ? styles.segOn : ""
                                                    }
                                                    onClick={() =>
                                                        update(p.id, { speed: s })
                                                    }
                                                >
                                                    {s === 0.5 ? "½×" : `${s}×`}
                                                </button>
                                            ))}
                                        </div>
                                    </div>
                                    <div className={styles.field}>
                                        <span>DIRECTION</span>
                                        <div className={styles.seg}>
                                            <button
                                                type="button"
                                                className={p.dir === 1 ? styles.segOn : ""}
                                                onClick={() => update(p.id, { dir: 1 })}
                                            >
                                                CCW ↺
                                            </button>
                                            <button
                                                type="button"
                                                className={p.dir === -1 ? styles.segOn : ""}
                                                onClick={() => update(p.id, { dir: -1 })}
                                            >
                                                CW ↻
                                            </button>
                                        </div>
                                    </div>
                                </div>

                                <label className={styles.field}>
                                    <span>
                                        TIMING OFFSET{" "}
                                        <b>
                                            {p.phase === 0
                                                ? "on beat"
                                                : `+${p.phase} beat${p.phase === 1 ? "" : "s"}`}
                                        </b>
                                    </span>
                                    <input
                                        type="range"
                                        min={0}
                                        max={2}
                                        step={0.125}
                                        value={p.phase}
                                        onChange={(e) =>
                                            update(p.id, {
                                                phase: Number(e.target.value),
                                            })
                                        }
                                    />
                                </label>

                                <p className={styles.pos}>
                                    x {p.x >= 0 ? "+" : ""}
                                    {p.x.toFixed(1)}m · depth {p.z.toFixed(1)}m
                                </p>
                            </section>
                        );
                    })}

                    <p className={styles.footNote}>
                        All moves are measured in beats, so performers on the same
                        speed stay locked to the tempo. Use TIMING OFFSET to canon
                        or mirror a move, and pause to study a single pose.
                    </p>
                </aside>
            </div>
        </div>
    );
}
