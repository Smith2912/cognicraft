import React, { useState, useEffect, useCallback } from 'react';
import { NodeData, NodeStatus } from '../types';
import { NODE_STATUS_CONFIG } from '../constants';
import { getAiProvider } from '../services/aiProvider';
import { buildNodeDescriptionPrompt, buildSubtaskPrompt } from '../services/aiPrompts';
import { SparklesIcon, TrashIcon, PlusIcon, ICON_MAP, ArrowUpRightIcon, ChevronDownIcon, XMarkIcon } from './icons';
import { isSafeHttpUrl, isValidGitHubIssueUrl as checkValidGitHubIssueUrl } from '../services/urlUtils';

interface NodeEditorSidebarProps {
  node: NodeData | null;
  onUpdateNode: (updatedNode: NodeData) => void;
  onDeleteNode: (nodeId: string) => void;
  onAddSubtaskNode: (parentNodeId: string, subtaskTitle: string) => void;
  onAddSubtaskNodes?: (parentNodeId: string, subtaskTitles: string[]) => void;
  currentProjectGitHubRepoUrl?: string;
}

const PRESET_TAG_GROUPS: Array<{ label: string; tags: string[] }> = [
  { label: 'Software', tags: ['Frontend', 'Backend', 'API', 'Database', 'UI/UX', 'Test', 'Bugfix', 'Feature', 'Refactor', 'DevOps', 'Documentation'] },
  { label: 'General', tags: ['Research', 'Optimization', 'Mobile', 'Prototyping'] },
  { label: 'Game / Mod', tags: ['Game Design', 'Game Logic', 'Rendering', 'Scripting (Mod)', 'Asset Creation (Mod)'] },
];

const NodeEditorSidebar = ({
  node,
  onUpdateNode,
  onDeleteNode,
  onAddSubtaskNode,
  onAddSubtaskNodes,
  currentProjectGitHubRepoUrl,
}: NodeEditorSidebarProps): React.JSX.Element | null => {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [status, setStatus] = useState<NodeStatus>(NodeStatus.ToDo);
  const [tags, setTags] = useState<string[]>([]);
  const [currentTagInput, setCurrentTagInput] = useState('');
  const [selectedIconId, setSelectedIconId] = useState<string>('github');
  const [githubIssueUrl, setGithubIssueUrl] = useState<string>('');
  const [showPresets, setShowPresets] = useState(false);
  const [isLoadingDescription, setIsLoadingDescription] = useState(false);
  const [isLoadingSubtasks, setIsLoadingSubtasks] = useState(false);
  const aiProvider = getAiProvider();

  useEffect(() => {
    if (node) {
      setTitle(node.title);
      setDescription(node.description);
      setStatus(node.status);
      setTags(node.tags || []);
      setSelectedIconId(node.iconId || 'github');
      setGithubIssueUrl(node.githubIssueUrl || '');
      setCurrentTagInput('');
    }
  }, [node]);

  const handleSave = useCallback(() => {
    if (node) {
      onUpdateNode({
        ...node,
        title,
        description,
        status,
        tags,
        iconId: selectedIconId,
        githubIssueUrl: githubIssueUrl.trim(),
      });
    }
  }, [node, title, description, status, tags, selectedIconId, githubIssueUrl, onUpdateNode]);

  const handleStatusChange = (nextStatus: NodeStatus) => {
    setStatus(nextStatus);
    if (node) {
      onUpdateNode({
        ...node,
        title,
        description,
        status: nextStatus,
        tags,
        iconId: selectedIconId,
        githubIssueUrl: githubIssueUrl.trim(),
      });
    }
  };

  const handleIconChange = (iconId: string) => {
    setSelectedIconId(iconId);
    if (node) {
      onUpdateNode({
        ...node,
        title,
        description,
        status,
        tags,
        iconId,
        githubIssueUrl: githubIssueUrl.trim(),
      });
    }
  };

  const toggleTag = (tag: string) => {
    const updatedTags = tags.includes(tag)
      ? tags.filter((t) => t !== tag)
      : [...tags, tag];
    setTags(updatedTags);
    if (node) {
      onUpdateNode({
        ...node,
        title,
        description,
        status,
        iconId: selectedIconId,
        tags: updatedTags,
        githubIssueUrl: githubIssueUrl.trim(),
      });
    }
  };

  const handleAddTag = () => {
    const newTag = currentTagInput.trim();
    if (newTag && !tags.includes(newTag)) {
      const updatedTags = [...tags, newTag];
      setTags(updatedTags);
      setCurrentTagInput('');
      if (node) {
        onUpdateNode({
          ...node,
          title,
          description,
          status,
          iconId: selectedIconId,
          tags: updatedTags,
          githubIssueUrl: githubIssueUrl.trim(),
        });
      }
    } else if (!newTag) {
      setCurrentTagInput('');
    }
  };

  const handleTagInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleAddTag();
    }
  };

  const handleGenerateDescription = async () => {
    if (!node || !title) return;
    setIsLoadingDescription(true);
    const prompt = buildNodeDescriptionPrompt(title);
    try {
      const generatedDesc = await aiProvider.generateText(prompt);
      if (!generatedDesc.startsWith('Error:')) {
        setDescription(generatedDesc);
        onUpdateNode({
          ...node,
          title,
          description: generatedDesc,
          status,
          tags,
          iconId: selectedIconId,
          githubIssueUrl: githubIssueUrl.trim(),
        });
      } else {
        console.error(generatedDesc);
      }
    } catch (error) {
      console.error('Failed to generate description:', error);
    } finally {
      setIsLoadingDescription(false);
    }
  };

  const handleGenerateSubtasks = async () => {
    if (!node || !title) return;
    setIsLoadingSubtasks(true);
    const prompt = buildSubtaskPrompt(title, description);
    try {
      const generatedSubtasksText = await aiProvider.generateText(prompt);
      if (!generatedSubtasksText.startsWith('Error:')) {
        const subtaskTitles = generatedSubtasksText
          .split('\n')
          .map((s) => s.trim())
          .filter((s) => s.length > 0);
        if (onAddSubtaskNodes) {
          onAddSubtaskNodes(node.id, subtaskTitles);
        } else {
          subtaskTitles.forEach((subTitle) => {
            onAddSubtaskNode(node.id, subTitle);
          });
        }
      }
    } catch (error) {
      console.error('Failed to generate subtasks:', error);
    } finally {
      setIsLoadingSubtasks(false);
    }
  };

  const handleCreateGitHubIssue = () => {
    const trimmedTitle = title.trim();
    if (!node || !currentProjectGitHubRepoUrl || !trimmedTitle || !isSafeHttpUrl(currentProjectGitHubRepoUrl)) return;

    const repoUrl = currentProjectGitHubRepoUrl.endsWith('/')
      ? currentProjectGitHubRepoUrl
      : `${currentProjectGitHubRepoUrl}/`;

    const issueTitle = encodeURIComponent(trimmedTitle);
    const issueBody = encodeURIComponent(description || `Task details for: ${trimmedTitle}`);
    window.open(`${repoUrl}issues/new?title=${issueTitle}&body=${issueBody}`, '_blank', 'noopener,noreferrer');
  };

  if (!node) {
    return (
      <div className="bg-[#101116] p-8 h-full flex flex-col items-center justify-center text-center">
        <div className="w-10 h-10 rounded-xl bg-white/[0.04] border border-white/[0.07] flex items-center justify-center text-[#646C7E] mb-3">
          <SparklesIcon className="w-5 h-5" />
        </div>
        <p className="text-[13px] font-medium text-[#D5DAE5]">No node selected</p>
        <p className="text-[12px] text-[#646C7E] mt-1 max-w-[200px]">
          Click any node on the canvas to inspect its details, status, tags, and GitHub link.
        </p>
      </div>
    );
  }

  const ActiveIcon = ICON_MAP[selectedIconId || 'default'] || ICON_MAP.default;
  const isValidGitHubIssueUrl = checkValidGitHubIssueUrl(githubIssueUrl);
  const hasSafeRepoUrl = isSafeHttpUrl(currentProjectGitHubRepoUrl);
  const shortId = node.id.length > 8 ? node.id.slice(0, 8) : node.id;

  const labelClass = 'block text-[11px] font-medium uppercase tracking-wider text-[#7E8799]';
  const inputClass =
    'w-full px-3 py-2 bg-[#161820] border border-white/[0.08] rounded-lg text-[13px] text-[#F3F4F6] placeholder-[#646C7E] focus:outline-none focus:border-accent/60 focus:bg-[#181B24] transition-colors';

  return (
    <div className="bg-[#101116] h-full flex flex-col text-[#F3F4F6] min-h-0">
      {/* Node header */}
      <div className="px-4 py-3 border-b border-white/[0.06] flex items-center justify-between gap-2 flex-shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-7 h-7 rounded-lg bg-white/[0.05] border border-white/[0.08] flex items-center justify-center text-[#B4BCCB] flex-shrink-0">
            <ActiveIcon className="w-3.5 h-3.5" />
          </div>
          <div className="min-w-0">
            <div className="text-[12.5px] font-semibold text-[#F3F4F6] truncate">Node Inspector</div>
            <div className="font-mono text-[10.5px] text-[#646C7E]">{shortId}</div>
          </div>
        </div>
      </div>

      {/* Scrollable fields */}
      <div className="flex-1 overflow-y-auto px-4 py-3 space-y-3.5 min-h-0">
        {/* Title */}
        <div className="space-y-1.5">
          <label htmlFor="node-title" className={labelClass}>Title</label>
          <input
            type="text"
            id="node-title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onBlur={handleSave}
            className={`${inputClass} font-medium`}
          />
        </div>

        {/* Description */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <label htmlFor="node-description" className={labelClass}>Description</label>
            <button
              type="button"
              onClick={handleGenerateDescription}
              disabled={isLoadingDescription || !title}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-[#60A5FA] hover:text-[#93C5FD] transition-colors disabled:opacity-40"
            >
              <SparklesIcon className="w-3 h-3" />
              <span>{isLoadingDescription ? 'Drafting...' : 'Suggest'}</span>
            </button>
          </div>
          <textarea
            id="node-description"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            onBlur={handleSave}
            rows={3}
            placeholder="Describe objectives, constraints, or acceptance criteria..."
            className={`${inputClass} leading-relaxed resize-none`}
          />
        </div>

        {/* Status 2x2 pill grid */}
        <div className="space-y-1.5">
          <span className={labelClass}>Status</span>
          <div className="grid grid-cols-2 gap-1.5">
            {Object.values(NodeStatus).map((s) => {
              const cfg = NODE_STATUS_CONFIG[s];
              const isActive = status === s;
              return (
                <button
                  key={s}
                  type="button"
                  onClick={() => handleStatusChange(s)}
                  className={`flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-[12px] font-medium transition-all border text-left ${
                    isActive
                      ? ''
                      : 'bg-[#161820] border-white/[0.07] text-[#9CA3B2] hover:text-[#F3F4F6] hover:bg-[#1B1E28]'
                  }`}
                  style={
                    isActive
                      ? {
                          color: cfg.textColor,
                          backgroundColor: cfg.bgColor,
                          borderColor: cfg.borderColor,
                        }
                      : undefined
                  }
                  aria-pressed={isActive}
                >
                  <span
                    className="w-2 h-2 rounded-full flex-shrink-0"
                    style={{ backgroundColor: cfg.dotColor }}
                  />
                  <span>{s}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Icon compact single-row picker */}
        <div className="space-y-1.5">
          <span className={labelClass}>Icon</span>
          <div className="flex items-center justify-between gap-1 p-1 bg-[#161820] border border-white/[0.07] rounded-lg">
            {Object.entries(ICON_MAP)
              .filter(([key]) => key !== 'default')
              .map(([key, IconComponent]) => {
                const active = selectedIconId === key;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => handleIconChange(key)}
                    className={`flex-1 h-8 rounded-md flex items-center justify-center transition-colors ${
                      active
                        ? 'bg-white/[0.12] text-white shadow-sm ring-1 ring-white/[0.14]'
                        : 'text-[#7E8799] hover:text-[#E2E6EE] hover:bg-white/[0.05]'
                    }`}
                    title={key}
                    aria-label={`Select ${key} icon`}
                    aria-pressed={active}
                  >
                    <IconComponent className="w-4 h-4" />
                  </button>
                );
              })}
          </div>
        </div>

        {/* Tags with collapsible presets */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <label htmlFor="node-tags-input" className={labelClass}>Tags</label>
            <button
              type="button"
              onClick={() => setShowPresets((open) => !open)}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-[#8E96A8] hover:text-[#F3F4F6] transition-colors"
            >
              <span>Presets</span>
              <ChevronDownIcon className={`w-3 h-3 transition-transform ${showPresets ? 'rotate-180' : ''}`} />
            </button>
          </div>

          {tags.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {tags.map((tag) => (
                <span
                  key={tag}
                  className="inline-flex items-center gap-1 font-mono text-[11px] bg-white/[0.06] border border-white/[0.09] text-[#D5DAE5] pl-2 pr-1 py-0.5 rounded-md"
                >
                  {tag}
                  <button
                    type="button"
                    onClick={() => toggleTag(tag)}
                    className="p-0.5 text-[#7E8799] hover:text-white rounded"
                    aria-label={`Remove tag ${tag}`}
                  >
                    <XMarkIcon className="w-3 h-3" />
                  </button>
                </span>
              ))}
            </div>
          )}

          <div className="flex items-center gap-1.5">
            <input
              type="text"
              id="node-tags-input"
              value={currentTagInput}
              onChange={(e) => setCurrentTagInput(e.target.value)}
              onKeyDown={handleTagInputKeyDown}
              onBlur={handleAddTag}
              placeholder="Add custom tag..."
              className={`${inputClass} py-1.5 text-[12.5px]`}
            />
            <button
              type="button"
              onClick={handleAddTag}
              className="px-2.5 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.11] border border-white/[0.09] text-[12px] font-medium text-[#D5DAE5] transition-colors flex-shrink-0"
              aria-label="Add custom tag"
            >
              Add
            </button>
          </div>

          {showPresets && (
            <div className="p-2.5 rounded-lg bg-[#13151C] border border-white/[0.07] space-y-2.5 animate-fadeIn">
              {PRESET_TAG_GROUPS.map((group) => (
                <div key={group.label} className="space-y-1">
                  <div className="text-[10px] font-medium uppercase tracking-wider text-[#646C7E]">
                    {group.label}
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {group.tags.map((tag) => {
                      const active = tags.includes(tag);
                      return (
                        <button
                          key={tag}
                          type="button"
                          onClick={() => toggleTag(tag)}
                          className={`px-2 py-0.5 rounded-md font-mono text-[10.5px] border transition-colors ${
                            active
                              ? 'bg-accent/20 border-accent/40 text-[#93C5FD]'
                              : 'bg-white/[0.03] border-white/[0.06] text-[#8E96A8] hover:text-white hover:bg-white/[0.07]'
                          }`}
                        >
                          {tag}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* GitHub Issue */}
        <div className="space-y-1.5">
          <label htmlFor="node-github-issue" className={labelClass}>GitHub Issue</label>
          <input
            type="url"
            id="node-github-issue"
            value={githubIssueUrl}
            onChange={(e) => setGithubIssueUrl(e.target.value)}
            onBlur={handleSave}
            placeholder="https://github.com/org/repo/issues/123"
            className={`${inputClass} font-mono text-[11.5px]`}
          />
          {isValidGitHubIssueUrl && (
            <a
              href={githubIssueUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-[11.5px] text-[#60A5FA] hover:text-[#93C5FD] truncate max-w-full"
            >
              <ArrowUpRightIcon className="w-3 h-3 flex-shrink-0" />
              <span className="truncate">{githubIssueUrl.replace('https://github.com/', '')}</span>
            </a>
          )}
          <button
            type="button"
            onClick={handleCreateGitHubIssue}
            disabled={!hasSafeRepoUrl || !title.trim()}
            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-[12px] font-medium text-[#D5DAE5] hover:text-white transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
            title={!hasSafeRepoUrl ? 'Link a GitHub repository in Settings → Projects first' : 'Open pre-filled GitHub issue'}
          >
            <PlusIcon className="w-3.5 h-3.5" />
            <span>Create Issue on GitHub</span>
            <ArrowUpRightIcon className="w-3 h-3 text-[#7E8799]" />
          </button>
        </div>
      </div>

      {/* Sticky footer actions */}
      <div className="px-4 py-2.5 border-t border-white/[0.07] bg-[#0E1015] flex items-center gap-2 flex-shrink-0">
        <button
          type="button"
          onClick={handleGenerateSubtasks}
          disabled={isLoadingSubtasks || !title}
          className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.09] text-[12.5px] font-medium text-[#F3F4F6] transition-colors disabled:opacity-40"
        >
          <SparklesIcon className="w-3.5 h-3.5 text-[#60A5FA]" />
          <span>{isLoadingSubtasks ? 'Generating...' : 'Suggest Subtasks'}</span>
        </button>
        <button
          type="button"
          onClick={() => onDeleteNode(node.id)}
          className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/20 text-[12.5px] font-medium text-rose-400 transition-colors"
          title="Delete node"
          aria-label="Delete node"
        >
          <TrashIcon className="w-3.5 h-3.5" />
          <span>Delete</span>
        </button>
      </div>
    </div>
  );
};

export default NodeEditorSidebar;
