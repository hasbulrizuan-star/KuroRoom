import React, { useState } from 'react';
import { ArrowRight, Check, X, Wand2, Loader2, Layers } from 'lucide-react';
import { LLMConfig, LLMProposal } from '../engine/types';

interface CopilotBarProps {
  llmConfig: LLMConfig;
  llmStatus: 'unknown' | 'online' | 'offline';
  busy: boolean;
  proposal: LLMProposal | null;
  previewingBefore: boolean;
  onSubmitPrompt: (prompt: string) => void;
  onBatchDirector: (prompt: string) => void;
  onApplyProposal: () => void;
  onDismissProposal: () => void;
  onTogglePreviewBefore: (before: boolean) => void;
  onOpenLLMSettings: () => void;
}

const QUICK_PROMPTS = [
  'Fix blue cast on face, recover sky, deepen black jacket, subtle Portra 400',
  'Balanced editorial Classic Chrome look with crisp highlights',
  'Moody CineStill 800T night aesthetic with gentle halation',
  'High-contrast Acros 100 II monochrome print',
];

export const CopilotBar: React.FC<CopilotBarProps> = ({
  llmConfig,
  llmStatus,
  busy,
  proposal,
  previewingBefore,
  onSubmitPrompt,
  onBatchDirector,
  onApplyProposal,
  onDismissProposal,
  onTogglePreviewBefore,
  onOpenLLMSettings,
}) => {
  const [text, setText] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!text.trim() || busy) return;
    onSubmitPrompt(text.trim());
  };

  return (
    <div className="bg-[#111113] border-t border-[#222227] px-3 py-2 space-y-2 shrink-0">
      {/* Proposal Review Card */}
      {proposal && (
        <div className="bg-[#19191d] border border-[#2f2f38] rounded px-3 py-2 flex flex-col gap-1.5">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0 flex items-center gap-2 text-[11px]">
              <span className="font-semibold text-white truncate">{proposal.summary}</span>
              <span className="text-[#52525b]" aria-hidden="true">·</span>
              <span className="text-[#8e8e98] whitespace-nowrap shrink-0">
                {proposal.source === 'local-llm' ? llmConfig.visionModel : 'Offline CV planner'}
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => onTogglePreviewBefore(!previewingBefore)}
                className={`px-2 py-1 text-[10.5px] rounded border transition-colors whitespace-nowrap ${
                  previewingBefore
                    ? 'bg-[#2a2a31] border-white text-white'
                    : 'border-[#32323a] text-[#a1a1aa] hover:text-white'
                }`}
              >
                {previewingBefore ? 'Showing Before' : 'Compare Before'}
              </button>
              <button
                type="button"
                onClick={onApplyProposal}
                className="px-2.5 py-1 text-[10.5px] font-medium bg-[#e85d2a] hover:bg-[#f26c3a] text-white rounded flex items-center gap-1 whitespace-nowrap"
              >
                <Check className="w-3 h-3" />
                <span>Apply (Undoable)</span>
              </button>
              <button
                type="button"
                onClick={onDismissProposal}
                className="p-1 text-[#8e8e98] hover:text-white"
                title="Discard proposal"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
          {proposal.changes.length > 0 && (
            <div className="text-[10.5px] font-mono tabular-nums text-[#a1a1aa] truncate">
              {proposal.changes.join(' · ')}
            </div>
          )}
        </div>
      )}

      {/* Command Input Row */}
      <form onSubmit={handleSubmit} className="flex items-center gap-2">
        <div className="flex items-center gap-2 flex-1 min-w-0 bg-[#17171a] border border-[#2a2a31] focus-within:border-[#e85d2a] rounded px-2.5 py-1.5 transition-colors">
          <Wand2 className="w-3.5 h-3.5 text-[#e85d2a] shrink-0" />
          <input
            type="text"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder='Describe an edit (e.g. "Fix blue cast on face, recover sky, subtle Portra 400")'
            className="flex-1 min-w-0 bg-transparent text-[11.5px] text-white placeholder:text-[#71717a] focus:outline-none"
          />
          <button
            type="submit"
            disabled={busy || !text.trim()}
            className="p-1 rounded bg-[#e85d2a] hover:bg-[#f26c3a] disabled:opacity-40 text-white transition-colors shrink-0"
            title="Generate validated JSON edit proposal"
          >
            {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ArrowRight className="w-3.5 h-3.5" />}
          </button>
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={() => onBatchDirector(text.trim() || 'Match exposure, fix WB cast, keep consistent film look')}
          className="px-2.5 py-1.5 text-[11px] font-medium bg-[#1f1f24] hover:bg-[#2a2a31] border border-[#2f2f37] text-[#e4e4e7] rounded flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
          title="Batch LLM Director: tailor exposure & WB across selected/all photos"
        >
          <Layers className="w-3.5 h-3.5" />
          <span>Batch Director</span>
        </button>
        <button
          type="button"
          onClick={onOpenLLMSettings}
          className="px-2 py-1.5 text-[10.5px] font-mono text-[#8e8e98] hover:text-white whitespace-nowrap shrink-0 transition-colors"
          title="Configure local Ollama / LM Studio endpoint"
        >
          {llmStatus === 'online' ? `${llmConfig.provider}` : 'Local LLM'}
        </button>
      </form>

      {/* Quick Prompts */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
        {QUICK_PROMPTS.map((q) => (
          <button
            key={q}
            type="button"
            onClick={() => {
              setText(q);
              onSubmitPrompt(q);
            }}
            className="px-2 py-0.5 text-[10px] text-[#8e8e98] hover:text-white bg-[#17171a] hover:bg-[#222227] border border-[#232328] rounded whitespace-nowrap shrink-0 transition-colors"
          >
            {q}
          </button>
        ))}
      </div>
    </div>
  );
};
