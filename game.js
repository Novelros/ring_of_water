'use strict';

const WORLD = { width: 560, height: 600 };
const BOUNDS = { left: 35, right: 525, top: 48, bottom: 548, taper: 44 };
const FIXED_STEP = 1 / 120;
const RING_SEGMENTS = 16;
const RING_COLORS = ['#c83c47', '#287f9c', '#d4ac2d', '#3e9459', '#b73b50', '#244f82', '#d4ac2d', '#3e9459', '#c83c47', '#287f9c'];
const PEGS = [
  { x: 274, top: 250, bottom: 368, radius: 1.5, baseLift: 0 },
  { x: 390, top: 188, bottom: 311, radius: 1.5, baseLift: 0 }
];
const RAMPS = [
  { ax: 59, ay: 438, bx: 179, by: 518, radius: 4 },
  { ax: 196, ay: 517, bx: 496, by: 432, radius: 4 }
];

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const cross = (ax, ay, bx, by) => ax * by - ay * bx;
const dot = (ax, ay, bx, by) => ax * bx + ay * by;

function traceTank(ctx) {
  ctx.beginPath();
  ctx.moveTo(20, 20);
  ctx.lineTo(540, 20);
  ctx.lineTo(490, 570);
  ctx.quadraticCurveTo(280, 586, 70, 570);
  ctx.closePath();
}

function closestPointOnSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const lengthSquared = dx * dx + dy * dy;
  const t = lengthSquared ? clamp(((px - ax) * dx + (py - ay) * dy) / lengthSquared, 0, 1) : 0;
  return { x: ax + dx * t, y: ay + dy * t };
}

function closestPointsBetweenSegments(a, b, c, d) {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const cdx = d.x - c.x;
  const cdy = d.y - c.y;
  const acx = a.x - c.x;
  const acy = a.y - c.y;
  const abLength = dot(abx, aby, abx, aby);
  const cdLength = dot(cdx, cdy, cdx, cdy);
  const f = dot(cdx, cdy, acx, acy);
  const projection = dot(abx, aby, acx, acy);
  const bDot = dot(abx, aby, cdx, cdy);
  const denominator = abLength * cdLength - bDot * bDot;
  let s = denominator ? clamp((bDot * f - projection * cdLength) / denominator, 0, 1) : 0;
  let t = cdLength ? (bDot * s + f) / cdLength : 0;

  if (t < 0) {
    t = 0;
    s = abLength ? clamp(-projection / abLength, 0, 1) : 0;
  } else if (t > 1) {
    t = 1;
    s = abLength ? clamp((bDot - projection) / abLength, 0, 1) : 0;
  }

  return {
    first: { x: a.x + abx * s, y: a.y + aby * s },
    second: { x: c.x + cdx * t, y: c.y + cdy * t }
  };
}

class Ring {
  constructor(x, y, angle, color, phase) {
    this.x = x;
    this.y = y;
    this.angle = angle;
    this.vx = 0;
    this.vy = 0;
    this.omega = 0;
    this.rx = 15;
    this.ry = 17;
    this.tube = 2.7;
    this.mass = 1;
    this.invMass = 1;
    this.inertia = 0.5 * this.mass * (this.rx * this.rx + this.ry * this.ry);
    this.invInertia = 1 / this.inertia;
    this.color = color;
    this.phase = phase;
    this.mounted = false;
    this.stackSize = 1;
  }

  vertices() {
    const points = [];
    const cosine = Math.cos(this.angle);
    const sine = Math.sin(this.angle);

    for (let i = 0; i < RING_SEGMENTS; i += 1) {
      const theta = (i / RING_SEGMENTS) * Math.PI * 2;
      const localX = Math.cos(theta) * this.rx;
      const localY = Math.sin(theta) * this.ry;
      points.push({
        x: this.x + localX * cosine - localY * sine,
        y: this.y + localX * sine + localY * cosine
      });
    }

    return points;
  }

}

class PumpAudio {
  constructor() {
    this.context = null;
    this.channels = [];
  }

  ensure() {
    if (this.context) {
      if (this.context.state === 'suspended') this.context.resume();
      return;
    }
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext) return;
    this.context = new AudioContext();
    const buffer = this.context.createBuffer(1, this.context.sampleRate * 2, this.context.sampleRate);
    const samples = buffer.getChannelData(0);
    let previous = 0;
    for (let i = 0; i < samples.length; i += 1) {
      previous = (previous + (Math.random() * 2 - 1) * 0.035) / 1.035;
      samples[i] = previous * 2.4;
    }

    for (let side = 0; side < 1; side += 1) {
      const source = this.context.createBufferSource();
      const filter = this.context.createBiquadFilter();
      const gain = this.context.createGain();
      const panner = this.context.createStereoPanner();
      source.buffer = buffer;
      source.loop = true;
      filter.type = 'lowpass';
      filter.frequency.value = 320;
      filter.Q.value = 0.7;
      gain.gain.value = 0;
      panner.pan.value = 0;
      source.connect(filter);
      filter.connect(gain);
      gain.connect(panner);
      panner.connect(this.context.destination);
      source.start();
      this.channels.push({ source, filter, gain });
    }
  }

  set(side, pressure) {
    const channel = this.channels[side];
    if (!channel) return;
    if (Math.abs((channel.pressure ?? -1) - pressure) < 0.02) return;
    channel.pressure = pressure;
    const now = this.context.currentTime;
    channel.gain.gain.setTargetAtTime(pressure * 0.16, now, 0.055);
    channel.filter.frequency.setTargetAtTime(260 + pressure * 720, now, 0.07);
    channel.source.playbackRate.setTargetAtTime(0.72 + pressure * 0.36, now, 0.08);
  }

  silence() {
    if (!this.context) return;
    const now = this.context.currentTime;
    this.channels.forEach((channel) => channel.gain.gain.setTargetAtTime(0, now, 0.04));
  }
}

class WaterRingGame {
  constructor() {
    this.canvas = document.querySelector('#canvas');
    this.context = this.canvas.getContext('2d');
    this.timerElement = document.querySelector('#timer');
    this.scoreElement = document.querySelector('#score');
    this.pauseButton = document.querySelector('#pause');
    this.pauseSymbol = document.querySelector('#pause-symbol');
    this.pausedShade = document.querySelector('#paused-shade');
    this.announcer = document.querySelector('#announcer');
    this.audio = new PumpAudio();
    this.pumpButtons = [document.querySelector('#pump-right')];
    this.inputs = [new Set()];
    this.pumps = [
      { x: 175, y: 546, directionX: 0.12, directionY: -1, pressure: 0, emission: 0 }
    ];
    this.state = 'playing';
    this.elapsed = 0;
    this.visualTime = 0;
    this.lastTime = performance.now();
    this.accumulator = 0;
    this.score = 0;
    this.winHold = 0;
    this.lastDisplayedSecond = -1;
    this.particles = [];
    this.ambientBubbles = Array.from({ length: 9 }, (_, index) => ({
      x: 35 + Math.random() * 410,
      y: 60 + Math.random() * 475,
      radius: 1 + Math.random() * 2.2,
      speed: 4 + Math.random() * 9,
      phase: index * 0.73
    }));

    this.tankMarks = Array.from({ length: 42 }, () => ({
      x: 35 + Math.random() * 410,
      y: 60 + Math.random() * 470,
      radius: 0.3 + Math.random() * 0.8
    }));

    this.resetRings();
    this.controls = new GameControls(this);
    this.resize();
    this.updateTimer();
    this.updatePauseButton();
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(this.canvas);
    requestAnimationFrame((time) => this.frame(time));
  }

  resetRings() {
    const positions = [
      [112, 135, -0.45],
      [195, 105, 0.62],
      [285, 140, -0.76],
      [372, 112, 0.73],
      [145, 225, -0.32],
      [240, 205, 0.45],
      [410, 235, 0.2],
      [112, 330, -0.4],
      [225, 320, 0.6],
      [410, 350, -0.2]
    ];
    this.rings = positions.map(([x, y, angle], index) => new Ring(x, y, angle, RING_COLORS[index], index * 1.37));
  }

  activate(side, token) {
    if (this.state !== 'playing') return;
    this.audio.ensure();
    this.inputs[side].add(token);
  }

  deactivate(side, token) {
    this.inputs[side].delete(token);
  }

  clearInputs() {
    this.inputs.forEach((inputs) => inputs.clear());
    this.pumpButtons.forEach((button) => button.classList.remove('is-active'));
  }

  start() {
    this.resetRings();
    this.clearInputs();
    this.audio.silence();
    this.pumps.forEach((pump) => {
      pump.pressure = 0;
      pump.emission = 0;
    });
    this.particles = [];
    this.elapsed = 0;
    this.accumulator = 0;
    this.score = 0;
    this.winHold = 0;
    this.lastDisplayedSecond = -1;
    this.state = 'playing';
    this.scoreElement.textContent = `0/${this.rings.length}`;
    this.updateTimer();
    this.updatePauseButton();
    this.announcer.textContent = 'Новая игра';
    this.canvas.focus({ preventScroll: true });
  }

  togglePause() {
    if (this.state === 'won') {
      this.start();
      return;
    }
    this.state = this.state === 'playing' ? 'paused' : 'playing';
    this.clearInputs();
    this.audio.silence();
    this.accumulator = 0;
    this.updatePauseButton();
    this.announcer.textContent = this.state === 'paused' ? 'Пауза' : 'Игра продолжена';
    if (this.state === 'playing') this.canvas.focus({ preventScroll: true });
  }

  updatePauseButton() {
    const mode = this.state;
    this.pauseButton.dataset.mode = mode;
    this.pauseSymbol.textContent = mode === 'playing' ? 'Ⅱ' : mode === 'paused' ? '▶' : '↻';
    this.pausedShade.hidden = mode !== 'paused';
  }

  finish() {
    this.state = 'won';
    this.clearInputs();
    this.audio.silence();
    this.updatePauseButton();
    this.announcer.textContent = `Победа. Время ${this.formatTime(this.elapsed)}`;
  }

  resize() {
    const bounds = this.canvas.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(bounds.width * ratio);
    this.canvas.height = Math.round(bounds.height * ratio);
  }

  frame(time) {
    const frameTime = Math.min((time - this.lastTime) / 1000, 0.05);
    this.lastTime = time;

    if (this.state === 'playing') {
      this.visualTime += frameTime;
      this.accumulator += frameTime;
      while (this.accumulator >= FIXED_STEP && this.state === 'playing') {
        this.step(FIXED_STEP);
        this.accumulator -= FIXED_STEP;
      }
      this.updateTimer();
      this.updateAmbientBubbles(frameTime);
    }

    this.render();
    requestAnimationFrame((nextTime) => this.frame(nextTime));
  }

  step(dt) {
    this.elapsed += dt;
    this.updatePumps(dt);

    for (const ring of this.rings) {
      let accelerationX = 0;
      let accelerationY = 120;

      this.pumps.forEach((pump, side) => {
        if (pump.pressure < 0.01) return;
        const height = pump.y - ring.y;
        if (height < -25 || height > 535) return;
        const length = Math.sqrt(pump.directionX * pump.directionX + pump.directionY * pump.directionY);
        const directionX = pump.directionX / length;
        const directionY = pump.directionY / length;
        const streamX = pump.x + directionX * height;
        const width = 23 + Math.max(0, height) * 0.16;
        const lateral = ring.x - streamX;
        const jet = Math.exp(-1.7 * (lateral / width) ** 2);
        const sideReach = 1 - ring.x / WORLD.width;
        const wake = 0.22 + 0.08 * sideReach;
        const verticalReach = clamp(1 - height / 420, 0, 1);
        const surfaceDistance = ring.y - BOUNDS.top;
        const surfaceFade = clamp(surfaceDistance / 75, 0, 1);
        const ceilingFlow = clamp(1 - surfaceDistance / 200, 0, 1) * pump.pressure;
        const rightTurn = clamp((ring.x - 430) / 75, 0, 1);
        const rightSide = clamp((ring.x - 350) / 70, 0, 1);
        const rightDescent = clamp((ring.x - 400) / 70, 0, 1) * clamp(1 - surfaceDistance / 420, 0, 1) * pump.pressure;
        const bottomFlow = clamp((ring.y - 430) / 90, 0, 1) * pump.pressure;
        const jetForce = 2425 * pump.pressure * jet * verticalReach;
        const wakeForce = 2425 * pump.pressure * wake * verticalReach;
        const influence = Math.max(jet, wake) * verticalReach;
        const turbulence = Math.sin(this.elapsed * 9 + ring.phase + height * 0.018) * 85 * influence * pump.pressure;
        const circulation = ring.x > 300 ? (ring.y > 420 ? -0.55 : 0.08) : directionX;
        accelerationX += directionX * jetForce + circulation * wakeForce + turbulence;
        const mountedLift = ring.mounted ? 0.25 : 1;
        accelerationY += directionY * (jetForce + wakeForce * (1 - rightSide)) * surfaceFade * mountedLift;
        if (ring.mounted) {
          const weight = Math.pow(ring.stackSize, 1.5);
          accelerationY -= 300 * pump.pressure / weight;
          accelerationX -= 40 * pump.pressure / weight;
        }
        accelerationX += ceilingFlow * (260 - 430 * rightTurn);
        accelerationY += ceilingFlow * 180 * rightTurn + rightDescent * 240;
        accelerationX -= bottomFlow * 170 * clamp((ring.x - 120) / 200, 0, 1);
        ring.omega += (ceilingFlow * (rightTurn > 0.5 ? -1 : 1) + turbulence * 0.007 + 0.8) * influence * pump.pressure * dt;
      });

      ring.vx += accelerationX * dt;
      ring.vy += accelerationY * dt;
      const speed = Math.sqrt(ring.vx * ring.vx + ring.vy * ring.vy);
      const drag = Math.exp(-(1.1 + speed * 0.0016) * dt);
      ring.vx *= drag;
      ring.vy *= drag;
      ring.omega *= Math.exp(-1.45 * dt);
      const limitedSpeed = Math.sqrt(ring.vx * ring.vx + ring.vy * ring.vy);
      if (limitedSpeed > 380) {
        ring.vx *= 380 / limitedSpeed;
        ring.vy *= 380 / limitedSpeed;
      }
      ring.omega = clamp(ring.omega, -7, 7);
      ring.x += ring.vx * dt;
      ring.y += ring.vy * dt;
      ring.angle += ring.omega * dt;
    }

    for (let iteration = 0; iteration < 3; iteration += 1) {
      const vertices = this.rings.map((ring) => ring.vertices());
      this.solveBoundaries(vertices);
      this.solvePegs(vertices);
      this.solveRamps(vertices);
      this.solveRingCollisions(vertices);
    }

    this.updateParticles(dt);
    this.updateScore(dt);
  }

  updatePumps(dt) {
    this.pumps.forEach((pump, side) => {
      const active = this.inputs[side].size > 0;
      if (active && pump.pressure === 0) pump.pressure = 0.25;
      pump.pressure = clamp(pump.pressure + dt * (active ? 2.4 : -1.1), 0, 1);
      this.audio.set(side, pump.pressure);
      this.pumpButtons[side].classList.toggle('is-active', active);
      pump.emission += pump.pressure * 29 * dt;

      while (pump.emission >= 1) {
        pump.emission -= 1;
        const spread = (Math.random() - 0.5) * 23;
        this.particles.push({
          x: pump.x + spread * 0.35,
          y: pump.y - 8,
          vx: pump.directionX * (65 + Math.random() * 70) + spread,
          vy: -155 - Math.random() * 150 * pump.pressure,
          radius: 1.4 + Math.random() * 3,
          life: 0.65 + Math.random() * 0.75
        });
      }
    });
  }

  updateParticles(dt) {
    for (const particle of this.particles) {
      particle.life -= dt;
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      particle.vx *= Math.exp(-1.5 * dt);
      particle.vy *= Math.exp(-0.65 * dt);
    }
    this.particles = this.particles.filter((particle) => particle.life > 0 && particle.y > BOUNDS.top);
  }

  updateAmbientBubbles(dt) {
    for (const bubble of this.ambientBubbles) {
      bubble.y -= bubble.speed * dt;
      if (bubble.y < BOUNDS.top + 5) bubble.y = BOUNDS.bottom - 10;
    }
  }

  solveBoundaries(vertices) {
    this.rings.forEach((ring, ringIndex) => {
      for (const point of vertices[ringIndex]) {
        const depth = clamp((point.y - BOUNDS.top) / (BOUNDS.bottom - BOUNDS.top), 0, 1);
        const left = BOUNDS.left + BOUNDS.taper * depth;
        const right = BOUNDS.right - BOUNDS.taper * depth;
        if (point.x - ring.tube < left) {
          this.resolveContact(ring, null, point, point, 1, 0, left - point.x + ring.tube, 0.1);
        }
        if (point.x + ring.tube > right) {
          this.resolveContact(ring, null, point, point, -1, 0, point.x + ring.tube - right, 0.1);
        }
        if (point.y - ring.tube < BOUNDS.top) {
          this.resolveContact(ring, null, point, point, 0, 1, BOUNDS.top - point.y + ring.tube, 0.08);
        }
        const floorCurve = 10 * (1 - ((point.x - WORLD.width / 2) / (WORLD.width / 2)) ** 2);
        const floor = BOUNDS.bottom + floorCurve;
        if (point.y + ring.tube > floor) {
          const slope = (WORLD.width / 2 - point.x) / 2880;
          const normalLength = Math.sqrt(slope * slope + 1);
          this.resolveContact(ring, null, point, point, slope / normalLength, -1 / normalLength, point.y + ring.tube - floor, 0.08);
        }
      }
    });
  }

  solvePegs(vertices) {
    this.rings.forEach((ring, ringIndex) => {
      for (const peg of PEGS) {
        const holeHalfWidth = Math.sqrt((ring.rx * Math.cos(ring.angle)) ** 2 + (ring.ry * Math.sin(ring.angle)) ** 2) - ring.tube;
        const nearTip = ring.y > peg.top - 22 && ring.y < peg.top + 14 && Math.abs(ring.x - peg.x) < holeHalfWidth + 6;
        if (nearTip) {
          ring.x += (peg.x - ring.x) * 0.06;
          ring.omega *= 0.9;
        }
        const shaftAligned = ring.y >= peg.top - 2 && ring.y < peg.bottom - ring.tube * 2 && Math.abs(ring.x - peg.x) < holeHalfWidth * 0.8;
        const entering = ring.y < peg.top && ring.vy > -40 && Math.abs(ring.x - peg.x) < holeHalfWidth - peg.radius;

        for (const point of vertices[ringIndex]) {
          const centralArc = Math.abs(point.x - ring.x) < holeHalfWidth * 0.55;
          if ((shaftAligned || entering) && centralArc) continue;
          const closest = closestPointOnSegment(point.x, point.y, peg.x, peg.top, peg.x, peg.bottom);
          let dx = point.x - closest.x;
          let dy = point.y - closest.y;
          let distance = Math.sqrt(dx * dx + dy * dy);
          const minimumDistance = ring.tube + peg.radius;
          if (distance >= minimumDistance) continue;
          if (distance < 0.0001) {
            dx = ring.x - peg.x || 1;
            dy = 0;
            distance = Math.sqrt(dx * dx + dy * dy);
          }
          this.resolveContact(
            ring,
            null,
            point,
            closest,
            dx / distance,
            dy / distance,
            minimumDistance - distance,
            0.06
          );
        }
        for (const point of vertices[ringIndex]) {
          const closest = closestPointOnSegment(point.x, point.y, peg.x - 20, peg.bottom + 2, peg.x + 20, peg.bottom + 2);
          let dx = point.x - closest.x;
          let dy = point.y - closest.y;
          let distance = Math.sqrt(dx * dx + dy * dy);
          const minimumDistance = ring.tube + 2;
          if (distance >= minimumDistance) continue;
          if (distance < 0.0001) {
            dx = 0;
            dy = -1;
            distance = 1;
          }
          this.resolveContact(
            ring,
            null,
            point,
            closest,
            dx / distance,
            dy / distance,
            minimumDistance - distance,
            0.16
          );
        }
      }
    });
  }

  solveRamps(vertices) {
    this.rings.forEach((ring, ringIndex) => {
      const holeHalfWidth = Math.sqrt((ring.rx * Math.cos(ring.angle)) ** 2 + (ring.ry * Math.sin(ring.angle)) ** 2) - ring.tube;
      const onPegDepth = PEGS.some((peg) => (
        Math.abs(ring.x - peg.x) < holeHalfWidth
        && ring.y >= peg.top
        && ring.y < peg.bottom + ring.ry
      ));
      if (onPegDepth) return;
      for (const ramp of RAMPS) {
        for (const point of vertices[ringIndex]) {
          const closest = closestPointOnSegment(point.x, point.y, ramp.ax, ramp.ay, ramp.bx, ramp.by);
          let dx = point.x - closest.x;
          let dy = point.y - closest.y;
          let distance = Math.sqrt(dx * dx + dy * dy);
          const minimumDistance = ring.tube + ramp.radius;
          if (distance >= minimumDistance) continue;
          if (distance < 0.0001) {
            dx = -(ramp.by - ramp.ay);
            dy = ramp.bx - ramp.ax;
            distance = Math.sqrt(dx * dx + dy * dy);
          }
          this.resolveContact(
            ring,
            null,
            point,
            closest,
            dx / distance,
            dy / distance,
            minimumDistance - distance,
            0.05,
            0.3
          );
        }
      }
    });
  }

  solveRingCollisions(vertices) {
    for (let firstIndex = 0; firstIndex < this.rings.length; firstIndex += 1) {
      const first = this.rings[firstIndex];
      const firstPeg = PEGS.find((peg) => this.isMounted(first, peg));
      for (let secondIndex = firstIndex + 1; secondIndex < this.rings.length; secondIndex += 1) {
        const second = this.rings[secondIndex];
        if (firstPeg && this.isMounted(second, firstPeg)) {
          this.resolveNestedContact(first, second);
          continue;
        }
        if (Math.sqrt((first.x - second.x) ** 2 + (first.y - second.y) ** 2) > 45) continue;
        const firstPoints = vertices[firstIndex];
        const secondPoints = vertices[secondIndex];

        const contacts = [];
        const minimumDistance = first.tube + second.tube;
        for (let i = 0; i < RING_SEGMENTS; i += 1) {
          const a = firstPoints[i];
          const b = firstPoints[(i + 1) % RING_SEGMENTS];
          for (let j = 0; j < RING_SEGMENTS; j += 1) {
            const c = secondPoints[j];
            const d = secondPoints[(j + 1) % RING_SEGMENTS];
            if (
              Math.max(a.x, b.x) + minimumDistance < Math.min(c.x, d.x)
              || Math.min(a.x, b.x) - minimumDistance > Math.max(c.x, d.x)
              || Math.max(a.y, b.y) + minimumDistance < Math.min(c.y, d.y)
              || Math.min(a.y, b.y) - minimumDistance > Math.max(c.y, d.y)
            ) continue;
            const closest = closestPointsBetweenSegments(a, b, c, d);
            let dx = closest.first.x - closest.second.x;
            let dy = closest.first.y - closest.second.y;
            let distance = Math.sqrt(dx * dx + dy * dy);
            if (distance >= minimumDistance) continue;
            if (distance < 0.0001) {
              dx = first.x - second.x || 1;
              dy = first.y - second.y;
              distance = Math.sqrt(dx * dx + dy * dy);
            }
            contacts.push({
              x: (closest.first.x + closest.second.x) / 2,
              y: (closest.first.y + closest.second.y) / 2,
              nx: dx / distance,
              ny: dy / distance,
              penetration: minimumDistance - distance
            });
          }
        }

        contacts.sort((a, b) => b.penetration - a.penetration);
        for (const contact of contacts.slice(0, 4)) {
          this.resolveContact(
            first,
            second,
            contact,
            contact,
            contact.nx,
            contact.ny,
            contact.penetration,
            0.3
          );
        }
      }
    }
  }

  resolveNestedContact(first, second) {
    const verticalDistance = second.y - first.y;
    const minimumDistance = (first.ry + second.ry) * 0.55;
    const penetration = minimumDistance - Math.abs(verticalDistance);
    if (penetration <= 0) return;
    const normalY = verticalDistance >= 0 ? -1 : 1;
    const contact = { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 };
    this.resolveContact(first, second, contact, contact, 0, normalY, penetration, 0.12, 0);
  }

  resolveContact(first, second, firstPoint, secondPoint, nx, ny, penetration, friction, bounce = null) {
    const correction = Math.min(Math.max(penetration - 0.15, 0), 6) * (second ? 0.24 : 0.5);
    if (second) {
      first.x += nx * correction * 0.5;
      first.y += ny * correction * 0.5;
      second.x -= nx * correction * 0.5;
      second.y -= ny * correction * 0.5;
    } else {
      first.x += nx * correction;
      first.y += ny * correction;
    }

    const contactX = (firstPoint.x + secondPoint.x) / 2;
    const contactY = (firstPoint.y + secondPoint.y) / 2;
    const firstRX = contactX - first.x;
    const firstRY = contactY - first.y;
    const firstVelocityX = first.vx - first.omega * firstRY;
    const firstVelocityY = first.vy + first.omega * firstRX;
    let relativeX = firstVelocityX;
    let relativeY = firstVelocityY;
    let secondRX = 0;
    let secondRY = 0;

    if (second) {
      secondRX = contactX - second.x;
      secondRY = contactY - second.y;
      relativeX -= second.vx - second.omega * secondRY;
      relativeY -= second.vy + second.omega * secondRX;
    }

    const normalVelocity = relativeX * nx + relativeY * ny;
    if (normalVelocity >= 0) return;
    const firstAngular = cross(firstRX, firstRY, nx, ny);
    let denominator = first.invMass + firstAngular * firstAngular * first.invInertia;
    let secondAngular = 0;
    if (second) {
      secondAngular = cross(secondRX, secondRY, nx, ny);
      denominator += second.invMass + secondAngular * secondAngular * second.invInertia;
    }

    const restitution = bounce ?? (Math.abs(normalVelocity) > 80 ? 0.16 : 0);
    const impulse = (-(1 + restitution) * normalVelocity) / denominator;
    first.vx += nx * impulse * first.invMass;
    first.vy += ny * impulse * first.invMass;
    first.omega += firstAngular * impulse * first.invInertia;
    if (second) {
      second.vx -= nx * impulse * second.invMass;
      second.vy -= ny * impulse * second.invMass;
      second.omega -= secondAngular * impulse * second.invInertia;
    }

    const tangentX = -ny;
    const tangentY = nx;
    const tangentVelocity = relativeX * tangentX + relativeY * tangentY;
    const firstTangentAngular = cross(firstRX, firstRY, tangentX, tangentY);
    let tangentDenominator = first.invMass + firstTangentAngular * firstTangentAngular * first.invInertia;
    let secondTangentAngular = 0;
    if (second) {
      secondTangentAngular = cross(secondRX, secondRY, tangentX, tangentY);
      tangentDenominator += second.invMass + secondTangentAngular * secondTangentAngular * second.invInertia;
    }
    const tangentImpulse = clamp(-tangentVelocity / tangentDenominator, -impulse * friction, impulse * friction);
    first.vx += tangentX * tangentImpulse * first.invMass;
    first.vy += tangentY * tangentImpulse * first.invMass;
    first.omega += firstTangentAngular * tangentImpulse * first.invInertia;
    if (second) {
      second.vx -= tangentX * tangentImpulse * second.invMass;
      second.vy -= tangentY * tangentImpulse * second.invMass;
      second.omega -= secondTangentAngular * tangentImpulse * second.invInertia;
    }
  }

  isMounted(ring, peg) {
    if (ring.y < peg.top - 2 || ring.y > peg.bottom) return false;
    const holeHalfWidth = Math.sqrt((ring.rx * Math.cos(ring.angle)) ** 2 + (ring.ry * Math.sin(ring.angle)) ** 2) - ring.tube;
    return Math.abs(ring.x - peg.x) < (holeHalfWidth - peg.radius) * 0.9;
  }

  updateScore(dt) {
    let mountedCount = 0;
    for (const ring of this.rings) {
      ring.mounted = PEGS.some((peg) => this.isMounted(ring, peg));
      ring.stackSize = 1;
      if (ring.mounted) mountedCount += 1;
    }

    for (const peg of PEGS) {
      const onPeg = this.rings.filter((ring) => this.isMounted(ring, peg));
      onPeg.forEach((ring) => { ring.stackSize = onPeg.length; });
    }

    if (mountedCount !== this.score) {
      this.score = mountedCount;
      this.scoreElement.textContent = `${mountedCount}/${this.rings.length}`;
      this.announcer.textContent = `На колышках ${mountedCount} из ${this.rings.length}`;
    }

    this.winHold = mountedCount === this.rings.length ? this.winHold + dt : 0;
    if (this.winHold >= 0.8) this.finish();
  }

  updateTimer() {
    const second = Math.floor(this.elapsed);
    if (second === this.lastDisplayedSecond) return;
    this.lastDisplayedSecond = second;
    this.timerElement.textContent = this.formatTime(second);
  }

  formatTime(seconds) {
    const wholeSeconds = Math.floor(seconds);
    const minutes = Math.floor(wholeSeconds / 60).toString().padStart(2, '0');
    const remainder = (wholeSeconds % 60).toString().padStart(2, '0');
    return `${minutes}:${remainder}`;
  }

  render() {
    const ctx = this.context;
    ctx.setTransform(this.canvas.width / WORLD.width, 0, 0, this.canvas.height / WORLD.height, 0, 0);
    ctx.clearRect(0, 0, WORLD.width, WORLD.height);
    ctx.save();
    traceTank(ctx);
    ctx.clip();
    this.drawWater(ctx);
    this.drawJets(ctx);
    this.drawRamp(ctx);
    this.drawPegs(ctx);
    this.drawRings(ctx);
    this.drawNozzles(ctx);
    ctx.restore();
    this.drawGlass(ctx);
  }

  drawWater(ctx) {
    ctx.fillStyle = '#e9efeb';
    ctx.fillRect(0, 0, WORLD.width, WORLD.height);
    ctx.fillStyle = 'rgba(190,207,199,0.16)';
    ctx.fillRect(0, 430, WORLD.width, 140);

    ctx.strokeStyle = 'rgba(114,139,137,0.36)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = 28; x <= 532; x += 6) {
      const y = 47 + Math.sin(x * 0.042 + this.visualTime * 1.8) * 0.9;
      if (x === 28) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();

    for (const bubble of this.ambientBubbles) {
      const x = bubble.x + Math.sin(this.visualTime * 0.8 + bubble.phase) * 2;
      ctx.beginPath();
      ctx.arc(x, bubble.y, bubble.radius, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(112,139,139,0.2)';
      ctx.lineWidth = 0.7;
      ctx.stroke();
    }

    ctx.fillStyle = 'rgba(82,94,86,0.16)';
    for (const mark of this.tankMarks) {
      ctx.beginPath();
      ctx.arc(mark.x, mark.y, mark.radius, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  drawJets(ctx) {
    for (const pump of this.pumps) {
      if (pump.pressure < 0.02) continue;
      const length = 70 + pump.pressure * 110;
      const directionLength = Math.sqrt(pump.directionX * pump.directionX + pump.directionY * pump.directionY);
      const endX = pump.x + (pump.directionX / directionLength) * length;
      const endY = pump.y + (pump.directionY / directionLength) * length;
      ctx.strokeStyle = 'rgba(255,255,255,0.38)';
      ctx.lineCap = 'round';
      ctx.lineWidth = 7 + pump.pressure * 7;
      ctx.beginPath();
      ctx.moveTo(pump.x, pump.y - 4);
      ctx.quadraticCurveTo(
        pump.x + pump.directionX * length * 0.4 + Math.sin(this.visualTime * 8) * 4,
        pump.y - length * 0.55,
        endX,
        endY
      );
      ctx.stroke();
    }

    for (const particle of this.particles) {
      ctx.beginPath();
      ctx.arc(particle.x, particle.y, particle.radius, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(231,253,255,${clamp(particle.life * 0.55, 0, 0.55)})`;
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.4)';
      ctx.lineWidth = 0.8;
      ctx.stroke();
    }
  }

  drawPegs(ctx) {
    for (const peg of PEGS) {
      const baseY = peg.bottom + peg.baseLift;
      ctx.fillStyle = 'rgba(190,214,207,0.3)';
      ctx.beginPath();
      ctx.ellipse(peg.x, baseY, 9, 4, 0, 0, Math.PI * 2);
      ctx.fill();

      if (peg.baseLift) {
        ctx.strokeStyle = 'rgba(196,220,213,0.38)';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.moveTo(peg.x, peg.bottom);
        ctx.lineTo(peg.x, baseY);
        ctx.stroke();
      }

      ctx.fillStyle = 'rgba(238,248,244,0.42)';
      ctx.strokeStyle = 'rgba(113,148,142,0.32)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(peg.x - 3.5, peg.bottom);
      ctx.quadraticCurveTo(peg.x - 2.2, peg.top + 18, peg.x, peg.top);
      ctx.quadraticCurveTo(peg.x + 2.2, peg.top + 18, peg.x + 3.5, peg.bottom);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.strokeStyle = 'rgba(255,255,255,0.68)';
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      ctx.moveTo(peg.x - 1.4, peg.bottom - 3);
      ctx.quadraticCurveTo(peg.x - 0.8, peg.top + 18, peg.x, peg.top + 3);
      ctx.stroke();
    }
  }

  drawRamp(ctx) {
    for (const ramp of RAMPS) {
      ctx.lineCap = 'round';
      ctx.strokeStyle = 'rgba(104,128,124,0.38)';
      ctx.lineWidth = ramp.radius * 2 + 3;
      ctx.beginPath();
      ctx.moveTo(ramp.ax, ramp.ay);
      if (ramp.pipe) ctx.quadraticCurveTo(ramp.controlX, ramp.controlY, ramp.bx, ramp.by);
      else ctx.lineTo(ramp.bx, ramp.by);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(255,255,255,0.9)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(ramp.ax + 2, ramp.ay - 2);
      if (ramp.pipe) ctx.quadraticCurveTo(ramp.controlX + 1, ramp.controlY - 2, ramp.bx - 1, ramp.by - 2);
      else ctx.lineTo(ramp.bx - 1, ramp.by - 2);
      ctx.stroke();

      if (ramp.pipe) {
        ctx.fillStyle = 'rgba(198,220,213,0.35)';
        ctx.strokeStyle = 'rgba(255,255,255,0.72)';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.ellipse(ramp.bx, ramp.by, 8, 3, -0.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    }
  }

  drawRings(ctx) {
    for (const ring of this.rings) {
      ctx.save();
      ctx.translate(ring.x, ring.y);
      ctx.rotate(ring.angle);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.ellipse(1.5, 2.5, ring.rx, ring.ry, 0, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(22,48,55,0.24)';
      ctx.lineWidth = ring.tube * 2 + 1.4;
      ctx.stroke();
      ctx.beginPath();
      ctx.ellipse(0, 0, ring.rx, ring.ry, 0, 0, Math.PI * 2);
      ctx.strokeStyle = ring.color;
      ctx.lineWidth = ring.tube * 2;
      ctx.stroke();
      ctx.beginPath();
      ctx.ellipse(0.5, 1, ring.rx, ring.ry, 0, 0.08, Math.PI * 0.9);
      ctx.strokeStyle = 'rgba(27,43,45,0.22)';
      ctx.lineWidth = 2.2;
      ctx.stroke();
      ctx.beginPath();
      ctx.ellipse(-0.8, -1, ring.rx, ring.ry, 0, Math.PI * 1.05, Math.PI * 1.82);
      ctx.strokeStyle = 'rgba(255,255,255,0.58)';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.restore();
    }
  }

  drawNozzles(ctx) {
    this.pumps.forEach((pump) => {
      ctx.save();
      ctx.translate(pump.x, pump.y + 3);
      ctx.fillStyle = 'rgba(130,151,146,0.35)';
      ctx.strokeStyle = 'rgba(94,117,113,0.42)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.ellipse(0, 3, 21, 7, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#718883';
      ctx.beginPath();
      ctx.ellipse(0, -1, 7, 2.8, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    });
  }

  drawGlass(ctx) {
    traceTank(ctx);
    ctx.strokeStyle = 'rgba(92,111,108,0.44)';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,0.88)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(27, 29);
    ctx.lineTo(78, 558);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(113,133,129,0.18)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(532, 30);
    ctx.lineTo(483, 557);
    ctx.stroke();
  }
}

const game = new WaterRingGame();
