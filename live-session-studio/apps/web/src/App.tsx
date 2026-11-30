import React from 'react';
import {
  Video,
  VideoOff,
  Mic,
  PenTool,
  Hand,
  Maximize2,
  Users,
  ShieldCheck,
  Layers,
  Compass,
} from 'lucide-react';
import { useSessionStore } from './store/sessionStore';

export const App: React.FC = () => {
  const {
    sessionId,
    role,
    peerState,
    view,
    toolAccess,
    zoom,
    setRole,
    setZoom,
  } = useSessionStore();

  return (
    <div className="flex flex-col h-screen w-screen bg-neutral-950 text-neutral-100 font-sans select-none overflow-hidden">
      {/* Header bar */}
      <header className="h-14 border-b border-neutral-800 bg-neutral-900/80 backdrop-blur px-4 flex items-center justify-between z-20">
        <div className="flex items-center space-x-3">
          <div className="w-8 h-8 rounded-lg bg-rose-800 flex items-center justify-center font-bold text-white shadow-md shadow-rose-950">
            LS
          </div>
          <div>
            <h1 className="text-sm font-semibold tracking-wide">Live Session Studio</h1>
            <p className="text-xs text-neutral-400">Strictly 1-to-1 Trainer & Learner</p>
          </div>
        </div>

        <div className="flex items-center space-x-3 text-xs">
          <div className="flex items-center space-x-2 bg-neutral-800/80 px-3 py-1.5 rounded-full border border-neutral-700/60">
            <span className="text-neutral-400">Session:</span>
            <span className="font-mono font-medium text-neutral-200">{sessionId}</span>
          </div>

          <div className="flex items-center space-x-2 bg-neutral-800/80 px-3 py-1.5 rounded-full border border-neutral-700/60">
            <span className="text-neutral-400">Role:</span>
            <button
              type="button"
              onClick={() => setRole(role === 'trainer' ? 'learner' : 'trainer')}
              className="font-medium text-rose-400 hover:text-rose-300 transition-colors uppercase tracking-wider"
              title="Click to toggle role preview"
            >
              {role}
            </button>
          </div>

          <div className="flex items-center space-x-1.5 bg-neutral-800/80 px-3 py-1.5 rounded-full border border-neutral-700/60">
            <span
              className={`w-2 h-2 rounded-full ${
                peerState === 'connected'
                  ? 'bg-emerald-500 animate-pulse'
                  : peerState === 'waiting'
                  ? 'bg-amber-400'
                  : 'bg-neutral-500'
              }`}
            />
            <span className="text-neutral-300 capitalize">{peerState}</span>
          </div>

          <div className="flex items-center space-x-1 text-emerald-400 bg-emerald-950/40 px-2.5 py-1 rounded border border-emerald-800/40">
            <ShieldCheck className="w-3.5 h-3.5" />
            <span className="font-mono">Protocol v1</span>
          </div>
        </div>
      </header>

      {/* Main Workspace */}
      <div className="flex-1 flex overflow-hidden relative">
        {/* Left Side: 1-to-1 Video Panel */}
        <aside className="w-72 border-r border-neutral-800/80 bg-neutral-900/50 flex flex-col p-3 space-y-3 z-10">
          <div className="flex items-center justify-between text-xs font-semibold text-neutral-400 uppercase tracking-wider px-1">
            <span className="flex items-center gap-1.5">
              <Users className="w-3.5 h-3.5" /> 1-to-1 Media
            </span>
            <span className="text-neutral-500 text-[10px]">WebRTC</span>
          </div>

          {/* Peer 1: Trainer Tile */}
          <div className="relative aspect-video rounded-lg bg-neutral-900 border border-neutral-800 flex flex-col items-center justify-center overflow-hidden group shadow">
            <div className="absolute top-2 left-2 text-[10px] font-semibold bg-rose-900/80 text-rose-200 px-2 py-0.5 rounded backdrop-blur">
              Trainer
            </div>
            <div className="text-neutral-600 flex flex-col items-center space-y-1">
              <Video className="w-6 h-6 stroke-[1.5]" />
              <span className="text-[11px]">Trainer Camera</span>
            </div>
            <div className="absolute bottom-2 right-2 flex space-x-1 opacity-80 group-hover:opacity-100 transition-opacity">
              <div className="p-1 rounded bg-neutral-800/80 text-neutral-300">
                <Mic className="w-3 h-3" />
              </div>
            </div>
          </div>

          {/* Peer 2: Learner Tile */}
          <div className="relative aspect-video rounded-lg bg-neutral-900 border border-neutral-800 flex flex-col items-center justify-center overflow-hidden group shadow">
            <div className="absolute top-2 left-2 text-[10px] font-semibold bg-blue-900/80 text-blue-200 px-2 py-0.5 rounded backdrop-blur">
              Learner
            </div>
            <div className="text-neutral-600 flex flex-col items-center space-y-1">
              <VideoOff className="w-6 h-6 stroke-[1.5]" />
              <span className="text-[11px]">Learner Camera</span>
            </div>
          </div>

          {/* Session Info card */}
          <div className="mt-auto p-3 rounded-lg bg-neutral-900/90 border border-neutral-800/80 text-xs space-y-2">
            <div className="font-semibold text-neutral-300 flex items-center gap-1.5">
              <Compass className="w-3.5 h-3.5 text-rose-400" />
              <span>World Coordinates</span>
            </div>
            <div className="font-mono text-[11px] text-neutral-400 space-y-1">
              <div>Center: ({view.cx.toFixed(0)}, {view.cy.toFixed(0)})</div>
              <div>View: {view.w.toFixed(0)} × {view.h.toFixed(0)}</div>
              <div>Zoom: {(zoom * 100).toFixed(0)}%</div>
            </div>
          </div>
        </aside>

        {/* Central Infinite Canvas Area */}
        <main className="flex-1 relative bg-[#0c0e14] overflow-hidden flex items-center justify-center">
          {/* Subtle grid pattern representing infinite canvas */}
          <div
            className="absolute inset-0 opacity-20"
            style={{
              backgroundImage: 'radial-gradient(circle, #4f46e5 1px, transparent 1px)',
              backgroundSize: `${32 * zoom}px ${32 * zoom}px`,
            }}
          />

          {/* Centered Canvas Viewport Placeholder */}
          <div className="relative z-0 text-center max-w-md p-8 rounded-2xl bg-neutral-900/70 border border-neutral-800 shadow-2xl backdrop-blur">
            <div className="w-14 h-14 mx-auto mb-4 rounded-xl bg-gradient-to-tr from-rose-600 to-amber-600 flex items-center justify-center text-white shadow-lg">
              <Layers className="w-7 h-7" />
            </div>
            <h2 className="text-lg font-bold text-neutral-100 mb-2">Infinite Synced Canvas</h2>
            <p className="text-xs text-neutral-400 mb-6 leading-relaxed">
              Unbounded world coordinates plane. Real-time synchronization of strokes, images, PDFs, videos, and buckets via Protocol v1 WebSocket.
            </p>

            <div className="flex items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => setZoom(Math.max(0.25, zoom - 0.1))}
                className="px-3 py-1.5 bg-neutral-800 hover:bg-neutral-700 text-xs rounded-lg transition-colors border border-neutral-700"
              >
                Zoom -
              </button>
              <span className="font-mono text-xs text-neutral-300 px-2">
                {(zoom * 100).toFixed(0)}%
              </span>
              <button
                type="button"
                onClick={() => setZoom(Math.min(3.0, zoom + 0.1))}
                className="px-3 py-1.5 bg-neutral-800 hover:bg-neutral-700 text-xs rounded-lg transition-colors border border-neutral-700"
              >
                Zoom +
              </button>
            </div>
          </div>

          {/* Bottom Floating Toolbar */}
          <div className="absolute bottom-6 left-1/2 -translate-x-1/2 bg-neutral-900/90 border border-neutral-800 px-3 py-2 rounded-2xl shadow-xl flex items-center space-x-2 backdrop-blur z-10">
            <button
              type="button"
              className="p-2 rounded-xl bg-rose-600 text-white shadow hover:bg-rose-500 transition-colors"
              title="Pen tool"
            >
              <PenTool className="w-4 h-4" />
            </button>
            <button
              type="button"
              className="p-2 rounded-xl text-neutral-400 hover:text-white hover:bg-neutral-800 transition-colors"
              title="Pan / Hand tool"
            >
              <Hand className="w-4 h-4" />
            </button>
            <div className="w-px h-5 bg-neutral-800 mx-1" />
            <div className="flex items-center space-x-1.5 text-xs text-neutral-400 px-2 font-medium">
              <span className={toolAccess.draw ? 'text-emerald-400' : 'text-neutral-600'}>Draw</span>
              <span>•</span>
              <span className={toolAccess.drag ? 'text-emerald-400' : 'text-neutral-600'}>Drag</span>
              <span>•</span>
              <span className={toolAccess.select ? 'text-emerald-400' : 'text-neutral-600'}>Select</span>
            </div>
            <div className="w-px h-5 bg-neutral-800 mx-1" />
            <button
              type="button"
              onClick={() => setZoom(1.0)}
              className="p-2 rounded-xl text-neutral-400 hover:text-white hover:bg-neutral-800 transition-colors"
              title="Fit to view"
            >
              <Maximize2 className="w-4 h-4" />
            </button>
          </div>
        </main>
      </div>
    </div>
  );
};

export default App;
