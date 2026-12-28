import React, { useEffect, useMemo, useRef, useState } from 'react';
import { NODE_STATUS_CONFIG } from '../constants';
import { AutopilotState, NodeData, NodeStatus, Project, WorkspaceRegistration } from '../types';
import { SearchIcon } from './icons';

export interface CommandPaletteProps {
  isOpen: boolean;
  onClose: () => void;
  nodes: NodeData[];
  projects: Project[];
  currentProjectId: string | null;
  workspaces: WorkspaceRegistration[];
  autopilotState: AutopilotState;
  focusPathMode: boolean;
  showMinimap: boolean;
  isWorkspaceSyncActive: boolean;
  onSelectView: (view: 'canvas' | 'waves' | 'timeline') => void;
  onToggleAutopilot: () => void;
  onCheckAllDrift: () => void;
  onCopyWavePrompt: () => void;
  onToggleFocusPath: () => void;
  onToggleMinimap: () => void;
  onCreateNode: () => void;
  onGroupSelected: () => void;
  onAutoLayout: () => void;
  onFitView: () => void;
  onExportMarkdown: () => void;
  onJumpToNode: (nodeId: string) => void;
  onSwitchProject: (projectId: string) => void;
  onSwitchWorkspace: (workspacePath: string) => void;
}

interface PaletteEntry {
  id: string;
  section: 'Commands' | 'Nodes' | 'Projects & Workspaces';
  label: string;
  hint?: string;
  dotColor?: string;
  keywords?: string;
  action: () => void;
}

const CommandPalette: React.FC<CommandPaletteProps> = ({
  isOpen,
  onClose,
  nodes,
  projects,
  currentProjectId,
  workspaces,
  autopilotState,
  focusPathMode,
  showMinimap,
  isWorkspaceSyncActive,
  onSelectView,
  onToggleAutopilot,
  onCheckAllDrift,
  onCopyWavePrompt,
  onToggleFocusPath,
  onToggleMinimap,
  onCreateNode,
  onGroupSelected,
  onAutoLayout,
  onFitView,
  onExportMarkdown,
  onJumpToNode,
  onSwitchProject,
  onSwitchWorkspace,
}) => {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isOpen) {
      setQuery('');
      setActiveIndex(0);
      window.setTimeout(() => inputRef.current?.focus(), 10);
    }
  }, [isOpen]);

  const entries = useMemo<PaletteEntry[]>(() => {
    const commands: PaletteEntry[] = [
      { id: 'v-canvas', section: 'Commands', label: 'Switch to Canvas View', hint: 'View', action: () => onSelectView('canvas') },
      { id: 'v-waves', section: 'Commands', label: 'Switch to Waves Board View', hint: 'View', action: () => onSelectView('waves') },
      { id: 'v-timeline', section: 'Commands', label: 'Switch to Timeline View', hint: 'View', action: () => onSelectView('timeline') },
      {
        id: 'c-autopilot',
        section: 'Commands',
        label: autopilotState === 'paused' ? 'Resume Autopilot' : 'Pause Autopilot',
        hint: isWorkspaceSyncActive ? 'Mission' : 'Sync required',
        dotColor: autopilotState === 'paused' ? '#FBBF24' : '#34D399',
        action: onToggleAutopilot,
      },
      { id: 'c-drift', section: 'Commands', label: 'Check All Drift (Passive)', hint: 'Repo', action: onCheckAllDrift },
      { id: 'c-prompt', section: 'Commands', label: 'Copy Active Wave Prompt', hint: 'T3 Code', action: onCopyWavePrompt },
      {
        id: 'c-focus',
        section: 'Commands',
        label: focusPathMode ? 'Disable Focus Path Mode' : 'Enable Focus Path Mode',
        hint: 'F',
        action: onToggleFocusPath,
      },
      {
        id: 'c-map',
        section: 'Commands',
        label: showMinimap ? 'Hide Minimap' : 'Show Minimap',
        hint: 'M',
        action: onToggleMinimap,
      },
      { id: 'c-new', section: 'Commands', label: 'Create New Node', hint: 'Canvas', action: onCreateNode },
      { id: 'c-group', section: 'Commands', label: 'Group Selected Nodes', hint: 'Epic', action: onGroupSelected },
      { id: 'c-layout', section: 'Commands', label: 'Auto-Layout DAG', hint: 'Canvas', action: onAutoLayout },
      { id: 'c-fit', section: 'Commands', label: 'Fit Canvas to Screen', hint: 'Canvas', action: onFitView },
      { id: 'c-export', section: 'Commands', label: 'Export Markdown Spec (.md)', hint: 'Spec', action: onExportMarkdown },
    ];

    const nodeEntries: PaletteEntry[] = nodes.map((node) => {
      const cfg = NODE_STATUS_CONFIG[node.status] || NODE_STATUS_CONFIG[NodeStatus.ToDo];
      const badge =
        node.drift?.status === 'missing'
          ? 'MISSING'
          : node.drift?.status === 'drifted'
          ? 'DRIFT'
          : node.claim?.agentId || node.status;
      return {
        id: `node-${node.id}`,
        section: 'Nodes',
        label: node.title,
        hint: badge,
        dotColor: cfg.dotColor,
        keywords: `${node.description || ''} ${(node.tags || []).join(' ')}`,
        action: () => onJumpToNode(node.id),
      };
    });

    const projectEntries: PaletteEntry[] = projects.map((project) => ({
      id: `proj-${project.id}`,
      section: 'Projects & Workspaces',
      label: project.name,
      hint: project.id === currentProjectId ? 'Active project' : 'Switch project',
      action: () => onSwitchProject(project.id),
    }));

    const wsEntries: PaletteEntry[] = workspaces.map((ws) => ({
      id: `ws-${ws.id}`,
      section: 'Projects & Workspaces',
      label: `Workspace: ${ws.name}`,
      hint: ws.workspacePath,
      keywords: ws.workspacePath,
      action: () => onSwitchWorkspace(ws.workspacePath),
    }));

    return [...commands, ...nodeEntries, ...projectEntries, ...wsEntries];
  }, [
    nodes,
    projects,
    currentProjectId,
    workspaces,
    autopilotState,
    focusPathMode,
    showMinimap,
    isWorkspaceSyncActive,
    onSelectView,
    onToggleAutopilot,
    onCheckAllDrift,
    onCopyWavePrompt,
    onToggleFocusPath,
    onToggleMinimap,
    onCreateNode,
    onGroupSelected,
    onAutoLayout,
    onFitView,
    onExportMarkdown,
    onJumpToNode,
    onSwitchProject,
    onSwitchWorkspace,
  ]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return entries;
    return entries.filter((entry) =>
      `${entry.label} ${entry.hint || ''} ${entry.keywords || ''}`.toLowerCase().includes(q)
    );
  }, [entries, query]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  if (!isOpen) return null;

  const sections: Array<PaletteEntry['section']> = ['Commands', 'Nodes', 'Projects & Workspaces'];

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((prev) => (filtered.length > 0 ? (prev + 1) % filtered.length : 0));
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) => (filtered.length > 0 ? (prev - 1 + filtered.length) % filtered.length : 0));
      return;
    }
    if (e.key === 'Enter' && filtered[activeIndex]) {
      e.preventDefault();
      const target = filtered[activeIndex];
      onClose();
      target.action();
    }
  };

  let flatCursor = -1;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-start justify-center pt-[12vh] px-4"
      onMouseDown={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Command palette"
    >
      <div
        className="w-full max-w-xl rounded-2xl bg-[#13151D]/98 border border-white/[0.12] shadow-[0_28px_80px_rgba(0,0,0,0.75)] overflow-hidden"
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        <div className="px-4 py-3 border-b border-white/[0.08] flex items-center gap-2.5">
          <SearchIcon className="w-4 h-4 text-[#7E8799] flex-shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Jump to node, wave view, action, or workspace..."
            className="flex-1 bg-transparent text-[13.5px] text-[#F3F4F6] placeholder-[#646C7E] focus:outline-none"
          />
          <kbd className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-white/[0.06] border border-white/[0.1] text-[#8E96A8]">
            ESC
          </kbd>
        </div>

        <div className="max-h-[56vh] overflow-y-auto p-2 space-y-2">
          {filtered.length === 0 ? (
            <div className="py-8 text-center text-[12.5px] text-[#6E778B]">
              No matching commands or nodes for &ldquo;{query}&rdquo;
            </div>
          ) : (
            sections.map((section) => {
              const items = filtered.filter((item) => item.section === section);
              if (items.length === 0) return null;
              return (
                <div key={section} className="space-y-0.5">
                  <div className="px-2.5 py-1 text-[10px] font-medium uppercase tracking-wider text-[#646C7E]">
                    {section}
                  </div>
                  {items.map((item) => {
                    flatCursor += 1;
                    const idx = flatCursor;
                    const isActive = idx === activeIndex;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onMouseEnter={() => setActiveIndex(idx)}
                        onClick={() => {
                          onClose();
                          item.action();
                        }}
                        className={`w-full px-3 py-2 rounded-lg flex items-center justify-between gap-3 text-left transition-colors ${
                          isActive ? 'bg-accent/20 text-white' : 'text-[#D5DAE5] hover:bg-white/[0.05]'
                        }`}
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          {item.dotColor && (
                            <span
                              className="w-2 h-2 rounded-full flex-shrink-0"
                              style={{ backgroundColor: item.dotColor }}
                            />
                          )}
                          <span className="text-[12.5px] font-medium truncate">{item.label}</span>
                        </span>
                        {item.hint && (
                          <span className="font-mono text-[10px] text-[#8E96A8] truncate max-w-[180px] flex-shrink-0">
                            {item.hint}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};

export default CommandPalette;
