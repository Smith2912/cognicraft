import React, { useEffect, useRef } from 'react';
import { MousePointerClickIcon, ClipboardIcon, TrashIcon, PlusIcon } from './icons';

interface ContextMenuProps {
  clientX: number;
  clientY: number;
  onClose: () => void;
  onCreateNodeAtPosition?: () => void;
  onDeleteEdge?: () => void;
  onCopyNodes?: () => void;
  onPasteNodes?: () => void;
}

const ContextMenu: React.FC<ContextMenuProps> = ({
  clientX,
  clientY,
  onClose,
  onCreateNodeAtPosition,
  onDeleteEdge,
  onCopyNodes,
  onPasteNodes,
}) => {
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        onClose();
      }
    };
    const handleEscapeKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleEscapeKey);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleEscapeKey);
    };
  }, [onClose]);

  const maxLeft = typeof window !== 'undefined' ? window.innerWidth - 220 : clientX;
  const maxTop = typeof window !== 'undefined' ? window.innerHeight - 180 : clientY;
  const left = Math.max(8, Math.min(clientX, maxLeft));
  const top = Math.max(8, Math.min(clientY, maxTop));

  const itemClass =
    'w-full px-2.5 py-1.5 rounded-lg hover:bg-white/[0.08] flex items-center justify-between gap-4 text-[12.5px] text-[#E5E7EB] transition-colors cursor-pointer';

  return (
    <div
      ref={menuRef}
      className="fixed min-w-[205px] bg-[#151720]/96 backdrop-blur-md border border-white/[0.1] rounded-xl shadow-[0_18px_48px_rgba(0,0,0,0.68)] p-1.5 z-50 animate-fadeIn"
      style={{ top, left }}
      role="menu"
      aria-orientation="vertical"
    >
      {onCreateNodeAtPosition && (
        <button
          type="button"
          onClick={() => {
            onCreateNodeAtPosition();
            onClose();
          }}
          className={itemClass}
          role="menuitem"
        >
          <span className="flex items-center gap-2">
            <PlusIcon className="w-3.5 h-3.5 text-[#9CA3B2]" />
            <span>Create Node Here</span>
          </span>
          <span className="font-mono text-[10.5px] text-[#646C7E]">Dbl-click</span>
        </button>
      )}
      {onCopyNodes && (
        <button
          type="button"
          onClick={() => {
            onCopyNodes();
            onClose();
          }}
          className={itemClass}
          role="menuitem"
        >
          <span className="flex items-center gap-2">
            <ClipboardIcon className="w-3.5 h-3.5 text-[#9CA3B2]" />
            <span>Copy Selection</span>
          </span>
          <span className="font-mono text-[10.5px] text-[#646C7E]">⌘C</span>
        </button>
      )}
      {onPasteNodes && (
        <button
          type="button"
          onClick={() => {
            onPasteNodes();
            onClose();
          }}
          className={itemClass}
          role="menuitem"
        >
          <span className="flex items-center gap-2">
            <MousePointerClickIcon className="w-3.5 h-3.5 text-[#9CA3B2]" />
            <span>Paste Node(s)</span>
          </span>
          <span className="font-mono text-[10.5px] text-[#646C7E]">⌘V</span>
        </button>
      )}
      {onDeleteEdge && (
        <button
          type="button"
          onClick={() => {
            onDeleteEdge();
            onClose();
          }}
          className="w-full px-2.5 py-1.5 rounded-lg hover:bg-rose-500/15 flex items-center justify-between gap-4 text-[12.5px] text-rose-400 transition-colors cursor-pointer"
          role="menuitem"
        >
          <span className="flex items-center gap-2">
            <TrashIcon className="w-3.5 h-3.5" />
            <span>Delete Connection</span>
          </span>
          <span className="font-mono text-[10.5px] text-rose-400/70">⌫</span>
        </button>
      )}
    </div>
  );
};

export default ContextMenu;
