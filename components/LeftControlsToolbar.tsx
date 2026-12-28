import React from 'react';
import {
  GridIcon,
  MaximizeIcon,
  ZoomInIcon,
  ZoomOutIcon,
  UndoIcon,
  RedoIcon,
  SquaresPlusIcon,
  TrashIcon,
} from './icons';

interface LeftControlsToolbarProps {
  showGrid?: boolean;
  zoomPercent?: number;
  onToggleGrid: () => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onResetZoom?: () => void;
  onFitToScreen: () => void;
  onUndo: () => void;
  onRedo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onAutoLayoutNodes: () => void;
  onClearCanvas?: () => void;
  nodesCount: number;
  edgesCount?: number;
  isWorkspaceSyncActive?: boolean;
  focusPathMode?: boolean;
  onToggleFocusPath?: () => void;
  showMinimap?: boolean;
  onToggleMinimap?: () => void;
  canGroupSelected?: boolean;
  onGroupSelected?: () => void;
}

const Divider: React.FC = () => (
  <div className="w-px h-5 bg-white/[0.08] mx-0.5 flex-shrink-0" />
);

const LeftControlsToolbar: React.FC<LeftControlsToolbarProps> = ({
  showGrid = true,
  zoomPercent = 100,
  onToggleGrid,
  onZoomIn,
  onZoomOut,
  onResetZoom,
  onFitToScreen,
  onUndo,
  onRedo,
  canUndo,
  canRedo,
  onAutoLayoutNodes,
  onClearCanvas,
  nodesCount,
  edgesCount = 0,
  isWorkspaceSyncActive = false,
  focusPathMode = false,
  onToggleFocusPath,
  showMinimap = true,
  onToggleMinimap,
  canGroupSelected = false,
  onGroupSelected,
}) => {
  const btnClass =
    'p-2 rounded-lg text-[#9CA3B2] hover:text-[#F3F4F6] hover:bg-white/[0.07] transition-colors duration-150 disabled:opacity-35 disabled:cursor-not-allowed disabled:hover:bg-transparent disabled:hover:text-[#9CA3B2] focus:outline-none focus:ring-1 focus:ring-accent/60';

  return (
    <>
      {/* Subtle bottom-left canvas telemetry */}
      <div className="absolute bottom-5 left-5 z-20 hidden sm:flex items-center gap-2.5 px-3 py-1.5 rounded-lg bg-[#111319]/85 backdrop-blur-md border border-white/[0.07] text-[11px] pointer-events-none select-none shadow-[0_8px_24px_rgba(0,0,0,0.4)]">
        {isWorkspaceSyncActive && (
          <>
            <span className="inline-flex items-center gap-1.5 font-mono text-[#6EE7B7]">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
              MCP Live
            </span>
            <span className="text-white/[0.15]">|</span>
          </>
        )}
        <span className="font-mono text-[#9CA3B2]">
          {nodesCount} {nodesCount === 1 ? 'node' : 'nodes'} · {edgesCount} {edgesCount === 1 ? 'edge' : 'edges'}
        </span>
      </div>

      {/* Subtle bottom-right canvas hint */}
      <div className="absolute bottom-5 right-5 z-20 hidden xl:flex items-center px-3 py-1.5 rounded-lg bg-[#111319]/85 backdrop-blur-md border border-white/[0.07] text-[11px] text-[#646C7E] pointer-events-none select-none shadow-[0_8px_24px_rgba(0,0,0,0.4)]">
        Alt+Drag pan · Scroll zoom
      </div>

      {/* Floating bottom-center frosted studio dock */}
      <div
        role="toolbar"
        aria-label="Canvas controls"
        className="absolute bottom-5 left-1/2 -translate-x-1/2 z-20 flex items-center gap-0.5 px-2 py-1.5 rounded-xl bg-[#13151C]/92 backdrop-blur-md border border-white/[0.09] shadow-[0_12px_36px_rgba(0,0,0,0.58)]"
      >
        <button
          type="button"
          onClick={onToggleGrid}
          className={`${btnClass} ${showGrid ? '!text-[#60A5FA] bg-accent/12 hover:bg-accent/18' : ''}`}
          title="Toggle Dot Grid"
          aria-pressed={showGrid}
          aria-label="Toggle Grid"
        >
          <GridIcon className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={onAutoLayoutNodes}
          className={btnClass}
          title="Auto-Layout Nodes"
          aria-label="Auto-Layout Nodes"
          disabled={nodesCount < 1}
        >
          <SquaresPlusIcon className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={onFitToScreen}
          className={btnClass}
          title="Fit to Screen"
          aria-label="Fit to Screen"
          disabled={nodesCount === 0}
        >
          <MaximizeIcon className="w-4 h-4" />
        </button>

        {(onToggleFocusPath || onToggleMinimap || (canGroupSelected && onGroupSelected)) && (
          <>
            <Divider />
            {onToggleFocusPath && (
              <button
                type="button"
                onClick={onToggleFocusPath}
                className={`px-2 py-1.5 rounded-lg font-mono text-[10.5px] font-medium transition-colors duration-150 ${
                  focusPathMode
                    ? 'text-[#93C5FD] bg-accent/18 ring-1 ring-accent/35'
                    : 'text-[#9CA3B2] hover:text-[#F3F4F6] hover:bg-white/[0.07]'
                }`}
                title="Focus Path Mode (F): highlight upstream/downstream lineage"
                aria-pressed={focusPathMode}
              >
                Path
              </button>
            )}
            {onToggleMinimap && (
              <button
                type="button"
                onClick={onToggleMinimap}
                className={`px-2 py-1.5 rounded-lg font-mono text-[10.5px] font-medium transition-colors duration-150 ${
                  showMinimap
                    ? 'text-[#93C5FD] bg-accent/14 ring-1 ring-accent/25'
                    : 'text-[#9CA3B2] hover:text-[#F3F4F6] hover:bg-white/[0.07]'
                }`}
                title="Toggle Minimap (M)"
                aria-pressed={showMinimap}
              >
                Map
              </button>
            )}
            {canGroupSelected && onGroupSelected && (
              <button
                type="button"
                onClick={onGroupSelected}
                className="px-2 py-1.5 rounded-lg font-mono text-[10.5px] font-medium text-[#93C5FD] bg-white/[0.05] hover:bg-accent/20 border border-white/[0.08] transition-colors"
                title="Group selected nodes into a collapsible epic container"
              >
                Group
              </button>
            )}
          </>
        )}

        <Divider />

        <button
          type="button"
          onClick={onZoomOut}
          className={btnClass}
          title="Zoom Out"
          aria-label="Zoom Out"
        >
          <ZoomOutIcon className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={onResetZoom}
          className="px-2 py-1 rounded-md font-mono text-[11.5px] font-medium text-[#C5CBD8] hover:text-white hover:bg-white/[0.07] transition-colors min-w-[50px] text-center"
          title="Reset Zoom to 100%"
          aria-label="Reset zoom"
        >
          {zoomPercent}%
        </button>
        <button
          type="button"
          onClick={onZoomIn}
          className={btnClass}
          title="Zoom In"
          aria-label="Zoom In"
        >
          <ZoomInIcon className="w-4 h-4" />
        </button>

        <Divider />

        <button
          type="button"
          onClick={onUndo}
          className={btnClass}
          title="Undo (Ctrl/Cmd+Z)"
          aria-label="Undo"
          disabled={!canUndo}
        >
          <UndoIcon className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={onRedo}
          className={btnClass}
          title="Redo (Ctrl/Cmd+Shift+Z)"
          aria-label="Redo"
          disabled={!canRedo}
        >
          <RedoIcon className="w-4 h-4" />
        </button>

        {onClearCanvas && (
          <>
            <Divider />
            <button
              type="button"
              onClick={onClearCanvas}
              className="p-2 rounded-lg text-[#7E8799] hover:text-rose-400 hover:bg-rose-500/10 transition-colors duration-150 disabled:opacity-35 disabled:cursor-not-allowed focus:outline-none focus:ring-1 focus:ring-rose-500/50"
              title="Clear Canvas"
              aria-label="Clear Canvas"
              disabled={nodesCount === 0}
            >
              <TrashIcon className="w-4 h-4" />
            </button>
          </>
        )}
      </div>
    </>
  );
};

export default LeftControlsToolbar;
