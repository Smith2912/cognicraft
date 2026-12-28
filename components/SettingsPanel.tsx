import React, { useState, useEffect } from 'react';
import {
  PlusIcon,
  LogoutIcon,
  GithubIcon,
  TrashIcon,
  CogIcon as EditIcon,
  UserCircleIcon,
  FolderIcon,
  ArrowDownTrayIcon,
  AcademicCapIcon,
  DocumentTextIcon,
  CheckIcon,
  ClipboardIcon,
  XMarkIcon,
  ArrowUpRightIcon,
} from './icons';
import { User, Project, AiAction, PlanProposal } from '../types';
import { isSafeHttpUrl } from '../services/urlUtils';

type SettingsTab = 'projects' | 'export' | 'account' | 'automation';

interface EditableProjectDetails {
  name: string;
  githubRepoUrl: string;
  teamMemberUsernames: string;
}

interface EditableTeamMember {
  username: string;
  role: 'editor' | 'viewer';
}

interface SettingsPanelProps {
  isOpen: boolean;
  onClose: () => void;
  currentUser: User | null;
  isBackendAuthenticated: boolean;
  onGitHubOAuthLogin: () => void;
  onLogin: (username: string) => void;
  onLogout: () => void;
  projects: Project[];
  currentProjectId: string | null;
  onCreateProject: (projectName: string) => void;
  onSwitchProject: (projectId: string) => void;
  onDeleteProject: (projectId: string) => void;
  onUpdateProjectDetails: (
    projectId: string,
    updates: Partial<Pick<Project, 'name' | 'githubRepoUrl' | 'teamMemberUsernames' | 'teamMembers'>>
  ) => void;
  onExportMarkdown: () => void;
  onCopyMarkdown?: () => void;
  currentNodesCount: number;
  currentEdgesCount?: number;
  recentOpenclawActions: Array<{ action: string; payload?: any; timestamp: number }>;
  requireAiApproval: boolean;
  onToggleAiApproval: (value: boolean) => void;
  pendingAiActions: Array<{ id: string; projectId: string; actions: AiAction[] }>;
  onApplyPendingAiAction: (pendingId: string) => void;
  onDismissPendingAiAction: (pendingId: string) => void;
  workspaceProposals?: PlanProposal[];
  onReviewWorkspaceProposal?: (proposalId: string, decision: 'approve' | 'reject') => void;
}

const SPEC_CONVENTIONS = [
  { pattern: 'Technology Stack', section: '1. Core Technologies' },
  { pattern: 'Data Model: <Entity>', section: '2. Data Models' },
  { pattern: 'API: <METHOD /path>', section: '3. API Endpoints' },
  { pattern: 'Authentication Strategy', section: '4. Auth & RBAC' },
  { pattern: 'Key Considerations', section: '6. Considerations' },
];

const SettingsPanel = ({
  isOpen,
  onClose,
  currentUser,
  isBackendAuthenticated,
  onGitHubOAuthLogin,
  onLogin,
  onLogout,
  projects,
  currentProjectId,
  onCreateProject,
  onSwitchProject,
  onDeleteProject,
  onUpdateProjectDetails,
  onExportMarkdown,
  onCopyMarkdown,
  currentNodesCount,
  currentEdgesCount = 0,
  recentOpenclawActions,
  requireAiApproval,
  onToggleAiApproval,
  pendingAiActions,
  onApplyPendingAiAction,
  onDismissPendingAiAction,
  workspaceProposals = [],
  onReviewWorkspaceProposal,
}: SettingsPanelProps): React.JSX.Element | null => {
  const [activeTab, setActiveTab] = useState<SettingsTab>('projects');
  const [githubUsername, setGithubUsername] = useState('');
  const [newProjectName, setNewProjectName] = useState('');
  const [editingProjectId, setEditingProjectId] = useState<string | null>(null);
  const [editableProjectData, setEditableProjectData] = useState<EditableProjectDetails>({
    name: '',
    githubRepoUrl: '',
    teamMemberUsernames: '',
  });
  const [editableTeamMembers, setEditableTeamMembers] = useState<EditableTeamMember[]>([]);
  const [copiedId, setCopiedId] = useState(false);
  const [copiedSpec, setCopiedSpec] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handleEsc);
    return () => document.removeEventListener('keydown', handleEsc);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleCopyProjectId = () => {
    if (!currentProjectId) return;
    navigator.clipboard?.writeText(currentProjectId).then(() => {
      setCopiedId(true);
      window.setTimeout(() => setCopiedId(false), 1800);
    }).catch(() => {});
  };

  const handleCopySpec = () => {
    onCopyMarkdown?.();
    setCopiedSpec(true);
    window.setTimeout(() => setCopiedSpec(false), 1800);
  };

  const handleLoginClick = () => {
    if (githubUsername.trim()) {
      onLogin(githubUsername.trim());
      setGithubUsername('');
    }
  };

  const handleCreateProjectClick = () => {
    if (newProjectName.trim()) {
      onCreateProject(newProjectName.trim());
      setNewProjectName('');
    }
  };

  const handleEditProject = (project: Project) => {
    setEditingProjectId(project.id);
    setEditableProjectData({
      name: project.name,
      githubRepoUrl: project.githubRepoUrl || '',
      teamMemberUsernames: (project.teamMemberUsernames || []).join(', '),
    });
    const members = project.teamMembers?.length
      ? project.teamMembers
      : (project.teamMemberUsernames || []).map((username) => ({ username, role: 'editor' as const }));
    setEditableTeamMembers(members);
  };

  const handleSaveProjectDetails = () => {
    if (!editingProjectId) return;
    const usernamesArray = editableProjectData.teamMemberUsernames
      .split(',')
      .map((u) => u.trim())
      .filter(Boolean);

    const normalizedMembers = editableTeamMembers.length
      ? editableTeamMembers
          .map((member) => ({ username: member.username.trim(), role: member.role }))
          .filter((member) => member.username)
      : usernamesArray.map((username) => ({ username, role: 'editor' as const }));

    onUpdateProjectDetails(editingProjectId, {
      name: editableProjectData.name.trim() || 'Untitled Project',
      githubRepoUrl: editableProjectData.githubRepoUrl.trim(),
      teamMemberUsernames: normalizedMembers.map((m) => m.username),
      teamMembers: normalizedMembers,
    });
    setEditingProjectId(null);
  };

  const navItems: Array<{ id: SettingsTab; label: string; icon: React.ReactNode; badge?: number }> = [
    { id: 'projects', label: 'Projects', icon: <FolderIcon className="w-4 h-4" /> },
    { id: 'export', label: 'Export & Spec', icon: <DocumentTextIcon className="w-4 h-4" /> },
    { id: 'account', label: 'Account & Sync', icon: <UserCircleIcon className="w-4 h-4" /> },
    {
      id: 'automation',
      label: 'AI & Automation',
      icon: <AcademicCapIcon className="w-4 h-4" />,
      badge: pendingAiActions.length || undefined,
    },
  ];

  const inputClass =
    'w-full px-3 py-2 bg-[#161820] border border-white/[0.08] rounded-lg text-[12.5px] text-[#F3F4F6] placeholder-[#646C7E] focus:outline-none focus:border-accent/60 transition-colors';

  return (
    <div
      className="fixed inset-0 bg-[#050608]/75 backdrop-blur-sm flex items-center justify-center z-50 p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-panel-title"
    >
      <div
        className="w-full max-w-3xl h-[600px] max-h-[86vh] bg-[#12141B] border border-white/[0.09] rounded-2xl shadow-[0_24px_64px_rgba(0,0,0,0.72)] flex overflow-hidden animate-fadeInScaleUp"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Left Navigation */}
        <nav className="w-48 bg-[#0E1016] border-r border-white/[0.07] p-3 flex flex-col flex-shrink-0">
          <div className="px-2.5 pt-1 pb-3">
            <h2 id="settings-panel-title" className="text-[13px] font-semibold text-[#F3F4F6]">
              Settings
            </h2>
            <p className="text-[11px] text-[#646C7E] mt-0.5">Workspace & export</p>
          </div>
          <div className="space-y-0.5 flex-1">
            {navItems.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-[12.5px] font-medium transition-colors ${
                    active
                      ? 'bg-white/[0.08] text-[#F3F4F6]'
                      : 'text-[#8E96A8] hover:text-[#E5E7EB] hover:bg-white/[0.04]'
                  }`}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <span className={active ? 'text-[#60A5FA]' : 'text-[#646C7E]'}>{item.icon}</span>
                    <span className="truncate">{item.label}</span>
                  </span>
                  {item.badge !== undefined && (
                    <span className="px-1.5 py-0.5 rounded-full bg-amber-500/20 text-amber-300 font-mono text-[10px] leading-none">
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
          <div className="pt-2 border-t border-white/[0.06] px-2.5 text-[10.5px] text-[#646C7E]">
            Press <kbd className="font-mono px-1 py-0.5 rounded bg-white/[0.06] text-[#9CA3B2]">Esc</kbd> to close
          </div>
        </nav>

        {/* Right Content */}
        <div className="flex-1 flex flex-col min-w-0">
          {/* Content Header */}
          <div className="h-14 px-6 border-b border-white/[0.07] flex items-center justify-between flex-shrink-0">
            <div>
              <h3 className="text-[14px] font-semibold text-[#F3F4F6]">
                {navItems.find((n) => n.id === activeTab)?.label}
              </h3>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="w-8 h-8 rounded-lg flex items-center justify-center text-[#7E8799] hover:text-white hover:bg-white/[0.07] transition-colors"
              aria-label="Close settings panel"
            >
              <XMarkIcon className="w-4 h-4" />
            </button>
          </div>

          {/* Tab Body */}
          <div className="flex-1 overflow-y-auto p-6 space-y-5 min-h-0">
            {/* PROJECTS TAB */}
            {activeTab === 'projects' && (
              <>
                <div className="flex items-center justify-between gap-3 p-3 rounded-xl bg-[#161820] border border-white/[0.07]">
                  <div className="min-w-0">
                    <div className="text-[10.5px] font-medium uppercase tracking-wider text-[#646C7E]">
                      Active Project ID
                    </div>
                    <div className="font-mono text-[12px] text-[#C5CBD8] truncate mt-0.5">
                      {currentProjectId || 'No project selected'}
                    </div>
                  </div>
                  {currentProjectId && (
                    <button
                      type="button"
                      onClick={handleCopyProjectId}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.09] border border-white/[0.08] text-[11.5px] font-medium text-[#D5DAE5] transition-colors flex-shrink-0"
                    >
                      {copiedId ? <CheckIcon className="w-3.5 h-3.5 text-emerald-400" /> : <ClipboardIcon className="w-3.5 h-3.5" />}
                      <span>{copiedId ? 'Copied' : 'Copy'}</span>
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={newProjectName}
                    onChange={(e) => setNewProjectName(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && handleCreateProjectClick()}
                    placeholder="New project name..."
                    className={inputClass}
                    aria-label="New project name"
                  />
                  <button
                    type="button"
                    onClick={handleCreateProjectClick}
                    disabled={!newProjectName.trim()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#F3F4F6] hover:bg-white text-[#0B0C0F] text-[12.5px] font-semibold transition-colors disabled:opacity-35 flex-shrink-0"
                  >
                    <PlusIcon className="w-3.5 h-3.5" />
                    <span>Create</span>
                  </button>
                </div>

                <div className="space-y-2.5">
                  {projects.length > 0 ? (
                    projects.map((project) => {
                      const isActive = project.id === currentProjectId;
                      const memberList = project.teamMembers?.length
                        ? project.teamMembers
                        : (project.teamMemberUsernames || []).map((u) => ({ username: u, role: 'editor' as const }));

                      return (
                        <div
                          key={project.id}
                          className={`p-4 rounded-xl border transition-colors ${
                            isActive
                              ? 'bg-[#171C28] border-accent/40'
                              : 'bg-[#161820] border-white/[0.07] hover:border-white/[0.14]'
                          }`}
                        >
                          {editingProjectId === project.id ? (
                            <div className="space-y-3">
                              <div className="space-y-1">
                                <label className="text-[11px] font-medium text-[#7E8799]">Project Name</label>
                                <input
                                  type="text"
                                  value={editableProjectData.name}
                                  onChange={(e) => setEditableProjectData((p) => ({ ...p, name: e.target.value }))}
                                  className={inputClass}
                                />
                              </div>
                              <div className="space-y-1">
                                <label className="text-[11px] font-medium text-[#7E8799]">GitHub Repository URL</label>
                                <input
                                  type="text"
                                  value={editableProjectData.githubRepoUrl}
                                  onChange={(e) => setEditableProjectData((p) => ({ ...p, githubRepoUrl: e.target.value }))}
                                  placeholder="https://github.com/org/repo"
                                  className={`${inputClass} font-mono text-[12px]`}
                                />
                              </div>
                              <div className="space-y-1.5">
                                <label className="text-[11px] font-medium text-[#7E8799]">Team Members</label>
                                {editableTeamMembers.map((member, index) => (
                                  <div key={index} className="flex items-center gap-2">
                                    <input
                                      type="text"
                                      value={member.username}
                                      onChange={(e) =>
                                        setEditableTeamMembers((prev) =>
                                          prev.map((m, idx) => (idx === index ? { ...m, username: e.target.value } : m))
                                        )
                                      }
                                      placeholder="GitHub username"
                                      className={`${inputClass} flex-1 py-1.5`}
                                    />
                                    <select
                                      value={member.role}
                                      onChange={(e) =>
                                        setEditableTeamMembers((prev) =>
                                          prev.map((m, idx) =>
                                            idx === index ? { ...m, role: e.target.value as 'editor' | 'viewer' } : m
                                          )
                                        )
                                      }
                                      className="px-2.5 py-1.5 bg-[#161820] border border-white/[0.08] rounded-lg text-[12px] text-[#F3F4F6] focus:outline-none focus:border-accent/60"
                                    >
                                      <option value="editor">Editor</option>
                                      <option value="viewer">Viewer</option>
                                    </select>
                                    <button
                                      type="button"
                                      onClick={() => setEditableTeamMembers((prev) => prev.filter((_, idx) => idx !== index))}
                                      className="px-2 py-1.5 text-[11.5px] text-rose-400 hover:text-rose-300"
                                    >
                                      Remove
                                    </button>
                                  </div>
                                ))}
                                <button
                                  type="button"
                                  onClick={() => setEditableTeamMembers((prev) => [...prev, { username: '', role: 'editor' }])}
                                  className="text-[11.5px] font-medium text-[#60A5FA] hover:text-[#93C5FD]"
                                >
                                  + Add collaborator
                                </button>
                              </div>
                              <div className="flex justify-end gap-2 pt-2 border-t border-white/[0.06]">
                                <button
                                  type="button"
                                  onClick={() => setEditingProjectId(null)}
                                  className="px-3 py-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.09] text-[12px] text-[#C5CBD8]"
                                >
                                  Cancel
                                </button>
                                <button
                                  type="button"
                                  onClick={handleSaveProjectDetails}
                                  className="px-3 py-1.5 rounded-lg bg-[#F3F4F6] hover:bg-white text-[#0B0C0F] text-[12px] font-semibold"
                                >
                                  Save Changes
                                </button>
                              </div>
                            </div>
                          ) : (
                            <div className="flex items-start justify-between gap-3">
                              <div className="min-w-0 space-y-2">
                                <div className="flex items-center gap-2 min-w-0">
                                  <span className="text-[13.5px] font-semibold text-[#F3F4F6] truncate">
                                    {project.name}
                                  </span>
                                  {isActive && (
                                    <span className="text-[10px] font-medium uppercase tracking-wider px-1.5 py-0.5 rounded bg-accent/15 text-[#93C5FD] border border-accent/25 flex-shrink-0">
                                      Active
                                    </span>
                                  )}
                                  {project.githubRepoUrl && isSafeHttpUrl(project.githubRepoUrl) && (
                                    <a
                                      href={project.githubRepoUrl}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="text-[#7E8799] hover:text-white flex-shrink-0"
                                      title={project.githubRepoUrl}
                                    >
                                      <GithubIcon className="w-3.5 h-3.5" />
                                    </a>
                                  )}
                                </div>

                                {memberList.length > 0 && (
                                  <div className="flex flex-wrap items-center gap-2">
                                    <div className="flex -space-x-1.5">
                                      {memberList.slice(0, 4).map((m) => (
                                        <img
                                          key={m.username}
                                          src={`https://github.com/${m.username.trim()}.png`}
                                          alt={m.username}
                                          title={m.username}
                                          className="w-5 h-5 rounded-full ring-2 ring-[#161820] object-cover"
                                        />
                                      ))}
                                    </div>
                                    <div className="flex flex-wrap gap-1">
                                      {memberList.slice(0, 3).map((m) => (
                                        <span
                                          key={m.username}
                                          className="font-mono text-[10.5px] px-1.5 py-0.5 rounded bg-white/[0.04] border border-white/[0.06] text-[#9CA3B2]"
                                        >
                                          {m.username} · {m.role}
                                        </span>
                                      ))}
                                      {memberList.length > 3 && (
                                        <span className="font-mono text-[10.5px] text-[#646C7E]">
                                          +{memberList.length - 3}
                                        </span>
                                      )}
                                    </div>
                                  </div>
                                )}
                              </div>

                              <div className="flex items-center gap-1 flex-shrink-0">
                                {!isActive && (
                                  <button
                                    type="button"
                                    onClick={() => onSwitchProject(project.id)}
                                    className="px-2.5 py-1 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-[11.5px] font-medium text-[#D5DAE5] transition-colors"
                                  >
                                    Open
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => handleEditProject(project)}
                                  className="p-1.5 rounded-lg text-[#7E8799] hover:text-white hover:bg-white/[0.07] transition-colors"
                                  title="Edit project details"
                                  aria-label="Edit project details"
                                >
                                  <EditIcon className="w-4 h-4" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onDeleteProject(project.id)}
                                  disabled={projects.length <= 1 && isActive}
                                  className="p-1.5 rounded-lg text-[#7E8799] hover:text-rose-400 hover:bg-rose-500/10 transition-colors disabled:opacity-30 disabled:cursor-not-allowed"
                                  title="Delete project"
                                  aria-label="Delete project"
                                >
                                  <TrashIcon className="w-4 h-4" />
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })
                  ) : (
                    <p className="text-[12.5px] text-[#646C7E] text-center py-6">
                      No projects yet. Create one above to get started.
                    </p>
                  )}
                </div>
              </>
            )}

            {/* EXPORT & SPEC TAB */}
            {activeTab === 'export' && (
              <>
                <div className="p-4 rounded-xl bg-[#161820] border border-white/[0.08] space-y-4">
                  <div className="flex items-start justify-between gap-4">
                    <div>
                      <h4 className="text-[13.5px] font-semibold text-[#F3F4F6]">
                        Export Markdown Spec for T3 Code & Any IDE
                      </h4>
                      <p className="text-[12.5px] text-[#9CA3B2] mt-1 leading-relaxed">
                        Generate a structured, GitHub-Flavored Markdown blueprint ready to drop into a T3 Code thread, Cursor, VS Code, Claude Code, or Codex session.
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[11px] px-2 py-1 rounded-md bg-white/[0.04] border border-white/[0.07] text-[#C5CBD8]">
                      {currentNodesCount} {currentNodesCount === 1 ? 'node' : 'nodes'}
                    </span>
                    <span className="font-mono text-[11px] px-2 py-1 rounded-md bg-white/[0.04] border border-white/[0.07] text-[#C5CBD8]">
                      {currentEdgesCount} {currentEdgesCount === 1 ? 'edge' : 'edges'}
                    </span>
                    <span className="font-mono text-[11px] px-2 py-1 rounded-md bg-emerald-500/10 border border-emerald-500/20 text-emerald-300">
                      GFM Markdown
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={onExportMarkdown}
                      disabled={!currentProjectId || currentNodesCount === 0}
                      className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#F3F4F6] hover:bg-white text-[#0B0C0F] text-[12.5px] font-semibold transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      <ArrowDownTrayIcon className="w-4 h-4" />
                      <span>Download .md Spec</span>
                    </button>
                    {onCopyMarkdown && (
                      <button
                        type="button"
                        onClick={handleCopySpec}
                        disabled={!currentProjectId || currentNodesCount === 0}
                        className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.09] text-[12.5px] font-medium text-[#E5E7EB] transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                      >
                        {copiedSpec ? (
                          <CheckIcon className="w-4 h-4 text-emerald-400" />
                        ) : (
                          <ClipboardIcon className="w-4 h-4 text-[#9CA3B2]" />
                        )}
                        <span>{copiedSpec ? 'Copied to Clipboard' : 'Copy Spec'}</span>
                      </button>
                    )}
                  </div>
                </div>

                {workspaceProposals.filter((p) => p.status === 'pending').length > 0 && onReviewWorkspaceProposal && (
                  <div className="p-4 rounded-xl bg-amber-500/8 border border-amber-500/25 space-y-3">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-amber-300">
                      Pending MCP Plan Proposals ({workspaceProposals.filter((p) => p.status === 'pending').length})
                    </div>
                    {workspaceProposals
                      .filter((p) => p.status === 'pending')
                      .map((proposal) => (
                        <div key={proposal.id} className="p-3 rounded-lg bg-[#12141B] border border-white/[0.08] space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[12.5px] font-semibold text-[#F3F4F6] truncate">{proposal.title}</span>
                            <span className="font-mono text-[10px] text-[#7E8799] flex-shrink-0">by {proposal.proposedBy}</span>
                          </div>
                          {proposal.summary && (
                            <p className="text-[11.5px] text-[#9CA3B2]">{proposal.summary}</p>
                          )}
                          <div className="flex items-center gap-2 pt-1">
                            <button
                              type="button"
                              onClick={() => onReviewWorkspaceProposal(proposal.id, 'approve')}
                              className="px-3 py-1 rounded-md bg-[#F3F4F6] text-[#0B0C0F] text-[11.5px] font-semibold hover:bg-white"
                            >
                              Approve &amp; Apply
                            </button>
                            <button
                              type="button"
                              onClick={() => onReviewWorkspaceProposal(proposal.id, 'reject')}
                              className="px-3 py-1 rounded-md bg-rose-500/12 border border-rose-500/25 text-rose-300 hover:bg-rose-500/20 text-[11.5px]"
                            >
                              Reject
                            </button>
                          </div>
                        </div>
                      ))}
                  </div>
                )}

                <div className="p-4 rounded-xl bg-[#161820] border border-white/[0.07] space-y-2.5">
                  <div className="text-[11px] font-medium uppercase tracking-wider text-[#7E8799]">
                    Smart Spec Section Conventions
                  </div>
                  <div className="divide-y divide-white/[0.05]">
                    {SPEC_CONVENTIONS.map((item) => (
                      <div key={item.pattern} className="flex items-center justify-between py-2 text-[12px]">
                        <code className="font-mono text-[#93C5FD] bg-accent/10 px-1.5 py-0.5 rounded">
                          {item.pattern}
                        </code>
                        <span className="text-[#9CA3B2]">{item.section}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </>
            )}

            {/* ACCOUNT & SYNC TAB */}
            {activeTab === 'account' && (
              <>
                {currentUser ? (
                  <div className="p-4 rounded-xl bg-[#161820] border border-white/[0.08] flex items-center justify-between gap-4">
                    <div className="flex items-center gap-3 min-w-0">
                      <img
                        src={currentUser.avatarUrl}
                        alt={currentUser.username}
                        className="w-11 h-11 rounded-full ring-2 ring-white/[0.1] object-cover flex-shrink-0"
                      />
                      <div className="min-w-0">
                        <p className="text-[14px] font-semibold text-[#F3F4F6] truncate">{currentUser.username}</p>
                        <p className="text-[12px] text-[#9CA3B2]">
                          {isBackendAuthenticated ? 'Connected via GitHub OAuth (cloud sync active)' : 'Local offline profile (stored in browser)'}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={onLogout}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/20 text-[12px] font-medium text-rose-400 transition-colors flex-shrink-0"
                    >
                      <LogoutIcon className="w-3.5 h-3.5" />
                      <span>Sign out</span>
                    </button>
                  </div>
                ) : (
                  <div className="space-y-4">
                    <div className="p-4 rounded-xl bg-[#161820] border border-white/[0.08] space-y-3">
                      <div>
                        <h4 className="text-[13px] font-semibold text-[#F3F4F6]">GitHub Cloud Sync (Optional)</h4>
                        <p className="text-[12px] text-[#9CA3B2] mt-0.5">
                          Sign in with GitHub to sync projects, nodes, tags, and team roles to PostgreSQL.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={onGitHubOAuthLogin}
                        className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#F3F4F6] hover:bg-white text-[#0B0C0F] text-[12.5px] font-semibold transition-colors"
                      >
                        <GithubIcon className="w-4 h-4" />
                        <span>Sign in with GitHub</span>
                        <ArrowUpRightIcon className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <div className="p-4 rounded-xl bg-[#161820] border border-white/[0.07] space-y-2.5">
                      <div>
                        <h4 className="text-[13px] font-semibold text-[#F3F4F6]">Local Offline Profile</h4>
                        <p className="text-[12px] text-[#9CA3B2] mt-0.5">
                          Prefer staying completely offline? Set a display username stored only in this browser.
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          value={githubUsername}
                          onChange={(e) => setGithubUsername(e.target.value)}
                          onKeyDown={(e) => e.key === 'Enter' && handleLoginClick()}
                          placeholder="Display username"
                          className={inputClass}
                          aria-label="Local offline username"
                        />
                        <button
                          type="button"
                          onClick={handleLoginClick}
                          disabled={!githubUsername.trim()}
                          className="px-3.5 py-2 rounded-lg bg-white/[0.06] hover:bg-white/[0.11] border border-white/[0.09] text-[12.5px] font-medium text-[#E5E7EB] disabled:opacity-35 flex-shrink-0"
                        >
                          Use Local
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </>
            )}

            {/* AI & AUTOMATION TAB */}
            {activeTab === 'automation' && (
              <>
                <div className="p-4 rounded-xl bg-[#161820] border border-white/[0.08] flex items-center justify-between gap-4">
                  <div>
                    <h4 className="text-[13px] font-semibold text-[#F3F4F6]">
                      Require approval before applying AI actions
                    </h4>
                    <p className="text-[12px] text-[#9CA3B2] mt-0.5">
                      Recommended. Hold generated nodes and subtasks for review before mutating your canvas.
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={requireAiApproval}
                    onClick={() => onToggleAiApproval(!requireAiApproval)}
                    className={`relative w-10 h-5.5 rounded-full transition-colors flex-shrink-0 ${
                      requireAiApproval ? 'bg-accent' : 'bg-white/[0.14]'
                    }`}
                  >
                    <span
                      className={`block w-4 h-4 rounded-full bg-white shadow transition-transform transform ${
                        requireAiApproval ? 'translate-x-[21px]' : 'translate-x-[3px]'
                      }`}
                    />
                  </button>
                </div>

                {requireAiApproval && pendingAiActions.length > 0 && (
                  <div className="p-4 rounded-xl bg-amber-500/8 border border-amber-500/20 space-y-3">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-amber-300">
                      Pending AI Actions ({pendingAiActions.length})
                    </div>
                    {pendingAiActions.map((item) => (
                      <div key={item.id} className="p-3 rounded-lg bg-[#12141B] border border-white/[0.08] space-y-2">
                        <ul className="space-y-1 text-[12px] text-[#D5DAE5]">
                          {item.actions.map((action, idx) => (
                            <li key={idx}>
                              {action.action === 'CREATE_NODE'
                                ? `• Create node: ${action.title}`
                                : `• Create ${action.subtasks.length} subtask(s) under "${action.parentNodeTitle}"`}
                            </li>
                          ))}
                        </ul>
                        <div className="flex items-center gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() => onApplyPendingAiAction(item.id)}
                            className="px-3 py-1 rounded-md bg-[#F3F4F6] text-[#0B0C0F] text-[11.5px] font-semibold hover:bg-white"
                          >
                            Apply
                          </button>
                          <button
                            type="button"
                            onClick={() => onDismissPendingAiAction(item.id)}
                            className="px-3 py-1 rounded-md bg-white/[0.06] text-[#9CA3B2] hover:text-white text-[11.5px]"
                          >
                            Dismiss
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {workspaceProposals.filter((p) => p.status === 'pending').length > 0 && onReviewWorkspaceProposal && (
                  <div className="p-4 rounded-xl bg-amber-500/8 border border-amber-500/25 space-y-3">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-amber-300">
                      Pending MCP Plan Proposals ({workspaceProposals.filter((p) => p.status === 'pending').length})
                    </div>
                    {workspaceProposals
                      .filter((p) => p.status === 'pending')
                      .map((proposal) => (
                        <div key={proposal.id} className="p-3 rounded-lg bg-[#12141B] border border-white/[0.08] space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[12.5px] font-semibold text-[#F3F4F6] truncate">{proposal.title}</span>
                            <span className="font-mono text-[10px] text-[#7E8799] flex-shrink-0">by {proposal.proposedBy}</span>
                          </div>
                          {proposal.summary && (
                            <p className="text-[11.5px] text-[#9CA3B2]">{proposal.summary}</p>
                          )}
                          <div className="flex items-center gap-2 pt-1">
                            <button
                              type="button"
                              onClick={() => onReviewWorkspaceProposal(proposal.id, 'approve')}
                              className="px-3 py-1 rounded-md bg-[#F3F4F6] text-[#0B0C0F] text-[11.5px] font-semibold hover:bg-white"
                            >
                              Approve &amp; Apply
                            </button>
                            <button
                              type="button"
                              onClick={() => onReviewWorkspaceProposal(proposal.id, 'reject')}
                              className="px-3 py-1 rounded-md bg-rose-500/12 border border-rose-500/25 text-rose-300 hover:bg-rose-500/20 text-[11.5px]"
                            >
                              Reject
                            </button>
                          </div>
                        </div>
                      ))}
                  </div>
                )}

                <div className="p-4 rounded-xl bg-[#161820] border border-white/[0.07] space-y-2.5">
                  <div className="flex items-center justify-between">
                    <h4 className="text-[12.5px] font-semibold text-[#F3F4F6]">Local Automation Log</h4>
                    <span className="font-mono text-[10.5px] text-[#646C7E]">loopback only</span>
                  </div>
                  {recentOpenclawActions.length === 0 ? (
                    <p className="text-[12px] text-[#646C7E]">
                      No local automation events received yet. Optional scripts can push actions via <code className="font-mono text-[#9CA3B2]">/api/v1/openclaw/*</code> when <code className="font-mono text-[#9CA3B2]">OPENCLAW_TOKEN</code> is configured.
                    </p>
                  ) : (
                    <div className="max-h-44 overflow-y-auto space-y-1.5">
                      {recentOpenclawActions.map((entry, index) => (
                        <div
                          key={`${entry.timestamp}-${index}`}
                          className="px-3 py-2 rounded-lg bg-[#12141B] border border-white/[0.06] flex items-center justify-between gap-3 text-[11.5px]"
                        >
                          <span className="font-mono text-[#93C5FD]">{entry.action}</span>
                          <span className="text-[#9CA3B2] truncate flex-1">
                            {entry.payload?.title || entry.payload?.parentNodeTitle || ''}
                          </span>
                          <span className="font-mono text-[#646C7E] flex-shrink-0">
                            {new Date(entry.timestamp).toLocaleTimeString()}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default SettingsPanel;
