import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MessageCircle, Play, RotateCcw, Trophy, Volume2, VolumeX } from 'lucide-react';
import { SoundEngine } from './game/audio';
import { ColorReflexEngine } from './game/engine';
import { COLOR_MAP, GameSnapshot, STORAGE_HIGH_SCORE_KEY } from './game/types';

function getStoredHighScore(): number {
  try {
    const raw = window.localStorage.getItem(STORAGE_HIGH_SCORE_KEY);
    const parsed = raw ? parseInt(raw, 10) : 0;
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  } catch {
    return 0;
  }
}

export default function App() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<ColorReflexEngine | null>(null);
  const soundRef = useRef<SoundEngine | null>(null);
  const gameOverTimeRef = useRef<number>(0);

  const [snapshot, setSnapshot] = useState<GameSnapshot>(() => ({
    status: 'MENU',
    score: 0,
    highScore: getStoredHighScore(),
    isNewBest: false,
    hasJumped: false,
    ballColor: 'cyan',
  }));
  const [muted, setMuted] = useState<boolean>(false);
  const [scoreAnimKey, setScoreAnimKey] = useState<number>(0);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const sound = new SoundEngine();
    soundRef.current = sound;
    setMuted(sound.isMuted());

    const engine = new ColorReflexEngine(canvas, sound, (next) => {
      setSnapshot((prev) => {
        if (next.status === 'GAME_OVER' && prev.status !== 'GAME_OVER') {
          gameOverTimeRef.current = performance.now();
        }
        if (next.score > prev.score) {
          setScoreAnimKey((k) => k + 1);
        }
        return next;
      });
    });
    engineRef.current = engine;
    engine.startLoop();

    const handleResize = () => engine.resize();
    window.addEventListener('resize', handleResize);
    window.addEventListener('orientationchange', handleResize);

    const observer =
      typeof ResizeObserver !== 'undefined' && canvas.parentElement
        ? new ResizeObserver(() => engine.resize())
        : null;
    if (observer && canvas.parentElement) {
      observer.observe(canvas.parentElement);
    }

    return () => {
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('orientationchange', handleResize);
      observer?.disconnect();
      engine.stopLoop();
      engineRef.current = null;
      soundRef.current = null;
    };
  }, []);

  const handleStart = useCallback(() => {
    engineRef.current?.startGame();
  }, []);

  const handleJumpInput = useCallback(() => {
    engineRef.current?.jump();
  }, []);

  const handleToggleMute = useCallback((e: React.MouseEvent | React.PointerEvent) => {
    e.stopPropagation();
    const sound = soundRef.current;
    if (!sound) return;
    setMuted(sound.toggleMute());
  }, []);

  // Keyboard support: Space / ArrowUp / W to jump, Space / Enter to start or replay
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const code = e.code;
      if (code === 'Space' || code === 'ArrowUp' || code === 'KeyW' || code === 'Enter') {
        e.preventDefault();
      }
      if (e.repeat) return;

      if (snapshot.status === 'PLAYING') {
        if (code === 'Space' || code === 'ArrowUp' || code === 'KeyW') {
          handleJumpInput();
        }
      } else if (snapshot.status === 'MENU') {
        if (code === 'Space' || code === 'Enter') {
          handleStart();
        }
      } else if (snapshot.status === 'GAME_OVER') {
        if (
          (code === 'Space' || code === 'Enter') &&
          performance.now() - gameOverTimeRef.current > 360
        ) {
          handleStart();
        }
      }
    };

    window.addEventListener('keydown', onKeyDown, { passive: false });
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [snapshot.status, handleJumpInput, handleStart]);

  const handleCanvasPointerDown = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>) => {
      if (snapshot.status !== 'PLAYING') return;
      e.preventDefault();
      handleJumpInput();
    },
    [snapshot.status, handleJumpInput],
  );

  const whatsappUrl = useMemo(() => {
    const publicGameUrl = 'https://color-reflex-dash.vercel.app';
    const text = `I scored ${snapshot.score} in Color Reflex Dash! Can you beat my high score? Play here: ${publicGameUrl}`;
    return `https://api.whatsapp.com/send?text=${encodeURIComponent(text)}`;
  }, [snapshot.score]);

  const activeColor = COLOR_MAP[snapshot.ballColor];
  const activeColorClass: Record<typeof snapshot.ballColor, string> = {
    cyan: 'bg-cyan-400 shadow-[0_0_10px_rgba(34,211,238,0.8)]',
    magenta: 'bg-pink-500 shadow-[0_0_10px_rgba(236,72,153,0.8)]',
    yellow: 'bg-yellow-400 shadow-[0_0_10px_rgba(250,204,21,0.8)]',
    lime: 'bg-green-400 shadow-[0_0_10px_rgba(74,222,128,0.8)]',
  };

  return (
    <div
      className="relative w-full h-[100dvh] overflow-hidden bg-[#0f172a] select-none"
      onContextMenu={(e) => e.preventDefault()}
    >
      {/* Full-viewport HiDPI arcade canvas */}
      <canvas
        ref={canvasRef}
        onPointerDown={handleCanvasPointerDown}
        className="game-canvas absolute inset-0 w-full h-full cursor-pointer"
        aria-label="Color Reflex Dash game canvas"
      />

      {/* Persistent Mute / Unmute Toggle */}
      <div className="absolute top-0 right-0 z-30 p-4 pt-[max(1rem,env(safe-area-inset-top))] pr-[max(1rem,env(safe-area-inset-right))]">
        <button
          type="button"
          onClick={handleToggleMute}
          onPointerDown={(e) => e.stopPropagation()}
          aria-label={muted ? 'Unmute sound effects' : 'Mute sound effects'}
          title={muted ? 'Unmute' : 'Mute'}
          className="flex h-11 w-11 items-center justify-center rounded-full bg-slate-900/70 text-slate-200 ring-1 ring-slate-700/70 backdrop-blur-sm transition-colors hover:bg-slate-800/90 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 cursor-pointer"
        >
          {muted ? <VolumeX className="h-5 w-5" /> : <Volume2 className="h-5 w-5" />}
        </button>
      </div>

      {/* Active Gameplay HUD */}
      {snapshot.status === 'PLAYING' && (
        <>
          <div className="pointer-events-none absolute top-0 left-0 right-0 z-20 flex flex-col items-center pt-[max(1.1rem,env(safe-area-inset-top))]">
            <div
              key={scoreAnimKey}
              className={`font-mono text-5xl sm:text-6xl font-bold leading-none tracking-tight tabular-nums text-white drop-shadow-[0_4px_18px_rgba(15,23,42,0.85)] ${
                snapshot.score > 0 ? 'score-pop' : ''
              }`}
              aria-label={`Score ${snapshot.score}`}
            >
              {snapshot.score}
            </div>
            <div
              className="mt-1.5 flex items-center gap-1.5 text-xs font-medium tracking-wide text-slate-300/85"
              aria-label={`Best score ${snapshot.highScore}`}
            >
              <span>Best</span>
              <span className="font-mono font-semibold tabular-nums text-yellow-300">
                {snapshot.highScore}
              </span>
            </div>
          </div>

          {!snapshot.hasJumped && (
            <div className="pointer-events-none absolute bottom-0 left-0 right-0 z-20 flex flex-col items-center pb-[max(2.25rem,env(safe-area-inset-bottom))] px-6">
              <p className="hint-pulse text-center text-sm sm:text-base font-medium tracking-wide text-slate-200/90">
                Tap anywhere or press Space to jump
              </p>
              <div className="mt-2.5 flex items-center gap-2 text-xs text-slate-300/85">
                <span
                  className={`inline-block h-2.5 w-2.5 rounded-full ${activeColorClass[snapshot.ballColor]}`}
                  aria-hidden="true"
                />
                <span>Match {activeColor.label} segments to pass</span>
              </div>
            </div>
          )}
        </>
      )}

      {/* Start Screen */}
      {snapshot.status === 'MENU' && (
        <div className="pointer-events-none absolute inset-0 z-20 flex flex-col items-center justify-between px-6 py-[max(2.5rem,env(safe-area-inset-top))] pb-[max(3rem,env(safe-area-inset-bottom))]">
          <div className="overlay-enter mt-6 sm:mt-10 flex flex-col items-center text-center">
            <h1 className="title-neon text-5xl sm:text-6xl font-extrabold tracking-tight leading-[1.02] text-white">
              <span className="bg-gradient-to-r from-cyan-300 via-pink-400 to-yellow-300 bg-clip-text text-transparent">
                Color Reflex
              </span>
              <span className="block text-white">Dash</span>
            </h1>

            <div className="mt-4 flex items-center gap-2.5 text-sm font-medium text-slate-300">
              <span>High Score</span>
              <span aria-hidden="true" className="text-slate-600">
                ·
              </span>
              <span className="font-mono text-base font-bold tabular-nums text-yellow-300">
                {snapshot.highScore}
              </span>
            </div>
          </div>

          <div className="pointer-events-auto overlay-enter flex w-full max-w-xs flex-col items-center gap-5 mb-2">
            <button
              type="button"
              onClick={handleStart}
              className="btn-play-glow flex w-full max-w-[240px] items-center justify-center gap-2.5 rounded-2xl bg-gradient-to-r from-cyan-500 via-sky-500 to-pink-500 px-8 py-4 text-xl font-bold tracking-wide text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300 focus-visible:ring-offset-2 focus-visible:ring-offset-[#0f172a] whitespace-nowrap cursor-pointer"
            >
              <Play className="h-6 w-6 fill-current" />
              <span>PLAY</span>
            </button>

            <p className="text-center text-xs sm:text-sm text-slate-400">
              Tap or Space to jump · Pass matching neon segments
            </p>
          </div>
        </div>
      )}

      {/* Game Over Screen */}
      {snapshot.status === 'GAME_OVER' && (
        <div className="absolute inset-0 z-20 flex items-center justify-center bg-slate-950/60 p-6 backdrop-blur-sm">
          <div className="overlay-enter flex w-full max-w-sm flex-col items-center rounded-3xl bg-slate-900/90 px-7 py-8 ring-1 ring-slate-700/70 shadow-2xl">
            <h2 className="text-3xl font-extrabold tracking-tight text-white">Game Over</h2>

            <div className="mt-6 grid w-full grid-cols-2 divide-x divide-slate-800 py-2">
              <div className="flex flex-col items-center pr-4">
                <span className="text-xs font-medium tracking-wide text-slate-400">Score</span>
                <span className="mt-1 font-mono text-4xl font-bold tabular-nums text-white">
                  {snapshot.score}
                </span>
              </div>

              <div className="flex flex-col items-center pl-4">
                <span className="flex items-center gap-1 text-xs font-medium tracking-wide text-slate-400">
                  <Trophy className="h-3.5 w-3.5 text-yellow-400" />
                  <span>Best</span>
                </span>
                <span className="mt-1 font-mono text-4xl font-bold tabular-nums text-yellow-300">
                  {snapshot.highScore}
                </span>
              </div>
            </div>

            {snapshot.isNewBest && (
              <p className="mt-2 text-xs font-semibold tracking-wide text-yellow-300">
                New High Score
              </p>
            )}

            <div className="mt-7 flex w-full flex-col gap-3">
              <button
                type="button"
                onClick={handleStart}
                className="btn-play-glow flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-cyan-500 via-sky-500 to-pink-500 px-6 py-3.5 text-base font-bold tracking-wide text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300 whitespace-nowrap cursor-pointer"
              >
                <RotateCcw className="h-5 w-5" />
                <span>PLAY AGAIN</span>
              </button>

              <a
                href={whatsappUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="btn-whatsapp flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-5 py-3.5 text-sm font-semibold text-white hover:bg-emerald-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300 whitespace-nowrap"
              >
                <MessageCircle className="h-5 w-5 shrink-0" />
                <span className="truncate">Challenge Friends on WhatsApp</span>
              </a>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
