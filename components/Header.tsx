import React, { useState, useRef, useEffect } from 'react';
import {
  PlusIcon,
  AppIcon,
  GithubIcon,
  CogIcon,
  SearchIcon,
  XMarkIcon,
  ChevronDownIcon,
  CheckIcon,
  DocumentTextIcon,
  SidebarRightIcon,
} from './icons';
import { User, Project, WorkspaceRegistration } from '../types';
import { isSafeHttpUrl } from '../services/urlUtils';

interface HeaderProps {
  onCreateNode: () => void;
  onSettingsClick: () => void;
  onExportMarkdown?: () => void;
  currentUser: User | null;
  projects?: Project[];
  currentProjectId?: string | null;
  currentProjectName?: string;
  currentProjectRepoUrl?: string;
  currentProjectTeamAvatars?: string[];
  onSwitchProject?: (projectId: string) => void;
  nodeSearchQuery?: string;
  onNodeSearchChange?: (value: string) => void;
  nodesCount?: number;
  filteredNodesCount?: number;
  isRightPanelOpen?: boolean;
  onToggleRightPanel?: () => void;
  onOpenCommandPalette?: () => void;
  workspaces?: WorkspaceRegistration[];
  activeStorePath?: string;
  onSwitchWorkspace?: (workspacePath: string) => void;
  onSwitchToDefaultStore?: () => void;
}

const Header: React.FC<HeaderProps> = ({
  onCreateNode,
  onSettingsClick,
  onExportMarkdown,
  currentUser,
  projects = [],
  currentProjectId = null,
  currentProjectName,
  currentProjectRepoUrl,
  currentProjectTeamAvatars = [],
  onSwitchProject,
  nodeSearchQuery = '',
  onNodeSearchChange,
  nodesCount = 0,
  filteredNodesCount = 0,
  isRightPanelOpen = true,
  onToggleRightPanel,
  onOpenCommandPalette,
  workspaces = [],
  activeStorePath,
  onSwitchWorkspace,
  onSwitchToDefaultStore,
}) => {
  const [isProjectMenuOpen, setIsProjectMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isProjectMenuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setIsProjectMenuOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsProjectMenuOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, [isProjectMenuOpen]);

  const iconButtonClass =
    'w-8 h-8 rounded-lg flex items-center justify-center text-[#8E96A8] hover:text-[#F3F4F6] hover:bg-white/[0.07] transition-colors duration-150 focus:outline-none focus:ring-1 focus:ring-accent/60';

  const hasSearchQuery = nodeSearchQuery.trim().length > 0;

  return (
    <header className="h-[52px] flex items-center justify-between gap-4 px-4 bg-[#101116]/95 backdrop-blur-md border-b border-white/[0.07] flex-shrink-0 z-30">
      {/* Left: Brand + Project Switcher */}
      <div className="flex items-center gap-2.5 min-w-0 flex-shrink-0">
        <div className="flex items-center gap-2 flex-shrink-0">
          <AppIcon className="w-7 h-7 flex-shrink-0" />
          <span className="text-[14px] font-semibold tracking-tight text-[#F3F4F6]">
            CogniCraft
          </span>
        </div>

        <span className="text-white/[0.16] text-base font-light select-none">/</span>

        <div className="relative" ref={menuRef}>
          <button
            type="button"
            onClick={() => setIsProjectMenuOpen((open) => !open)}
            className="flex items-center gap-1.5 max-w-[240px] px-2.5 py-1 rounded-lg hover:bg-white/[0.06] text-[13px] font-medium text-[#D5DAE5] hover:text-white transition-colors"
            title="Switch project"
            aria-haspopup="listbox"
            aria-expanded={isProjectMenuOpen}
          >
            <span className="truncate">{currentProjectName || 'Select project'}</span>
            <ChevronDownIcon className="w-3.5 h-3.5 text-[#7E8799] flex-shrink-0" />
          </button>

          {isProjectMenuOpen && (
            <div className="absolute left-0 top-full mt-1.5 w-64 rounded-xl bg-[#151720]/98 backdrop-blur-md border border-white/[0.1] shadow-[0_18px_48px_rgba(0,0,0,0.65)] p-1.5 z-50 animate-fadeIn">
              <div className="px-2.5 py-1.5 text-[10.5px] font-medium uppercase tracking-wider text-[#646C7E]">
                Projects
              </div>
              <div className="max-h-56 overflow-y-auto space-y-0.5">
                {projects.map((project) => {
                  const isActive = project.id === currentProjectId;
                  return (
                    <button
                      key={project.id}
                      type="button"
                      onClick={() => {
                        onSwitchProject?.(project.id);
                        setIsProjectMenuOpen(false);
                      }}
                      className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-[12.5px] text-left transition-colors ${
                        isActive
                          ? 'bg-accent/15 text-[#F3F4F6]'
                          : 'text-[#B4BCCB] hover:bg-white/[0.06] hover:text-white'
                      }`}
                    >
                      <span className="truncate">{project.name}</span>
                      {isActive && <CheckIcon className="w-3.5 h-3.5 text-accent flex-shrink-0" />}
                    </button>
                  );
                })}
              </div>
              <div className="mt-1 pt-1 border-t border-white/[0.07]">
                {(workspaces.length > 0 || onSwitchToDefaultStore) && (
                  <div className="mb-1 pb-1 border-b border-white/[0.07] space-y-0.5">
                    <div className="px-2.5 py-1 text-[10px] font-medium uppercase tracking-wider text-[#646C7E]">
                      Workspaces
                    </div>
                    {onSwitchToDefaultStore && (
                      <button
                        type="button"
                        onClick={() => {
                          onSwitchToDefaultStore();
                          setIsProjectMenuOpen(false);
                        }}
                        className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-[12px] text-left transition-colors ${
                          !activeStorePath || activeStorePath.endsWith('store.json')
                            ? 'bg-emerald-500/12 text-emerald-200'
                            : 'text-[#B4BCCB] hover:bg-white/[0.06] hover:text-white'
                        }`}
                      >
                        <span className="truncate">Shared Studio Store</span>
                        {(!activeStorePath || activeStorePath.endsWith('store.json')) && (
                          <CheckIcon className="w-3.5 h-3.5 text-emerald-400 flex-shrink-0" />
                        )}
                      </button>
                    )}
                    {workspaces.map((ws) => {
                      const isCurrentWs =
                        Boolean(activeStorePath) &&
                        activeStorePath!.toLowerCase() === ws.storePath.toLowerCase();
                      return (
                        <button
                          key={ws.id}
                          type="button"
                          onClick={() => {
                            onSwitchWorkspace?.(ws.workspacePath);
                            setIsProjectMenuOpen(false);
                          }}
                          title={ws.workspacePath}
                          className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-[12px] text-left transition-colors ${
                            isCurrentWs
                              ? 'bg-emerald-500/12 text-emerald-200'
                              : 'text-[#B4BCCB] hover:bg-white/[0.06] hover:text-white'
                          }`}
                        >
                          <span className="truncate">{ws.name}</span>
                          {isCurrentWs && (
                            <CheckIcon className="w-3.5 h-3.5 text-emerald-400 flex-shrink-0" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setIsProjectMenuOpen(false);
                    onSettingsClick();
                  }}
                  className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-[12.5px] text-[#9CA3B2] hover:text-white hover:bg-white/[0.06] transition-colors"
                >
                  <PlusIcon className="w-3.5 h-3.5" />
                  <span>Manage / New Project</span>
                </button>
              </div>
            </div>
          )}
        </div>

        {currentProjectRepoUrl && isSafeHttpUrl(currentProjectRepoUrl) && (
          <a
            href={currentProjectRepoUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="w-7 h-7 rounded-md flex items-center justify-center text-[#7E8799] hover:text-[#F3F4F6] hover:bg-white/[0.06] transition-colors flex-shrink-0"
            title="Open GitHub Repository"
            aria-label="Go to GitHub Repository"
          >
            <GithubIcon className="w-4 h-4" />
          </a>
        )}
      </div>

      {/* Center: Search */}
      <div className="flex-1 flex justify-center min-w-0">
        {onNodeSearchChange && (
          <div className="w-full max-w-sm flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-[#161820] border border-white/[0.07] focus-within:border-accent/60 focus-within:bg-[#181B24] transition-colors">
            <SearchIcon className="w-3.5 h-3.5 text-[#646C7E] flex-shrink-0" />
            <input
              type="text"
              value={nodeSearchQuery}
              onChange={(e) => onNodeSearchChange(e.target.value)}
              placeholder="Search nodes, tags, descriptions..."
              className="w-full bg-transparent text-[12.5px] text-[#F3F4F6] placeholder-[#646C7E] focus:outline-none"
              aria-label="Search nodes"
            />
            {hasSearchQuery ? (
              <>
                <span className="font-mono text-[10.5px] text-[#7E8799] flex-shrink-0">
                  {filteredNodesCount}/{nodesCount}
                </span>
                <button
                  type="button"
                  onClick={() => onNodeSearchChange('')}
                  className="text-[#646C7E] hover:text-[#F3F4F6] flex-shrink-0"
                  aria-label="Clear search"
                >
                  <XMarkIcon className="w-3.5 h-3.5" />
                </button>
              </>
            ) : (
              onOpenCommandPalette && (
                <button
                  type="button"
                  onClick={onOpenCommandPalette}
                  className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.09] text-[#8E96A8] hover:text-[#F3F4F6] transition-colors flex-shrink-0"
                  title="Open Command Palette (Ctrl/Cmd+K)"
                  aria-label="Open Command Palette"
                >
                  ⌘K
                </button>
              )
            )}
          </div>
        )}
      </div>

      {/* Right: Team, Export, Primary CTA, Controls */}
      <div className="flex items-center gap-2 flex-shrink-0">
        {currentProjectTeamAvatars.length > 0 && (
          <div className="hidden md:flex -space-x-1.5 items-center mr-1">
            {currentProjectTeamAvatars.map((avatarUrl, index) => (
              <img
                key={index}
                src={avatarUrl}
                alt={`Team member ${index + 1}`}
                className="w-6 h-6 rounded-full ring-2 ring-[#101116] object-cover"
                style={{ zIndex: currentProjectTeamAvatars.length - index }}
                title="Project collaborator"
              />
            ))}
          </div>
        )}

        {onExportMarkdown && (
          <button
            type="button"
            onClick={onExportMarkdown}
            disabled={!currentProjectId || nodesCount === 0}
            className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.09] text-[12.5px] font-medium text-[#D5DAE5] hover:text-white transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
            title="Export Markdown spec for T3 Code or any IDE"
          >
            <DocumentTextIcon className="w-3.5 h-3.5 text-[#9CA3B2]" />
            <span>Export .md</span>
          </button>
        )}

        <button
          type="button"
          onClick={onCreateNode}
          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#F3F4F6] hover:bg-white text-[#0B0C0F] text-[12.5px] font-semibold shadow-sm transition-colors focus:outline-none focus:ring-2 focus:ring-white/40"
          title="Create New Node"
        >
          <PlusIcon className="w-3.5 h-3.5" />
          <span>New Node</span>
        </button>

        <div className="w-px h-5 bg-white/[0.08] mx-0.5" />

        <button
          type="button"
          onClick={onSettingsClick}
          className={iconButtonClass}
          title="Settings"
          aria-label="Settings"
        >
          <CogIcon className="w-[18px] h-[18px]" />
        </button>

        {onToggleRightPanel && (
          <button
            type="button"
            onClick={onToggleRightPanel}
            className={`${iconButtonClass} ${isRightPanelOpen ? '!text-[#F3F4F6] bg-white/[0.08]' : ''}`}
            title={isRightPanelOpen ? 'Hide side panel' : 'Show side panel'}
            aria-label={isRightPanelOpen ? 'Hide side panel' : 'Show side panel'}
            aria-pressed={isRightPanelOpen}
          >
            <SidebarRightIcon className="w-[17px] h-[17px]" />
          </button>
        )}

        {currentUser && (
          <button
            type="button"
            onClick={onSettingsClick}
            className="ml-0.5 rounded-full focus:outline-none focus:ring-2 focus:ring-accent/60"
            title={`Signed in as ${currentUser.username}`}
            aria-label="Account settings"
          >
            <img
              src={currentUser.avatarUrl}
              alt={`${currentUser.username}'s avatar`}
              className="w-7 h-7 rounded-full ring-1 ring-white/[0.14] object-cover"
            />
          </button>
        )}
      </div>
    </header>
  );
};

export default Header;
