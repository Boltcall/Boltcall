import * as React from "react"
import { ArrowRight, Menu, Pause, Play, X } from "lucide-react"

import "./pendulum-wipe-hero.css"

type Headline = readonly [string, string]
type WipeLink = { label: string; href: string }

type PendulumWipeHeroProps = {
  brand: string
  mark: string
  headline: string
  questions: readonly [Headline, ...Headline[]]
  answers: readonly [Headline, ...Headline[]]
  links: WipeLink[]
  tagline: string
  cta: WipeLink
  booking: WipeLink
}


// #region physics
// Angles are radians from straight down, positive = charm to the right.
// The cord (pivot to ring) and the charm (ring to its centre) form a damped
// double pendulum. Lengths are in rope units, so the feel does not change
// with the hero's size. The main mode's period is about 3 s, as measured in
// the reference; the charm's own wobble is about 0.6 s.
type Swing = { a1: number; w1: number; a2: number; w2: number }

export const SWING = {
  g: 4.6,
  l1: 1,
  l2: 0.08,
  m1: 1.5,
  m2: 1,
  /** Air drag on the rope: about 0.86 of the amplitude left per half swing. */
  c1: 0.2,
  /** Friction in the ring: the charm's wobble settles in under a second. */
  c2: 3,
  /** Stiffness of the hand while dragging (rad/s^2 per rad). */
  hand: 70,
  /** How far the charm may turn off the rope before the ring stops it. */
  lagMax: 1.05,
  stop: 900,
  dt: 1 / 240,
}

/** Accelerations of a free swing, plus an external torque on the rope. */
function swingAcc(s: Swing, torque: number): [number, number] {
  const { g, l1, l2, m1, m2, c1, c2 } = SWING
  const d = s.a1 - s.a2
  const den = 2 * m1 + m2 - m2 * Math.cos(2 * d)
  const acc1 =
    (-g * (2 * m1 + m2) * Math.sin(s.a1) -
      m2 * g * Math.sin(s.a1 - 2 * s.a2) -
      2 * Math.sin(d) * m2 * (s.w2 * s.w2 * l2 + s.w1 * s.w1 * l1 * Math.cos(d))) /
    (l1 * den)
  const acc2 =
    (2 * Math.sin(d) * (s.w1 * s.w1 * l1 * (m1 + m2) + g * (m1 + m2) * Math.cos(s.a1) + s.w2 * s.w2 * l2 * m2 * Math.cos(d))) /
    (l2 * den)
  return [acc1 - c1 * s.w1 + torque, acc2 - c2 * (s.w2 - s.w1)]
}

/** The charm alone, hanging from a ring that is being moved (a drag). */
function charmAcc(s: Swing, acc1: number): number {
  const { g, l1, l2, c2 } = SWING
  // Ring acceleration in y-up coordinates.
  const ax = l1 * (acc1 * Math.cos(s.a1) - s.w1 * s.w1 * Math.sin(s.a1))
  const ay = l1 * (acc1 * Math.sin(s.a1) + s.w1 * s.w1 * Math.cos(s.a1))
  return -((g + ay) * Math.sin(s.a2) + ax * Math.cos(s.a2)) / l2 - c2 * (s.w2 - s.w1)
}

/** One fixed step (semi-implicit Euler). Free unless a drag target is given. */
export function stepSwing(s: Swing, torque: number, dragTo: number | null): void {
  const dt = SWING.dt
  let acc1: number
  let acc2: number
  if (dragTo === null) {
    ;[acc1, acc2] = swingAcc(s, torque)
  } else {
    // The hand holds the rope on a stiff, critically damped spring.
    acc1 = SWING.hand * (dragTo - s.a1) - 2 * Math.sqrt(SWING.hand) * s.w1
    acc2 = charmAcc(s, acc1)
  }
  // The ring's eye stops the charm from turning more than about 60 degrees
  // off the rope: past that it meets a soft, lossy stop instead of spinning.
  const lag = s.a2 - s.a1
  const over = Math.abs(lag) - SWING.lagMax
  if (over > 0) acc2 -= Math.sign(lag) * (SWING.stop * over + 14 * Math.abs(s.w2 - s.w1))
  s.w1 += acc1 * dt
  s.w2 += acc2 * dt
  // Soft stops far past anything the hero needs, so a wild fling stays sane.
  const lim = 0.78
  if (s.a1 > lim && s.w1 > 0) s.w1 *= 0.9
  if (s.a1 < -lim && s.w1 < 0) s.w1 *= 0.9
  s.a1 += s.w1 * dt
  s.a2 += s.w2 * dt
}

/** Swing energy expressed as the amplitude (radians) it would reach. */
function amplitudeOf(s: Swing): number {
  const w0sq = SWING.g / (SWING.l1 + SWING.l2)
  const e = (s.w1 * s.w1) / (2 * w0sq) + (1 - Math.cos(s.a1))
  return Math.acos(Math.max(-1, 1 - e))
}

/** Pumping torque that steers the swing toward a target amplitude. */
export function pumpTorque(s: Swing, target: number): number {
  const err = target - amplitudeOf(s)
  const k = Math.max(-0.7, Math.min(0.9, 9 * err))
  return (k * s.w1) / (Math.abs(s.w1) + 0.25)
}
// #endregion physics

// #region wipe
// The wipe line runs through the pivot P at angle a. A point X is on the right
// of it when its own angle seen from P (from straight down) is larger than a.
type Pt = [number, number]

function angleFrom(p: Pt, x: Pt): number {
  return Math.atan2(x[0] - p[0], x[1] - p[1])
}

/** The part of a w x h box on the right of the line, as a polygon. */
export function rightOfLine(p: Pt, a: number, w: number, h: number): Pt[] {
  const c = Math.cos(a)
  const s = Math.sin(a)
  const f = (q: Pt) => (q[0] - p[0]) * c - (q[1] - p[1]) * s
  const box: Pt[] = [
    [0, 0],
    [w, 0],
    [w, h],
    [0, h],
  ]
  const out: Pt[] = []
  for (let i = 0; i < 4; i++) {
    const A = box[i]
    const B = box[(i + 1) % 4]
    const fa = f(A)
    const fb = f(B)
    if (fa >= 0) out.push(A)
    if ((fa >= 0) !== (fb >= 0)) {
      const t = fa / (fa - fb)
      out.push([A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t])
    }
  }
  return out
}

export function advanceHeadline(
  cycle: { index: number; shown: boolean },
  fullyVisible: boolean,
  fullyHidden: boolean,
  count: number,
): boolean {
  if (fullyVisible) cycle.shown = true
  if (!fullyHidden || !cycle.shown || count < 2) return false

  cycle.index = (cycle.index + 1) % count
  cycle.shown = false
  return true
}

function geometry(w: number, h: number, paused = false) {
  const pivotHeight = Math.max(h * 0.55, w * 0.62)
  const p: Pt = [paused ? w * 0.23 : w / 2, -pivotHeight]
  const L = h * 0.56 + pivotHeight
  const amplitude = Math.asin(Math.min(0.52, w * 0.44 / L))
  const charm = Math.max(44, Math.min(72, h * 0.11, w * 0.17))
  return { L, p, charm, amplitude }
}

export default function PendulumWipeHero({
  brand,
  mark,
  headline,
  questions,
  answers,
  links,
  tagline,
  cta,
  booking,
}: PendulumWipeHeroProps) {
  const [paused, setPaused] = React.useState(() => window.matchMedia("(prefers-reduced-motion: reduce)").matches)
  const rootRef = React.useRef<HTMLDivElement>(null)
  const faceRRef = React.useRef<HTMLDivElement>(null)
  const questionHeadRef = React.useRef<HTMLDivElement>(null)
  const answerHeadRef = React.useRef<HTMLDivElement>(null)
  const shadeRef = React.useRef<HTMLDivElement>(null)
  const ropeRef = React.useRef<SVGLineElement>(null)
  const ropeShRef = React.useRef<SVGLineElement>(null)
  const ropeHiRef = React.useRef<SVGLineElement>(null)
  const boxRef = React.useRef<HTMLDivElement>(null)
  const charmRef = React.useRef<HTMLButtonElement>(null)
  const menuRef = React.useRef<HTMLDialogElement>(null)
  const suppressClick = React.useRef(false)
  const live = React.useRef({
    s: { a1: 0, w1: 0, a2: 0, w2: 0 },
    w: 0,
    h: 0,
    amplitude: 0,
    lastUser: -Infinity,
    hover: null as null | [number, number, number],
    drag: null as null | { id: number; to: number; hist: [number, number][]; moved: number; x0: number; y0: number },
  })

  React.useEffect(() => {
    const preference = window.matchMedia("(prefers-reduced-motion: reduce)")
    const update = () => setPaused(preference.matches)
    preference.addEventListener("change", update)
    return () => preference.removeEventListener("change", update)
  }, [])

  React.useLayoutEffect(() => {
    const el = rootRef.current!
    const st = live.current
    const s = st.s
    st.drag = null
    st.hover = null
    st.lastUser = -Infinity
    let raf = 0
    const start = performance.now()
    let last = start
    let accumulated = 0
    let visible = true
    const heads = [questionHeadRef.current!, answerHeadRef.current!].map((head, index) => {
      const slides = Array.from(head.children) as HTMLElement[]
      return {
        head,
        slides,
        lines: Array.from(head.querySelectorAll("span")),
        cycle: { index: Math.max(0, slides.findIndex((slide) => slide.hasAttribute("data-active"))), shown: false },
        problem: index === 0,
        minAngle: -Infinity,
        maxAngle: Infinity,
      }
    })

    const draw = (t: number) => {
      const { w, h } = st
      if (!w || !h) return
      const { L, p, charm: cs } = geometry(w, h, paused)
      const a = paused ? 0 : s.a1
      const rl = L * (paused ? 1 : dropIn(t))
      const rx = p[0] + rl * Math.sin(a)
      const ry = p[1] + rl * Math.cos(a)
      const poly = paused ? [] : rightOfLine(p, a, w, h)
      const fr = faceRRef.current
      if (fr) {
        fr.style.clipPath = poly.length
          ? "polygon(" + poly.map((q) => q[0].toFixed(2) + "px " + q[1].toFixed(2) + "px").join(",") + ")"
          : "polygon(0 0,0 0,0 0)"
      }
      if (!paused) {
        for (const { slides, cycle, problem, minAngle, maxAngle } of heads) {
          const fullyLeft = a < minAngle
          const fullyRight = a > maxAngle
          const previous = cycle.index
          if (advanceHeadline(cycle, problem ? fullyLeft : fullyRight, problem ? fullyRight : fullyLeft, slides.length)) {
            slides[previous].removeAttribute("data-active")
            slides[cycle.index].setAttribute("data-active", "")
          }
        }
      }
      const sh = shadeRef.current
      if (sh && !paused) {
        sh.style.height = (L + h * 2).toFixed(0) + "px"
        sh.style.transform =
          "translate(" + p[0].toFixed(2) + "px," + p[1].toFixed(2) + "px) rotate(" + (-a).toFixed(5) + "rad) translateX(-100%)"
      }
      const rope = ropeRef.current
      const ropeSh = ropeShRef.current
      const ropeHi = ropeHiRef.current
      if (rope && ropeSh && ropeHi) {
        // The sheen sits on the lit (upper-left) side of the cord, so it still
        // reads on the black face.
        const hx = -0.7 * Math.cos(a)
        const hy = 0.7 * Math.sin(a)
        for (const [ln, dx, dy] of [
          [rope, 0, 0],
          [ropeSh, 7, 11],
          [ropeHi, hx, hy],
        ] as [SVGLineElement, number, number][]) {
          ln.setAttribute("x1", (p[0] + dx).toFixed(2))
          ln.setAttribute("y1", (p[1] + dy).toFixed(2))
          ln.setAttribute("x2", (rx + dx).toFixed(2))
          ln.setAttribute("y2", (ry + dy).toFixed(2))
        }
      }
      const box = boxRef.current
      const ch = charmRef.current
      if (box && ch) {
        box.style.transform = "translate(" + (rx - cs / 2).toFixed(2) + "px," + (ry - cs * 0.012).toFixed(2) + "px)"
        ch.style.transform = "rotate(" + (paused ? 0 : -s.a2).toFixed(5) + "rad)"
      }
    }

    const measure = () => {
      st.w = el.clientWidth
      st.h = el.clientHeight
      const { charm, amplitude: defaultAmplitude, p } = geometry(st.w, st.h)
      const root = el.getBoundingClientRect()
      let amplitude = defaultAmplitude
      for (const item of heads) {
        // Include both lines of every variant in the concealment sweep.
        const angles = item.lines.flatMap((line) => {
          const text = line.getBoundingClientRect()
          const left = text.left - root.left - 3
          const right = text.right - root.left + 3
          const top = text.top - root.top - 3
          const bottom = text.bottom - root.top + 3
          return [
            angleFrom(p, [left, top]), angleFrom(p, [right, top]),
            angleFrom(p, [left, bottom]), angleFrom(p, [right, bottom]),
          ]
        })
        item.minAngle = Math.min(...angles)
        item.maxAngle = Math.max(...angles)
        // Leave enough travel past the text to absorb idle damping.
        amplitude = Math.max(amplitude, -item.minAngle + 0.028, item.maxAngle + 0.028)
      }
      if (st.amplitude !== amplitude) {
        Object.assign(s, { a1: -amplitude, w1: 0, a2: -amplitude, w2: 0 })
        st.amplitude = amplitude
      }
      el.style.setProperty("--pwh-charm", charm + "px")
      draw((performance.now() - start) / 1000)
    }

    const frameTick = (now: number) => {
      raf = requestAnimationFrame(frameTick)
      const delta = Math.min(0.05, (now - last) / 1000)
      last = now
      if (!visible || menuRef.current?.open) return
      const t = (now - start) / 1000
      const idle = !st.drag && now - st.lastUser > 2300
      const torque = idle ? pumpTorque(s, st.amplitude) : 0
      accumulated += delta
      while (accumulated >= SWING.dt) {
        stepSwing(s, torque, st.drag?.to ?? null)
        accumulated -= SWING.dt
      }
      draw(t)
    }

    st.amplitude = 0
    measure()
    const resize = new ResizeObserver(measure)
    resize.observe(el)
    for (const { head } of heads) resize.observe(head)
    const intersection = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting
    })
    if (!paused) {
      intersection.observe(el)
      raf = requestAnimationFrame(frameTick)
    }
    return () => {
      resize.disconnect()
      intersection.disconnect()
      cancelAnimationFrame(raf)
    }
  }, [paused])

  const local = (e: { clientX: number; clientY: number }): Pt => {
    const r = rootRef.current!.getBoundingClientRect()
    return [e.clientX - r.left, e.clientY - r.top]
  }

  const kick = (dir: number, amount: number) => {
    const st = live.current
    st.s.w1 = Math.max(-2, Math.min(2, st.s.w1 + dir * amount))
    st.lastUser = performance.now()
  }
  const tugDir = () => {
    const s = live.current.s
    return s.w1 !== 0 ? Math.sign(s.w1) : -Math.sign(s.a1 || 1)
  }

  const onCharmDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    const st = live.current
    if (paused || !st.w || !e.isPrimary || e.button !== 0) return
    e.currentTarget.setPointerCapture(e.pointerId)
    const { p } = geometry(st.w, st.h)
    const q = local(e)
    const a = angleFrom(p, q)
    st.drag = { id: e.pointerId, to: Math.max(-0.77, Math.min(0.77, a)), hist: [[performance.now(), a]], moved: 0, x0: q[0], y0: q[1] }
    st.lastUser = performance.now()
  }
  const onCharmMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const st = live.current
    const d = st.drag
    if (!d || d.id !== e.pointerId) return
    const { p } = geometry(st.w, st.h)
    const q = local(e)
    const a = Math.max(-0.77, Math.min(0.77, angleFrom(p, q)))
    d.to = a
    d.moved = Math.max(d.moved, Math.hypot(q[0] - d.x0, q[1] - d.y0))
    const now = performance.now()
    d.hist.push([now, a])
    while (d.hist.length > 2 && now - d.hist[0][0] > 90) d.hist.shift()
    st.lastUser = now
  }
  const onCharmUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    const st = live.current
    const d = st.drag
    if (!d || d.id !== e.pointerId) return
    st.drag = null
    st.lastUser = performance.now()
    // Pointer taps also fire the button's native click.
    if (d.moved < 6) return
    suppressClick.current = true
    const h0 = d.hist[0]
    const h1 = d.hist[d.hist.length - 1]
    const dt = (h1[0] - h0[0]) / 1000
    if (dt > 0.008) st.s.w1 = Math.max(-3.2, Math.min(3.2, (h1[1] - h0[1]) / dt))
  }

  // Brushing the cord or charm with the mouse nudges it along.
  const onRootMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = live.current
    if (paused || st.drag || e.pointerType !== "mouse" || !st.w) return
    const { L, p } = geometry(st.w, st.h)
    const q = local(e)
    const prev = st.hover
    const now = performance.now()
    st.hover = [q[0], q[1], now]
    if (!prev || now - prev[2] > 80) return
    const a = st.s.a1
    const c = Math.cos(a)
    const s = Math.sin(a)
    const along = (q[0] - p[0]) * s + (q[1] - p[1]) * c
    const across = (q[0] - p[0]) * c - (q[1] - p[1]) * s
    if (along < 0 || along > L * 1.08 || Math.abs(across) > 26) return
    const mv = (q[0] - prev[0]) * c - (q[1] - prev[1]) * s
    st.s.w1 += Math.max(-0.12, Math.min(0.12, (mv / L) * 1.6))
    st.lastUser = now
  }

  const onCharmKey = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      e.preventDefault()
      kick(e.key === "ArrowLeft" ? -1 : 1, 0.6)
    }
  }

  const onCharmClick = (event: React.MouseEvent<HTMLButtonElement>) => {
    if (event.detail === 0 || !suppressClick.current) kick(tugDir(), 0.75)
    suppressClick.current = false
  }

  const renderFace = (copy: readonly Headline[], problem: boolean) => (
    <div ref={problem ? faceRRef : undefined} className={"pwh-face " + (problem ? "pwh-problem" : "pwh-answer")} aria-hidden="true">
      <div ref={problem ? questionHeadRef : answerHeadRef} className="pwh-head">
        {copy.map(([first, second], index) => (
          <p key={first + second} className="pwh-copy" data-active={index === 0 ? "" : undefined}>
            <span>{first}</span>
            <span>{second}</span>
          </p>
        ))}
      </div>
    </div>
  )

  return (
    <div ref={rootRef} className="pwh-root" data-paused={paused} onPointerMove={onRootMove}>
      <h1 className="sr-only">{headline}</h1>
      {renderFace(answers, false)}
      <div ref={shadeRef} className="pwh-shade" hidden={paused} />
      {renderFace(questions, true)}

      <header className="pwh-bar">
        <a href="/" className="pwh-brand">
          <img src={mark} alt="" width={30} height={32} />
          {brand}
        </a>
        <nav className="pwh-nav" aria-label="Primary">
          {links.map(({ href, label }) => <a key={href} href={href}>{label}</a>)}
        </nav>
        <a className="pwh-book" href={booking.href}>{booking.label}<ArrowRight aria-hidden="true" /></a>
        <button className="pwh-icon pwh-menu" type="button" aria-label="Open menu" aria-haspopup="dialog" onClick={() => menuRef.current?.showModal()}>
          <Menu aria-hidden="true" />
        </button>
      </header>

      <svg className="pwh-rope" aria-hidden="true">
        <line ref={ropeShRef} stroke="rgba(0,0,0,.23)" strokeWidth={3} strokeLinecap="round" />
        <line ref={ropeRef} stroke="#9ab6f8" strokeWidth={2} strokeLinecap="round" />
        <line ref={ropeHiRef} stroke="rgba(255,255,255,.44)" strokeWidth={0.8} strokeLinecap="round" />
      </svg>
      <div ref={boxRef} className="pwh-charmbox">
        <button
          ref={charmRef}
          type="button"
          className="pwh-charm"
          aria-label="Swing the Boltcall charm"
          disabled={paused}
          onPointerDown={(event) => {
            suppressClick.current = false
            onCharmDown(event)
          }}
          onPointerMove={onCharmMove}
          onPointerUp={onCharmUp}
          onLostPointerCapture={(event) => {
            if (live.current.drag?.id === event.pointerId) live.current.drag = null
          }}
          onKeyDown={onCharmKey}
          onClick={onCharmClick}
        >
          <span className="pwh-charm-ring" />
          <span className="pwh-charm-body">
            <img src={mark} alt="" width={48} height={52} draggable={false} />
          </span>
        </button>
      </div>

      <div className="pwh-foot">
        <p>{tagline}</p>
        <a className="pwh-cta" href={cta.href}>{cta.label}<ArrowRight aria-hidden="true" /></a>
      </div>
      <button className="pwh-icon pwh-motion" type="button" aria-label={paused ? "Play animation" : "Pause animation"} onClick={() => setPaused(!paused)}>
        {paused ? <Play aria-hidden="true" /> : <Pause aria-hidden="true" />}
      </button>

      <dialog ref={menuRef} className="pwh-sheet" aria-label="Navigation menu">
        <form method="dialog">
          <button className="pwh-icon" type="submit" aria-label="Close menu" autoFocus><X aria-hidden="true" /></button>
        </form>
        <nav aria-label="Primary">
          {links.map(({ href, label }) => <a key={href} href={href}>{label}</a>)}
          <a href={booking.href}>{booking.label}</a>
        </nav>
      </dialog>
    </div>
  )
}

// Drop-in: the cord pays out from 55% to full length with a springy landing.
function dropIn(t: number) {
  const u = Math.max(0, t - 0.15)
  if (u <= 0) return 0.55
  const k = 1 - Math.exp(-5.2 * u) * Math.cos(7.5 * u)
  return 0.55 + 0.45 * Math.min(1.04, k)
}
