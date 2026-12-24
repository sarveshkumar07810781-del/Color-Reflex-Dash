import { SoundEngine } from './audio';
import {
  COLOR_MAP,
  ColorSwitcher,
  FloatingScore,
  GameSnapshot,
  GameStatus,
  NEON_COLORS,
  NeonColorId,
  Obstacle,
  Particle,
  RingLayer,
  STORAGE_HIGH_SCORE_KEY,
  Shockwave,
  StarCollectible,
  TrailPoint,
} from './types';

const GRAVITY = 1520;
const JUMP_VELOCITY = -565;
const BALL_RADIUS = 11;
const BALL_HIT_RADIUS = 8;
const BASE_RING_RADIUS = 116;
const BASE_RING_THICKNESS = 16;
const OBSTACLE_SPACING = 475;
const START_BALL_Y = 0;
const FIRST_OBSTACLE_Y = -265;
const TWO_PI = Math.PI * 2;
const HALF_PI = Math.PI / 2;

const BASE_COLOR_ORDER: [NeonColorId, NeonColorId, NeonColorId, NeonColorId] = [
  'cyan',
  'magenta',
  'yellow',
  'lime',
];

interface AmbientMote {
  nx: number; // 0..1 viewport width
  yOffset: number; // virtual vertical loop coordinate
  size: number;
  alpha: number;
  speed: number;
  color: string;
}

function normalizeAngle(angle: number): number {
  const m = angle % TWO_PI;
  return m < 0 ? m + TWO_PI : m;
}

interface Vec2 {
  x: number;
  y: number;
}

function getPolygonVertices(shape: 'square' | 'triangle', radius: number): Vec2[] {
  const sides = shape === 'square' ? 4 : 3;
  const startOffset = shape === 'square' ? Math.PI / 4 : -HALF_PI;
  const verts: Vec2[] = [];
  for (let i = 0; i < sides; i++) {
    const a = startOffset + (TWO_PI * i) / sides;
    verts.push({ x: Math.cos(a) * radius, y: Math.sin(a) * radius });
  }
  return verts;
}

function distanceToSegment(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): { dist: number; t: number } {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 0.0001) {
    return { dist: Math.hypot(px - ax, py - ay), t: 0 };
  }
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  const cx = ax + t * dx;
  const cy = ay + t * dy;
  return { dist: Math.hypot(px - cx, py - cy), t };
}

function shuffleColors(colors: NeonColorId[]): NeonColorId[] {
  const copy = [...colors];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function readHighScore(): number {
  try {
    const raw = window.localStorage.getItem(STORAGE_HIGH_SCORE_KEY);
    const parsed = raw ? parseInt(raw, 10) : 0;
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  } catch {
    return 0;
  }
}

function saveHighScore(score: number): void {
  try {
    window.localStorage.setItem(STORAGE_HIGH_SCORE_KEY, String(score));
  } catch {
    // Ignore storage quota or sandbox errors
  }
}

export class ColorReflexEngine {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private sound: SoundEngine;
  private onSnapshot: (snapshot: GameSnapshot) => void;

  private rafId: number | null = null;
  private lastTimestamp = 0;
  private elapsed = 0;

  private width = 390;
  private height = 844;
  private dpr = 1;
  private scale = 1;

  private status: GameStatus = 'MENU';
  private score = 0;
  private highScore = readHighScore();
  private isNewBest = false;
  private hasJumped = false;

  // Ball state (world coordinates, centered at x = 0)
  private ballY = START_BALL_Y;
  private ballVy = 0;
  private ballColor: NeonColorId = 'cyan';
  private ballAlive = true;
  private squashX = 1;
  private squashY = 1;

  // Camera & juice
  private cameraY = 0;
  private shakeTime = 0;
  private shakeDuration = 0.44;
  private shakeIntensity = 0;
  private hitStopTimer = 0;
  private flashAlpha = 0;
  private flashColor = '#ffffff';
  private gameOverDelayTimer = 0;
  private pendingGameOver = false;
  private lastStarTime = 0;
  private quickStreak = 0;

  // World entities
  private nextId = 1;
  private generatedCount = 0;
  private highestObstacleY = FIRST_OBSTACLE_Y;
  private obstacles: Obstacle[] = [];
  private stars: StarCollectible[] = [];
  private switchers: ColorSwitcher[] = [];

  // Visual FX
  private particles: Particle[] = [];
  private shockwaves: Shockwave[] = [];
  private trail: TrailPoint[] = [];
  private floatingScores: FloatingScore[] = [];
  private trailTimer = 0;
  private motes: AmbientMote[] = [];

  // Idle title showcase ring
  private menuRingAngle = 0;
  private menuOuterAngle = 0;

  constructor(
    canvas: HTMLCanvasElement,
    sound: SoundEngine,
    onSnapshot: (snapshot: GameSnapshot) => void,
  ) {
    this.canvas = canvas;
    const context = canvas.getContext('2d');
    if (!context) {
      throw new Error('Could not acquire 2D canvas context');
    }
    this.ctx = context;
    this.sound = sound;
    this.onSnapshot = onSnapshot;

    this.initAmbientMotes();
    this.resize();
    this.resetWorldForMenu();
    this.emitSnapshot();
  }

  private initAmbientMotes(): void {
    const moteColors = ['#94a3b8', '#22d3ee', '#f472b6', '#fde047', '#4ade80'];
    this.motes = [];
    for (let i = 0; i < 42; i++) {
      this.motes.push({
        nx: Math.random(),
        yOffset: Math.random() * 1400,
        size: 1 + Math.random() * 2.1,
        alpha: 0.12 + Math.random() * 0.28,
        speed: 0.18 + Math.random() * 0.42,
        color: i % 5 === 0 ? moteColors[Math.floor(i / 5) % moteColors.length] : '#cbd5e1',
      });
    }
  }

  public startLoop(): void {
    if (this.rafId !== null) return;
    this.lastTimestamp = performance.now();
    const tick = (now: number) => {
      const rawDt = (now - this.lastTimestamp) / 1000;
      this.lastTimestamp = now;
      const dt = Math.min(Math.max(rawDt, 0.001), 0.05);

      this.update(dt);
      this.render();
      this.rafId = window.requestAnimationFrame(tick);
    };
    this.rafId = window.requestAnimationFrame(tick);
  }

  public stopLoop(): void {
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  public resize(): void {
    const rect = this.canvas.parentElement?.getBoundingClientRect();
    const w = Math.max(240, rect?.width || window.innerWidth);
    const h = Math.max(360, rect?.height || window.innerHeight);
    this.width = w;
    this.height = h;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);

    this.canvas.width = Math.round(w * this.dpr);
    this.canvas.height = Math.round(h * this.dpr);
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;

    // Keep playfield proportional across mobile phones and desktop monitors
    this.scale = Math.max(0.72, Math.min(1.16, w / 390, h / 740));

    if (this.status === 'MENU') {
      this.cameraY = START_BALL_Y - (this.height / this.scale) * 0.72;
    }
  }

  private getViewHeightWorld(): number {
    return this.height / this.scale;
  }

  private resetWorldForMenu(): void {
    this.status = 'MENU';
    this.score = 0;
    this.isNewBest = false;
    this.hasJumped = false;
    this.ballY = START_BALL_Y;
    this.ballVy = 0;
    this.ballColor = 'cyan';
    this.ballAlive = true;
    this.squashX = 1;
    this.squashY = 1;
    this.particles = [];
    this.shockwaves = [];
    this.trail = [];
    this.floatingScores = [];
    this.shakeTime = 0;
    this.shakeIntensity = 0;
    this.hitStopTimer = 0;
    this.flashAlpha = 0;
    this.pendingGameOver = false;
    this.gameOverDelayTimer = 0;
    this.lastStarTime = 0;
    this.quickStreak = 0;
    this.cameraY = START_BALL_Y - this.getViewHeightWorld() * 0.72;
  }

  public startGame(): void {
    this.sound.unlock();
    this.sound.playClick();

    this.status = 'PLAYING';
    this.score = 0;
    this.isNewBest = false;
    this.hasJumped = false;

    this.ballY = START_BALL_Y;
    this.ballVy = 0;
    this.ballAlive = true;
    this.ballColor = NEON_COLORS[Math.floor(Math.random() * NEON_COLORS.length)].id;
    this.squashX = 1;
    this.squashY = 1;

    this.shakeTime = 0;
    this.shakeIntensity = 0;
    this.hitStopTimer = 0;
    this.flashAlpha = 0;
    this.pendingGameOver = false;
    this.gameOverDelayTimer = 0;
    this.lastStarTime = 0;
    this.quickStreak = 0;

    this.particles = [];
    this.shockwaves = [];
    this.trail = [];
    this.floatingScores = [];

    this.obstacles = [];
    this.stars = [];
    this.switchers = [];
    this.generatedCount = 0;
    this.highestObstacleY = FIRST_OBSTACLE_Y;

    const viewWorldH = this.getViewHeightWorld();
    this.cameraY = START_BALL_Y - viewWorldH * 0.74;

    // Pre-generate initial stack of obstacles above the player
    for (let i = 0; i < 6; i++) {
      this.spawnNextObstacle(i === 0 ? FIRST_OBSTACLE_Y : this.highestObstacleY - OBSTACLE_SPACING);
    }

    this.emitSnapshot();
  }

  public jump(): void {
    if (this.status !== 'PLAYING' || !this.ballAlive || this.pendingGameOver) {
      return;
    }

    this.sound.unlock();
    if (!this.hasJumped) {
      this.hasJumped = true;
      this.emitSnapshot();
    }

    this.ballVy = JUMP_VELOCITY;
    this.squashX = 0.78;
    this.squashY = 1.28;
    this.sound.playJump();

    // Smooth neon particle burst beneath the ball on jump
    const colorDef = COLOR_MAP[this.ballColor];
    for (let i = 0; i < 9; i++) {
      const spread = (Math.random() - 0.5) * Math.PI * 0.72;
      const speed = 75 + Math.random() * 145;
      this.particles.push({
        x: (Math.random() - 0.5) * 10,
        y: this.ballY + BALL_RADIUS * 0.7,
        vx: Math.sin(spread) * speed,
        vy: Math.abs(Math.cos(spread)) * speed + 40,
        radius: 2 + Math.random() * 2.8,
        color: i % 3 === 0 ? colorDef.core : colorDef.hex,
        alpha: 0.95,
        life: 0,
        maxLife: 0.24 + Math.random() * 0.18,
        gravity: 340,
        drag: 0.94,
      });
    }

    // Subtle tiny ripple ring
    this.shockwaves.push({
      x: 0,
      y: this.ballY + 2,
      radius: BALL_RADIUS * 0.9,
      maxRadius: 34,
      color: colorDef.hex,
      alpha: 0.45,
      lineWidth: 2,
    });
  }

  private pickNextBallColor(current: NeonColorId, switcherY: number): NeonColorId {
    // Look ahead to ensure if the next obstacle is a 3-sided triangle, the new color exists on it
    let upcoming: Obstacle | null = null;
    for (const obs of this.obstacles) {
      if (obs.y < switcherY - 40) {
        if (!upcoming || obs.y > upcoming.y) {
          upcoming = obs;
        }
      }
    }

    let allowedColors: NeonColorId[] = NEON_COLORS.map((c) => c.id);
    if (upcoming) {
      const triangleLayer = upcoming.layers.find((l) => l.shape === 'triangle');
      if (triangleLayer) {
        allowedColors = [...triangleLayer.colors];
      }
    }

    const different = allowedColors.filter((c) => c !== current);
    const pool = different.length > 0 ? different : allowedColors;
    return pool[Math.floor(Math.random() * pool.length)];
  }

  private spawnNextObstacle(y: number): void {
    const idx = this.generatedCount;
    this.generatedCount += 1;
    this.highestObstacleY = y;

    // Progressive speed curve: accessible start, thrilling high-score climb
    const baseSpeed = Math.min(3.15, 1.24 + idx * 0.075);
    const direction: 1 | -1 = idx % 2 === 0 ? 1 : -1;

    let pattern: Obstacle['pattern'] = 'single';
    const layers: RingLayer[] = [];

    if (idx === 0) {
      pattern = 'single';
      layers.push({
        shape: 'circle',
        radius: BASE_RING_RADIUS,
        thickness: BASE_RING_THICKNESS,
        angle: Math.random() * TWO_PI,
        baseSpeed: 1.2,
        direction: 1,
        mode: 'steady',
        phase: 0,
        reverseFreq: 0,
        colors: [...BASE_COLOR_ORDER],
      });
    } else if (idx === 3) {
      // Early taste of reverse-rotation circle
      pattern = 'reverse';
      layers.push({
        shape: 'circle',
        radius: BASE_RING_RADIUS,
        thickness: BASE_RING_THICKNESS,
        angle: Math.random() * TWO_PI,
        baseSpeed: baseSpeed * 1.15,
        direction,
        mode: 'reverse',
        phase: Math.random() * TWO_PI,
        reverseFreq: 0.34,
        colors: [...BASE_COLOR_ORDER],
      });
    } else if (idx === 5) {
      // Immediately introduce rotating Square right after reaching score 5
      pattern = 'square';
      layers.push({
        shape: 'square',
        radius: 144,
        thickness: 16,
        angle: Math.random() * TWO_PI,
        baseSpeed: baseSpeed * 0.9,
        direction,
        mode: 'steady',
        phase: 0,
        reverseFreq: 0,
        colors: [...BASE_COLOR_ORDER],
      });
    } else if (idx === 6) {
      // Immediately introduce rotating Triangle right after the first Square
      pattern = 'triangle';
      layers.push({
        shape: 'triangle',
        radius: 148,
        thickness: 16,
        angle: Math.random() * TWO_PI,
        baseSpeed: baseSpeed * 0.92,
        direction: direction === 1 ? -1 : 1,
        mode: 'steady',
        phase: 0,
        reverseFreq: 0,
        colors: shuffleColors([...BASE_COLOR_ORDER]).slice(0, 3),
      });
    } else if (idx >= 7) {
      // Rich variety after score 5: circles, squares, triangles, reverse-rotation, double rings
      const cycle = (idx - 7) % 5;
      if (cycle === 0) {
        pattern = 'double';
        const startAngle = Math.random() * TWO_PI;
        const doubleSpeed = Math.min(2.25, 1.15 + idx * 0.038);
        layers.push({
          shape: 'circle',
          radius: 136,
          thickness: 15,
          angle: startAngle,
          baseSpeed: doubleSpeed * 0.9,
          direction,
          mode: idx >= 15 ? 'reverse' : 'steady',
          phase: Math.random() * TWO_PI,
          reverseFreq: 0.28,
          colors: [...BASE_COLOR_ORDER],
        });
        layers.push({
          shape: 'circle',
          radius: 98,
          thickness: 15,
          angle: startAngle + HALF_PI,
          baseSpeed: doubleSpeed * 1.04,
          direction: direction === 1 ? -1 : 1,
          mode: 'steady',
          phase: 0,
          reverseFreq: 0,
          colors: [...BASE_COLOR_ORDER],
        });
      } else if (cycle === 1) {
        pattern = 'square';
        layers.push({
          shape: 'square',
          radius: 144,
          thickness: 16,
          angle: Math.random() * TWO_PI,
          baseSpeed: baseSpeed * 0.92,
          direction,
          mode: idx >= 12 ? 'reverse' : 'steady',
          phase: Math.random() * TWO_PI,
          reverseFreq: 0.32 + Math.min(0.22, idx * 0.01),
          colors: [...BASE_COLOR_ORDER],
        });
      } else if (cycle === 2) {
        pattern = 'reverse';
        layers.push({
          shape: 'circle',
          radius: BASE_RING_RADIUS,
          thickness: BASE_RING_THICKNESS,
          angle: Math.random() * TWO_PI,
          baseSpeed: baseSpeed * 1.15,
          direction,
          mode: 'reverse',
          phase: Math.random() * TWO_PI,
          reverseFreq: 0.36 + Math.min(0.28, idx * 0.012),
          colors: [...BASE_COLOR_ORDER],
        });
      } else if (cycle === 3) {
        pattern = 'triangle';
        layers.push({
          shape: 'triangle',
          radius: 148,
          thickness: 16,
          angle: Math.random() * TWO_PI,
          baseSpeed: baseSpeed * 0.94,
          direction,
          mode: idx >= 14 ? 'reverse' : 'steady',
          phase: Math.random() * TWO_PI,
          reverseFreq: 0.34,
          colors: shuffleColors([...BASE_COLOR_ORDER]).slice(0, 3),
        });
      } else {
        pattern = 'single';
        layers.push({
          shape: 'circle',
          radius: BASE_RING_RADIUS,
          thickness: BASE_RING_THICKNESS,
          angle: Math.random() * TWO_PI,
          baseSpeed: baseSpeed * 1.05,
          direction,
          mode: 'steady',
          phase: 0,
          reverseFreq: 0,
          colors: [...BASE_COLOR_ORDER],
        });
      }
    } else {
      // Score 1–4: Classic steady rotating circle ramping up in speed
      pattern = 'single';
      layers.push({
        shape: 'circle',
        radius: BASE_RING_RADIUS,
        thickness: BASE_RING_THICKNESS,
        angle: Math.random() * TWO_PI,
        baseSpeed,
        direction,
        mode: 'steady',
        phase: 0,
        reverseFreq: 0,
        colors: [...BASE_COLOR_ORDER],
      });
    }

    this.obstacles.push({
      id: this.nextId++,
      y,
      layers,
      pattern,
    });

    // Place a glowing star right in the center of the obstacle
    this.stars.push({
      id: this.nextId++,
      y,
      collected: false,
      pulsePhase: Math.random() * TWO_PI,
      radius: 13,
    });

    // Place a color switcher orb comfortably halfway above every obstacle
    this.switchers.push({
      id: this.nextId++,
      y: y - OBSTACLE_SPACING * 0.5,
      used: false,
      angle: Math.random() * TWO_PI,
      radius: 14,
    });
  }

  private triggerGameOver(): void {
    if (!this.ballAlive || this.pendingGameOver) return;
    this.ballAlive = false;
    this.pendingGameOver = true;
    this.gameOverDelayTimer = 0.58;
    this.hitStopTimer = 0.055;
    this.shakeDuration = 0.44;
    this.shakeTime = this.shakeDuration;
    this.shakeIntensity = 13;
    this.flashAlpha = 0.42;
    this.flashColor = COLOR_MAP[this.ballColor].hex;

    this.sound.playGameOver();

    // Multi-color explosive neon particle burst
    const allColors = NEON_COLORS.map((c) => c.hex);
    for (let i = 0; i < 46; i++) {
      const angle = (TWO_PI * i) / 46 + (Math.random() - 0.5) * 0.25;
      const speed = 95 + Math.random() * 380;
      const isBallColor = i % 2 === 0;
      this.particles.push({
        x: (Math.random() - 0.5) * 6,
        y: this.ballY + (Math.random() - 0.5) * 6,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 60,
        radius: 2.5 + Math.random() * 4.5,
        color: isBallColor ? COLOR_MAP[this.ballColor].hex : allColors[i % allColors.length],
        alpha: 1,
        life: 0,
        maxLife: 0.55 + Math.random() * 0.45,
        gravity: 680,
        drag: 0.97,
      });
    }

    this.shockwaves.push({
      x: 0,
      y: this.ballY,
      radius: BALL_RADIUS,
      maxRadius: 115,
      color: COLOR_MAP[this.ballColor].hex,
      alpha: 0.9,
      lineWidth: 5,
    });
    this.shockwaves.push({
      x: 0,
      y: this.ballY,
      radius: BALL_RADIUS * 0.6,
      maxRadius: 165,
      color: '#f8fafc',
      alpha: 0.55,
      lineWidth: 2,
    });

    if (this.score > this.highScore) {
      this.highScore = this.score;
      this.isNewBest = true;
      saveHighScore(this.highScore);
    }
  }

  private emitSnapshot(): void {
    this.onSnapshot({
      status: this.status,
      score: this.score,
      highScore: this.highScore,
      isNewBest: this.isNewBest,
      hasJumped: this.hasJumped,
      ballColor: this.ballColor,
    });
  }

  private update(dt: number): void {
    this.elapsed += dt;

    // Gentle live animation on start screen
    if (this.status === 'MENU') {
      this.menuRingAngle = normalizeAngle(this.menuRingAngle + dt * 0.85);
      this.menuOuterAngle = normalizeAngle(this.menuOuterAngle - dt * 0.52);
      this.ballY = START_BALL_Y + Math.sin(this.elapsed * 3.1) * 7;
      return;
    }

    // Impact hit-stop freeze frame for crunchy game feel
    if (this.hitStopTimer > 0) {
      this.hitStopTimer = Math.max(0, this.hitStopTimer - dt);
      return;
    }

    // Screen shake & flash decay
    if (this.shakeTime > 0) {
      this.shakeTime = Math.max(0, this.shakeTime - dt);
    }
    if (this.flashAlpha > 0) {
      this.flashAlpha = Math.max(0, this.flashAlpha - dt * 2.1);
    }

    // Squash & stretch recovery
    const recover = Math.min(1, dt * 14);
    this.squashX += (1 - this.squashX) * recover;
    this.squashY += (1 - this.squashY) * recover;

    // Update obstacles rotation
    for (const obs of this.obstacles) {
      for (const layer of obs.layers) {
        if (layer.mode === 'reverse') {
          layer.phase += dt * layer.reverseFreq * TWO_PI;
          const velocityFactor = Math.sin(layer.phase);
          layer.angle = normalizeAngle(
            layer.angle + layer.baseSpeed * layer.direction * velocityFactor * dt,
          );
        } else {
          layer.angle = normalizeAngle(layer.angle + layer.baseSpeed * layer.direction * dt);
        }
      }
    }

    // Update stars and color switchers
    for (const star of this.stars) {
      star.pulsePhase += dt * 4.2;
    }
    for (const sw of this.switchers) {
      sw.angle = normalizeAngle(sw.angle + dt * 2.1);
    }

    // Ball physics & collision when alive
    if (this.status === 'PLAYING' && this.ballAlive) {
      if (this.hasJumped) {
        this.ballVy += GRAVITY * dt;
        this.ballY += this.ballVy * dt;

        // Spawn smooth neon ribbon trail
        this.trailTimer += dt;
        if (this.trailTimer >= 0.014) {
          this.trailTimer = 0;
          this.trail.push({
            x: 0,
            y: this.ballY,
            radius: BALL_RADIUS * 0.85,
            color: COLOR_MAP[this.ballColor].hex,
            alpha: 0.52,
          });
        }

        // Camera smoothly scrolls only upward
        const viewWorldH = this.getViewHeightWorld();
        const targetCam = this.ballY - viewWorldH * 0.56;
        if (targetCam < this.cameraY) {
          this.cameraY += (targetCam - this.cameraY) * Math.min(1, dt * 8.5);
        }

        // Gentle starting safety pad until player clears the first star
        if (this.score === 0 && this.ballY > START_BALL_Y) {
          this.ballY = START_BALL_Y;
          this.ballVy = 0;
        } else if (this.ballY - BALL_RADIUS > this.cameraY + viewWorldH + 28) {
          this.triggerGameOver();
        }
      } else {
        // Subtle anticipation float on the launch pad before first tap
        this.ballY = START_BALL_Y + Math.sin(this.elapsed * 4.2) * 3.5;
      }

      // Check star collection
      for (const star of this.stars) {
        if (star.collected) continue;
        if (Math.abs(this.ballY - star.y) <= BALL_RADIUS + star.radius + 4) {
          star.collected = true;
          this.score += 1;
          if (this.score > this.highScore) {
            this.highScore = this.score;
            this.isNewBest = true;
            saveHighScore(this.highScore);
          }
          this.sound.playScore(this.score);
          this.emitSnapshot();

          // Golden sparkle burst
          for (let i = 0; i < 16; i++) {
            const angle = (TWO_PI * i) / 16 + Math.random() * 0.2;
            const speed = 75 + Math.random() * 165;
            this.particles.push({
              x: 0,
              y: star.y,
              vx: Math.cos(angle) * speed,
              vy: Math.sin(angle) * speed,
              radius: 2 + Math.random() * 2.8,
              color: i % 2 === 0 ? '#fef08a' : '#ffffff',
              alpha: 1,
              life: 0,
              maxLife: 0.36 + Math.random() * 0.2,
              gravity: 160,
              drag: 0.94,
            });
          }

          this.shockwaves.push({
            x: 0,
            y: star.y,
            radius: 10,
            maxRadius: 56,
            color: '#fde047',
            alpha: 0.85,
            lineWidth: 2.5,
          });

          // Quick-pass streak detection for exciting hype pop-ups
          const sinceLast = this.lastStarTime > 0 ? this.elapsed - this.lastStarTime : Infinity;
          this.lastStarTime = this.elapsed;
          if (sinceLast <= 2.75) {
            this.quickStreak += 1;
          } else {
            this.quickStreak = 0;
          }

          this.floatingScores.push({
            x: 0,
            y: star.y - 16,
            vy: -68,
            text: '+1',
            color: '#fef08a',
            life: 0,
            maxLife: 0.65,
            fontSize: 18,
          });

          if (this.quickStreak >= 1) {
            const callouts: Array<{ text: string; color: string }> = [
              { text: 'NICE!', color: '#22d3ee' },
              { text: 'GREAT!', color: '#4ade80' },
              { text: 'AWESOME!', color: '#f472b6' },
              { text: 'BLAZING!', color: '#facc15' },
              { text: 'UNSTOPPABLE!', color: '#fde047' },
            ];
            const pick = callouts[Math.min(this.quickStreak - 1, callouts.length - 1)];
            this.floatingScores.push({
              x: 0,
              y: star.y - 46,
              vy: -56,
              text: pick.text,
              color: pick.color,
              life: 0,
              maxLife: 0.88,
              fontSize: 22,
              isCallout: true,
            });
          }
        }
      }

      // Check color switcher collection
      for (const sw of this.switchers) {
        if (sw.used) continue;
        if (Math.abs(this.ballY - sw.y) <= BALL_RADIUS + sw.radius + 3) {
          sw.used = true;
          this.ballColor = this.pickNextBallColor(this.ballColor, sw.y);
          this.sound.playColorSwitch();
          this.emitSnapshot();

          const newColor = COLOR_MAP[this.ballColor];
          this.shockwaves.push({
            x: 0,
            y: sw.y,
            radius: 10,
            maxRadius: 68,
            color: newColor.hex,
            alpha: 0.92,
            lineWidth: 3.5,
          });

          for (let i = 0; i < 18; i++) {
            const angle = (TWO_PI * i) / 18;
            const speed = 80 + Math.random() * 140;
            this.particles.push({
              x: 0,
              y: sw.y,
              vx: Math.cos(angle) * speed,
              vy: Math.sin(angle) * speed,
              radius: 2 + Math.random() * 2.5,
              color: NEON_COLORS[i % NEON_COLORS.length].hex,
              alpha: 1,
              life: 0,
              maxLife: 0.34 + Math.random() * 0.16,
              gravity: 110,
              drag: 0.93,
            });
          }
        }
      }

      // Check rotating ring collisions
      if (this.hasJumped) {
        this.checkRingCollisions();
      }

      // Spawn new obstacles above camera and prune old ones below
      const spawnThreshold = this.cameraY - this.getViewHeightWorld() * 0.9;
      while (this.highestObstacleY > spawnThreshold) {
        this.spawnNextObstacle(this.highestObstacleY - OBSTACLE_SPACING);
      }

      const cullY = this.cameraY + this.getViewHeightWorld() + 260;
      if (this.obstacles.length > 0 && this.obstacles[0].y > cullY) {
        this.obstacles = this.obstacles.filter((o) => o.y <= cullY);
        this.stars = this.stars.filter((s) => s.y <= cullY && !s.collected);
        this.switchers = this.switchers.filter((sw) => sw.y <= cullY && !sw.used);
      }
    }

    // Update particles
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life += dt;
      if (p.life >= p.maxLife) {
        this.particles.splice(i, 1);
        continue;
      }
      p.vy += p.gravity * dt;
      const damp = Math.pow(p.drag, dt * 60);
      p.vx *= damp;
      p.vy *= damp;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.alpha = 1 - p.life / p.maxLife;
    }

    // Update trail
    for (let i = this.trail.length - 1; i >= 0; i--) {
      const t = this.trail[i];
      t.alpha -= dt * 2.6;
      t.radius *= Math.pow(0.92, dt * 60);
      if (t.alpha <= 0.02 || t.radius <= 0.8) {
        this.trail.splice(i, 1);
      }
    }

    // Update shockwaves
    for (let i = this.shockwaves.length - 1; i >= 0; i--) {
      const s = this.shockwaves[i];
      s.radius += (s.maxRadius - s.radius) * Math.min(1, dt * 10);
      s.alpha -= dt * 2.4;
      if (s.alpha <= 0.02) {
        this.shockwaves.splice(i, 1);
      }
    }

    // Update floating +1 score callouts
    for (let i = this.floatingScores.length - 1; i >= 0; i--) {
      const f = this.floatingScores[i];
      f.life += dt;
      f.y += f.vy * dt;
      f.vy *= Math.pow(0.95, dt * 60);
      if (f.life >= f.maxLife) {
        this.floatingScores.splice(i, 1);
      }
    }

    // Delayed transition to Game Over screen so explosion shines
    if (this.pendingGameOver) {
      this.gameOverDelayTimer -= dt;
      if (this.gameOverDelayTimer <= 0) {
        this.pendingGameOver = false;
        this.status = 'GAME_OVER';
        this.emitSnapshot();
      }
    }
  }

  private checkRingCollisions(): void {
    const seamForgiveness = 0.045; // tiny forgiving buffer right at circle segment borders

    for (const obs of this.obstacles) {
      const dy = this.ballY - obs.y;
      const dist = Math.abs(dy);

      for (const layer of obs.layers) {
        if (layer.shape === 'circle') {
          const innerR = layer.radius - layer.thickness / 2;
          const outerR = layer.radius + layer.thickness / 2;

          if (dist + BALL_HIT_RADIUS > innerR && dist - BALL_HIT_RADIUS < outerR) {
            if (dist < 1) continue;
            const contactAngle = dy < 0 ? -HALF_PI : HALF_PI;
            const relAngle = normalizeAngle(contactAngle - layer.angle);
            const segIndex = Math.floor(relAngle / HALF_PI) % 4;
            const segColor = layer.colors[segIndex];

            if (segColor !== this.ballColor) {
              const withinSeg = relAngle - segIndex * HALF_PI;
              const prevIdx = (segIndex + 3) % 4;
              const nextIdx = (segIndex + 1) % 4;
              const nearPrevSafe =
                withinSeg < seamForgiveness && layer.colors[prevIdx] === this.ballColor;
              const nearNextSafe =
                HALF_PI - withinSeg < seamForgiveness && layer.colors[nextIdx] === this.ballColor;

              if (!nearPrevSafe && !nearNextSafe) {
                this.triggerGameOver();
                return;
              }
            }
          }
        } else {
          // Quick bounding reject before exact polygon segment check
          const maxBound = layer.radius + layer.thickness / 2 + BALL_HIT_RADIUS + 4;
          if (dist > maxBound) continue;

          // Transform ball center (0, dy) into obstacle's rotated local frame (-layer.angle)
          const sinA = Math.sin(layer.angle);
          const cosA = Math.cos(layer.angle);
          const lx = dy * sinA;
          const ly = dy * cosA;

          const verts = getPolygonVertices(layer.shape, layer.radius);
          const hitThreshold = layer.thickness / 2 + BALL_HIT_RADIUS - 0.5;
          let hitWrongEdge = false;
          let nearMatchingCorner = false;

          for (let i = 0; i < verts.length; i++) {
            const v1 = verts[i];
            const v2 = verts[(i + 1) % verts.length];
            const { dist: segDist, t } = distanceToSegment(lx, ly, v1.x, v1.y, v2.x, v2.y);

            if (segDist < hitThreshold) {
              if (layer.colors[i] === this.ballColor) {
                if (t < 0.16 || t > 0.84) {
                  nearMatchingCorner = true;
                }
              } else {
                hitWrongEdge = true;
              }
            }
          }

          if (hitWrongEdge && !nearMatchingCorner) {
            this.triggerGameOver();
            return;
          }
        }
      }
    }
  }

  private render(): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.scale(this.dpr, this.dpr);

    // Sleek dark slate background (#0f172a) with subtle atmospheric depth
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, this.width, this.height);

    const bgGrad = ctx.createRadialGradient(
      this.width * 0.5,
      this.height * 0.42,
      20,
      this.width * 0.5,
      this.height * 0.48,
      Math.max(this.width, this.height) * 0.78,
    );
    bgGrad.addColorStop(0, 'rgba(30, 41, 59, 0.58)');
    bgGrad.addColorStop(0.55, 'rgba(15, 23, 42, 0.15)');
    bgGrad.addColorStop(1, 'rgba(2, 6, 23, 0.52)');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, this.width, this.height);

    // Subtle ambient parallax dust motes
    this.renderAmbientMotes(ctx);

    // Apply crisp decaying screen shake on Game Over
    let shakeX = 0;
    let shakeY = 0;
    if (this.shakeTime > 0) {
      const norm = this.shakeTime / this.shakeDuration;
      const decay = norm * norm;
      shakeX = (Math.random() - 0.5) * 2 * this.shakeIntensity * decay;
      shakeY = (Math.random() - 0.5) * 2 * this.shakeIntensity * decay;
    }

    // World transform centered horizontally
    ctx.save();
    ctx.translate(this.width * 0.5 + shakeX, shakeY);
    ctx.scale(this.scale, this.scale);
    ctx.translate(0, -this.cameraY);

    if (this.status === 'MENU') {
      this.renderMenuScene(ctx);
    } else {
      this.renderBestMarker(ctx);
      this.renderLaunchPad(ctx);

      // Obstacles
      for (const obs of this.obstacles) {
        this.renderObstacle(ctx, obs);
      }

      // Color switchers
      for (const sw of this.switchers) {
        if (!sw.used) {
          this.renderColorSwitcher(ctx, sw);
        }
      }

      // Glowing stars
      for (const star of this.stars) {
        if (!star.collected) {
          this.renderStar(ctx, star);
        }
      }

      // Shockwaves
      this.renderShockwaves(ctx);

      // Ball trail
      this.renderTrail(ctx);

      // Player ball
      if (this.ballAlive) {
        this.renderBall(ctx, 0, this.ballY, this.ballColor, BALL_RADIUS, this.squashX, this.squashY);
      }

      // Explosion & jump particles
      this.renderParticles(ctx);

      // Floating +1 popups
      this.renderFloatingScores(ctx);
    }

    ctx.restore();

    // Subtle collision flash overlay
    if (this.flashAlpha > 0) {
      ctx.fillStyle = this.flashColor;
      ctx.globalAlpha = this.flashAlpha * 0.38;
      ctx.fillRect(0, 0, this.width, this.height);
      ctx.globalAlpha = 1;
    }

    ctx.restore();
  }

  private renderAmbientMotes(ctx: CanvasRenderingContext2D): void {
    const loopH = this.height + 160;
    for (const m of this.motes) {
      const parallaxY = ((m.yOffset - this.cameraY * m.speed + this.elapsed * 8 * m.speed) % loopH + loopH) % loopH - 80;
      const px = m.nx * this.width;
      ctx.globalAlpha = m.alpha;
      ctx.fillStyle = m.color;
      ctx.beginPath();
      ctx.arc(px, parallaxY, m.size, 0, TWO_PI);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  private renderMenuScene(ctx: CanvasRenderingContext2D): void {
    const viewH = this.getViewHeightWorld();
    const centerRingY = this.cameraY + viewH * 0.5;

    // Outer ambient rotating ring framing the title gently
    this.renderRingLayer(ctx, 0, centerRingY, {
      shape: 'circle',
      radius: 132,
      thickness: 14,
      angle: this.menuOuterAngle,
      baseSpeed: 0,
      direction: -1,
      mode: 'steady',
      phase: 0,
      reverseFreq: 0,
      colors: [...BASE_COLOR_ORDER],
    }, 0.45);

    // Inner bright rotating ring
    this.renderRingLayer(ctx, 0, centerRingY, {
      shape: 'circle',
      radius: 96,
      thickness: 15,
      angle: this.menuRingAngle,
      baseSpeed: 0,
      direction: 1,
      mode: 'steady',
      phase: 0,
      reverseFreq: 0,
      colors: [...BASE_COLOR_ORDER],
    }, 0.94);

    // Gently bobbing neon ball right at the center of the showcase ring
    const orbColorIndex = Math.floor(this.elapsed * 0.65) % NEON_COLORS.length;
    const previewColor = NEON_COLORS[orbColorIndex].id;
    const bob = Math.sin(this.elapsed * 3.1) * 8;
    this.renderBall(ctx, 0, centerRingY + bob, previewColor, 13, 1, 1);
  }

  private renderBestMarker(ctx: CanvasRenderingContext2D): void {
    if (this.highScore <= 0) return;
    const bestY = FIRST_OBSTACLE_Y - (this.highScore - 1) * OBSTACLE_SPACING - 75;
    const viewH = this.getViewHeightWorld();
    if (bestY < this.cameraY - 80 || bestY > this.cameraY + viewH + 80) return;

    // Subtle visual threshold line without duplicate "Best" text label
    ctx.save();
    ctx.strokeStyle = 'rgba(250, 204, 21, 0.24)';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([6, 8]);
    ctx.beginPath();
    ctx.moveTo(-155, bestY);
    ctx.lineTo(155, bestY);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
  }

  private renderLaunchPad(ctx: CanvasRenderingContext2D): void {
    if (this.score > 1) return;
    const padY = START_BALL_Y + BALL_RADIUS + 8;
    const fade = this.hasJumped ? 0.35 : 0.75;
    ctx.save();
    const grad = ctx.createLinearGradient(-56, padY, 56, padY);
    grad.addColorStop(0, 'rgba(34, 211, 238, 0)');
    grad.addColorStop(0.5, COLOR_MAP[this.ballColor].hex);
    grad.addColorStop(1, 'rgba(34, 211, 238, 0)');
    ctx.globalAlpha = fade;
    ctx.strokeStyle = grad;
    ctx.lineWidth = 2.5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-56, padY);
    ctx.lineTo(56, padY);
    ctx.stroke();
    ctx.restore();
  }

  private renderObstacle(ctx: CanvasRenderingContext2D, obs: Obstacle): void {
    for (const layer of obs.layers) {
      this.renderRingLayer(ctx, 0, obs.y, layer, 1);

      // Subtle directional cue on reverse-rotation rings so players can read the reversal
      if (layer.mode === 'reverse') {
        const pulse = 0.24 + Math.abs(Math.sin(layer.phase)) * 0.28;
        ctx.save();
        ctx.translate(0, obs.y);
        ctx.strokeStyle = `rgba(248, 250, 252, ${pulse.toFixed(3)})`;
        ctx.lineWidth = 1.6;
        ctx.setLineDash([4, 12]);
        ctx.beginPath();
        ctx.arc(0, 0, layer.radius + layer.thickness * 0.5 + 8, 0, TWO_PI);
        ctx.stroke();
        ctx.restore();
      }
    }
  }

  private renderRingLayer(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    layer: RingLayer,
    alpha: number,
  ): void {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(layer.angle);
    ctx.globalAlpha = alpha;

    if (layer.shape === 'circle') {
      ctx.lineCap = 'butt';
      for (let i = 0; i < layer.colors.length; i++) {
        const start = i * HALF_PI;
        const end = start + HALF_PI;
        const colorDef = COLOR_MAP[layer.colors[i]];

        ctx.save();
        ctx.strokeStyle = colorDef.hex;
        ctx.lineWidth = layer.thickness;
        ctx.shadowColor = colorDef.hex;
        ctx.shadowBlur = 16;
        ctx.beginPath();
        ctx.arc(0, 0, layer.radius, start, end + 0.008);
        ctx.stroke();
        ctx.restore();

        ctx.strokeStyle = colorDef.core;
        ctx.globalAlpha = alpha * 0.42;
        ctx.lineWidth = Math.max(2.5, layer.thickness * 0.22);
        ctx.beginPath();
        ctx.arc(0, 0, layer.radius, start + 0.03, end - 0.03);
        ctx.stroke();
        ctx.globalAlpha = alpha;
      }
    } else {
      // Glowing neon square or triangle edges
      const verts = getPolygonVertices(layer.shape, layer.radius);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      for (let i = 0; i < verts.length; i++) {
        const v1 = verts[i];
        const v2 = verts[(i + 1) % verts.length];
        const colorDef = COLOR_MAP[layer.colors[i]];

        ctx.save();
        ctx.strokeStyle = colorDef.hex;
        ctx.lineWidth = layer.thickness;
        ctx.shadowColor = colorDef.hex;
        ctx.shadowBlur = 16;
        ctx.beginPath();
        ctx.moveTo(v1.x, v1.y);
        ctx.lineTo(v2.x, v2.y);
        ctx.stroke();
        ctx.restore();

        // Inner luminous highlight core along each edge
        ctx.strokeStyle = colorDef.core;
        ctx.globalAlpha = alpha * 0.45;
        ctx.lineWidth = Math.max(2.5, layer.thickness * 0.22);
        ctx.beginPath();
        ctx.moveTo(v1.x + (v2.x - v1.x) * 0.06, v1.y + (v2.y - v1.y) * 0.06);
        ctx.lineTo(v1.x + (v2.x - v1.x) * 0.94, v1.y + (v2.y - v1.y) * 0.94);
        ctx.stroke();
        ctx.globalAlpha = alpha;
      }
    }

    ctx.restore();
  }

  private renderStar(ctx: CanvasRenderingContext2D, star: StarCollectible): void {
    const pulse = 1 + Math.sin(star.pulsePhase) * 0.1;
    const rOuter = star.radius * pulse;
    const rInner = rOuter * 0.46;

    ctx.save();
    ctx.translate(0, star.y);
    ctx.rotate(Math.sin(star.pulsePhase * 0.5) * 0.16);

    ctx.shadowColor = '#facc15';
    ctx.shadowBlur = 18;
    ctx.fillStyle = '#fef08a';

    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const r = i % 2 === 0 ? rOuter : rInner;
      const angle = (Math.PI * i) / 5 - HALF_PI;
      const x = Math.cos(angle) * r;
      const y = Math.sin(angle) * r;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fill();

    // Bright white star center
    ctx.shadowBlur = 0;
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(0, 0, rInner * 0.48, 0, TWO_PI);
    ctx.fill();

    ctx.restore();
  }

  private renderColorSwitcher(ctx: CanvasRenderingContext2D, sw: ColorSwitcher): void {
    ctx.save();
    ctx.translate(0, sw.y);
    ctx.rotate(sw.angle);

    // Subtle soft glow ring behind the switcher orb
    ctx.shadowColor = 'rgba(255, 255, 255, 0.45)';
    ctx.shadowBlur = 14;

    for (let i = 0; i < 4; i++) {
      const start = i * HALF_PI;
      const end = start + HALF_PI;
      ctx.fillStyle = NEON_COLORS[i].hex;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, sw.radius, start, end);
      ctx.closePath();
      ctx.fill();
    }

    // Crisp outer white hairline
    ctx.shadowBlur = 0;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.65)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(0, 0, sw.radius, 0, TWO_PI);
    ctx.stroke();

    ctx.restore();
  }

  private renderTrail(ctx: CanvasRenderingContext2D): void {
    for (const t of this.trail) {
      ctx.save();
      ctx.globalAlpha = t.alpha;
      ctx.fillStyle = t.color;
      ctx.beginPath();
      ctx.arc(t.x, t.y, t.radius, 0, TWO_PI);
      ctx.fill();
      ctx.restore();
    }
  }

  private renderBall(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    colorId: NeonColorId,
    radius: number,
    sx: number,
    sy: number,
  ): void {
    const colorDef = COLOR_MAP[colorId];
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(sx, sy);

    // Outer ambient glow aura
    const aura = ctx.createRadialGradient(0, 0, radius * 0.4, 0, 0, radius * 2.5);
    aura.addColorStop(0, colorDef.glow);
    aura.addColorStop(1, 'rgba(15, 23, 42, 0)');
    ctx.fillStyle = aura;
    ctx.beginPath();
    ctx.arc(0, 0, radius * 2.5, 0, TWO_PI);
    ctx.fill();

    // Solid glowing neon sphere
    ctx.shadowColor = colorDef.hex;
    ctx.shadowBlur = 18;
    ctx.fillStyle = colorDef.hex;
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, TWO_PI);
    ctx.fill();

    // Crisp luminous core highlight
    ctx.shadowBlur = 0;
    const coreGrad = ctx.createRadialGradient(-radius * 0.25, -radius * 0.28, 0.5, 0, 0, radius);
    coreGrad.addColorStop(0, '#ffffff');
    coreGrad.addColorStop(0.42, colorDef.core);
    coreGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = coreGrad;
    ctx.beginPath();
    ctx.arc(0, 0, radius * 0.92, 0, TWO_PI);
    ctx.fill();

    ctx.restore();
  }

  private renderParticles(ctx: CanvasRenderingContext2D): void {
    for (const p of this.particles) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, p.alpha);
      ctx.fillStyle = p.color;
      ctx.shadowColor = p.color;
      ctx.shadowBlur = 10;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.radius, 0, TWO_PI);
      ctx.fill();
      ctx.restore();
    }
  }

  private renderShockwaves(ctx: CanvasRenderingContext2D): void {
    for (const s of this.shockwaves) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, s.alpha);
      ctx.strokeStyle = s.color;
      ctx.lineWidth = s.lineWidth;
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.radius, 0, TWO_PI);
      ctx.stroke();
      ctx.restore();
    }
  }

  private renderFloatingScores(ctx: CanvasRenderingContext2D): void {
    for (const f of this.floatingScores) {
      const progress = Math.min(1, f.life / f.maxLife);
      const alpha = progress < 0.7 ? 1 : Math.max(0, (1 - progress) / 0.3);
      const popScale = f.isCallout
        ? progress < 0.18
          ? 0.65 + (progress / 0.18) * 0.55
          : 1.2 - (progress - 0.18) * 0.24
        : 1;

      ctx.save();
      ctx.translate(f.x, f.y);
      ctx.scale(popScale, popScale);
      ctx.globalAlpha = alpha;
      ctx.fillStyle = f.color;
      ctx.font = `${f.isCallout ? 800 : 700} ${f.fontSize ?? 18}px "Outfit", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.shadowColor = f.color;
      ctx.shadowBlur = f.isCallout ? 18 : 12;
      ctx.fillText(f.text, 0, 0);
      ctx.restore();
    }
  }
}
