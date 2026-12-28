import React, { useState, useRef, useEffect } from 'react';
import { AiAction, ChatMessage } from '../types';
import { SparklesIcon } from './icons';

interface PendingActionBatch {
  id: string;
  projectId: string;
  actions: AiAction[];
}

interface ChatPanelProps {
  messages: ChatMessage[];
  onSendMessage: (messageText: string) => void;
  isAiTyping: boolean;
  onResetChat: () => void;
  disabled?: boolean;
  requireAiApproval?: boolean;
  pendingAiActions?: PendingActionBatch[];
  onApplyPendingAiAction?: (pendingId: string) => void;
  onDismissPendingAiAction?: (pendingId: string) => void;
}

const STARTER_PROMPTS = [
  'Create nodes for auth flow',
  'Create nodes for billing API',
];

const renderMessageText = (text: string) => {
  const parts = text.split(/(```[\s\S]*?```)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('```') && part.endsWith('```')) {
      const content = part.replace(/^```\w*\n?/, '').replace(/\n?```$/, '');
      return (
        <pre
          key={idx}
          className="mt-2 p-2.5 rounded-lg bg-[#0B0C0F] border border-white/[0.08] font-mono text-[11px] text-[#C5CBD8] overflow-x-auto leading-relaxed"
        >
          <code>{content}</code>
        </pre>
      );
    }
    return (
      <span key={idx} className="whitespace-pre-wrap break-words">
        {part}
      </span>
    );
  });
};

const ChatPanel: React.FC<ChatPanelProps> = ({
  messages,
  onSendMessage,
  isAiTyping,
  onResetChat,
  disabled,
  requireAiApproval = false,
  pendingAiActions = [],
  onApplyPendingAiAction,
  onDismissPendingAiAction,
}) => {
  const [inputText, setInputText] = useState('');
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const safeMessages = Array.isArray(messages) ? messages : [];

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [safeMessages]);

  const handleSend = () => {
    if (inputText.trim() && !disabled) {
      onSendMessage(inputText.trim());
      setInputText('');
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  const showStarterChips = !disabled && safeMessages.length <= 1;

  return (
    <div className="bg-[#101116] h-full flex flex-col text-[#F3F4F6] min-h-0">
      {/* Sub-header */}
      <div className="px-4 py-3 border-b border-white/[0.06] flex items-center justify-between gap-2 flex-shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[#D5DAE5]">
            <span className="w-1.5 h-1.5 rounded-full bg-[#64748B]" />
            Local Assistant
          </span>
          <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-white/[0.04] border border-white/[0.07] text-[#7E8799]">
            offline
          </span>
        </div>
        <button
          type="button"
          onClick={onResetChat}
          className="text-[11.5px] font-medium text-[#7E8799] hover:text-[#F3F4F6] transition-colors disabled:opacity-40"
          title="Reset Chat History"
          disabled={disabled}
        >
          Reset
        </button>
      </div>

      {/* Inline pending AI actions banner */}
      {requireAiApproval && pendingAiActions.length > 0 && (
        <div className="px-3.5 py-2.5 bg-amber-500/8 border-b border-amber-500/20 space-y-2 flex-shrink-0">
          {pendingAiActions.map((batch) => (
            <div key={batch.id} className="flex items-center justify-between gap-2">
              <div className="text-[11.5px] text-amber-200 truncate">
                {batch.actions.length} pending canvas action{batch.actions.length === 1 ? '' : 's'}
              </div>
              <div className="flex items-center gap-1.5 flex-shrink-0">
                <button
                  type="button"
                  onClick={() => onApplyPendingAiAction?.(batch.id)}
                  className="px-2 py-0.5 rounded-md bg-[#F3F4F6] text-[#0B0C0F] text-[11px] font-semibold hover:bg-white transition-colors"
                >
                  Apply
                </button>
                <button
                  type="button"
                  onClick={() => onDismissPendingAiAction?.(batch.id)}
                  className="px-2 py-0.5 rounded-md bg-white/[0.06] text-[#9CA3B2] hover:text-white text-[11px] transition-colors"
                >
                  Dismiss
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Messages */}
      <div className="flex-1 px-4 py-4 overflow-y-auto space-y-3.5 min-h-0">
        {safeMessages.map((msg) => {
          const isUser = msg.sender === 'user';
          return (
            <div key={msg.id} className={`flex flex-col ${isUser ? 'items-end' : 'items-start'} gap-1`}>
              {!isUser && (
                <div className="flex items-center gap-1.5 px-0.5 text-[10.5px] font-medium text-[#646C7E]">
                  <SparklesIcon className="w-3 h-3 text-[#60A5FA]" />
                  <span>CogniCraft</span>
                </div>
              )}
              <div
                className={`max-w-[92%] px-3.5 py-2.5 text-[12.5px] leading-[1.55] ${
                  isUser
                    ? 'bg-[#1A2438] border border-accent/25 text-[#F3F4F6] rounded-2xl rounded-tr-sm'
                    : msg.isError
                    ? 'bg-rose-500/12 border border-rose-500/30 text-rose-200 rounded-2xl rounded-tl-sm'
                    : 'bg-[#161820] border border-white/[0.07] text-[#D8DCE6] rounded-2xl rounded-tl-sm'
                }`}
              >
                {msg.text ? (
                  renderMessageText(msg.text)
                ) : (
                  msg.isProcessing && (
                    <div className="flex items-center gap-1.5 py-0.5 text-[#7E8799]">
                      <span className="w-1.5 h-1.5 bg-[#60A5FA] rounded-full animate-pulse" />
                      <span className="w-1.5 h-1.5 bg-[#60A5FA] rounded-full animate-pulse delay-75" />
                      <span className="w-1.5 h-1.5 bg-[#60A5FA] rounded-full animate-pulse delay-150" />
                    </div>
                  )
                )}
              </div>
            </div>
          );
        })}

        {isAiTyping && safeMessages[safeMessages.length - 1]?.sender === 'user' && !disabled && (
          <div className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#161820] border border-white/[0.07] w-fit">
            <span className="w-1.5 h-1.5 bg-[#60A5FA] rounded-full animate-pulse" />
            <span className="w-1.5 h-1.5 bg-[#60A5FA] rounded-full animate-pulse delay-75" />
            <span className="w-1.5 h-1.5 bg-[#60A5FA] rounded-full animate-pulse delay-150" />
          </div>
        )}
        <div ref={messagesEndRef} />
      </div>

      {/* Starter chips + Composer */}
      <div className="p-3.5 border-t border-white/[0.06] bg-[#0E1015] space-y-2.5 flex-shrink-0">
        {showStarterChips && (
          <div className="flex flex-wrap gap-1.5">
            {STARTER_PROMPTS.map((prompt) => (
              <button
                key={prompt}
                type="button"
                onClick={() => onSendMessage(prompt)}
                className="px-2.5 py-1 rounded-full bg-white/[0.04] hover:bg-white/[0.09] border border-white/[0.08] text-[11px] text-[#9CA3B2] hover:text-white transition-colors"
              >
                {prompt}
              </button>
            ))}
          </div>
        )}

        <div className="flex items-center gap-1.5 p-1.5 rounded-xl bg-[#161820] border border-white/[0.09] focus-within:border-accent/55 transition-colors">
          <input
            type="text"
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={disabled ? 'Select a project to chat' : 'Ask to draft nodes or subtasks...'}
            className="flex-1 px-2 py-1.5 bg-transparent text-[12.5px] text-[#F3F4F6] placeholder-[#646C7E] focus:outline-none"
            aria-label="Chat input"
            disabled={disabled}
          />
          <button
            type="button"
            onClick={handleSend}
            disabled={disabled || isAiTyping || !inputText.trim()}
            className="w-8 h-8 rounded-lg bg-[#F3F4F6] hover:bg-white text-[#0B0C0F] flex items-center justify-center transition-colors disabled:opacity-30 disabled:cursor-not-allowed flex-shrink-0"
            aria-label="Send message"
          >
            <SparklesIcon className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
};

export default ChatPanel;
