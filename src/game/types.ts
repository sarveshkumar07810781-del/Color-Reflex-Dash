export type GameStatus = 'MENU' | 'PLAYING' | 'GAME_OVER';

export type NeonColorId = 'cyan' | 'magenta' | 'yellow' | 'lime';

export interface NeonColorDef {
  id: NeonColorId;
  label: string;
  hex: string;
  glow: string;
  core: string;
}

export const NEON_COLORS: readonly NeonColorDef[] = [
  {
    id: 'cyan',
    label: 'Cyan',
    hex: '#06b6d4',
    glow: 'rgba(34, 211, 238, 0.75)',
    core: '#a5f3fc',
  },
  {
    id: 'magenta',
    label: 'Magenta',
    hex: '#ec4899',
    glow: 'rgba(244, 114, 182, 0.75)',
    core: '#fbcfe8',
  },
  {
    id: 'yellow',
    label: 'Yellow',
    hex: '#facc15',
    glow: 'rgba(253, 224, 71, 0.78)',
    core: '#fef9c3',
  },
  {
    id: 'lime',
    label: 'Lime',
    hex: '#4ade80',
    glow: 'rgba(74, 222, 128, 0.75)',
    core: '#dcfce7',
  },
] as const;

export const COLOR_MAP: Record<NeonColorId, NeonColorDef> = {
  cyan: NEON_COLORS[0],
  magenta: NEON_COLORS[1],
  yellow: NEON_COLORS[2],
  lime: NEON_COLORS[3],
};

export type ObstacleShape = 'circle' | 'square' | 'triangle';

export interface RingLayer {
  shape: ObstacleShape;
  radius: number;
  thickness: number;
  angle: number;
  baseSpeed: number; // rad/s
  direction: 1 | -1;
  mode: 'steady' | 'reverse';
  phase: number;
  reverseFreq: number; // cycles per second for reverse oscillation
  colors: NeonColorId[];
}

export interface Obstacle {
  id: number;
  y: number;
  layers: RingLayer[];
  pattern: 'single' | 'reverse' | 'double' | 'square' | 'triangle';
}

export interface StarCollectible {
  id: number;
  y: number;
  collected: boolean;
  pulsePhase: number;
  radius: number;
}

export interface ColorSwitcher {
  id: number;
  y: number;
  used: boolean;
  angle: number;
  radius: number;
}

export interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  color: string;
  alpha: number;
  life: number;
  maxLife: number;
  gravity: number;
  drag: number;
}

export interface Shockwave {
  x: number;
  y: number;
  radius: number;
  maxRadius: number;
  color: string;
  alpha: number;
  lineWidth: number;
}

export interface TrailPoint {
  x: number;
  y: number;
  radius: number;
  color: string;
  alpha: number;
}

export interface FloatingScore {
  x: number;
  y: number;
  vy: number;
  text: string;
  color: string;
  life: number;
  maxLife: number;
  fontSize?: number;
  isCallout?: boolean;
}

export interface GameSnapshot {
  status: GameStatus;
  score: number;
  highScore: number;
  isNewBest: boolean;
  hasJumped: boolean;
  ballColor: NeonColorId;
}

export const STORAGE_HIGH_SCORE_KEY = 'color-reflex-dash:high-score';
export const STORAGE_MUTED_KEY = 'color-reflex-dash:muted';
