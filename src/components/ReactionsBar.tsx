"use client";

import type { ReactionSummary, ReactionType } from "@/lib/auth-types";

export const REACTION_OPTIONS: Array<{
  type: ReactionType;
  label: string;
  emoji: string;
}> = [
  { type: "like", label: "Like", emoji: "👍" },
  { type: "love", label: "Love", emoji: "❤️" },
  { type: "haha", label: "Haha", emoji: "😂" },
  { type: "wow", label: "Wow", emoji: "😮" },
  { type: "sad", label: "Sad", emoji: "😢" },
  { type: "angry", label: "Angry", emoji: "😠" },
];

interface ReactionsBarProps {
  summary: ReactionSummary;
  commentCount: number;
  isCommentsOpen: boolean;
  isUpdating: boolean;
  onReact: (type: ReactionType) => void;
  onToggleComments: () => void;
}

export function ReactionsBar({
  summary,
  commentCount,
  isCommentsOpen,
  isUpdating,
  onReact,
  onToggleComments,
}: ReactionsBarProps) {
  return (
    <div className="mt-4 flex flex-col gap-3 border-t border-black/[.06] pt-3 dark:border-white/[.08]">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-500 dark:text-zinc-400">
        <span>
          {summary.reactionCount}{" "}
          {summary.reactionCount === 1 ? "reaction" : "reactions"}
          {summary.userReaction
            ? ` · You reacted with ${
                REACTION_OPTIONS.find((r) => r.type === summary.userReaction)
                  ?.label || summary.userReaction
              }`
            : ""}
        </span>

        <button
          type="button"
          onClick={onToggleComments}
          className="font-medium text-zinc-700 underline-offset-4 hover:underline dark:text-zinc-300"
        >
          {commentCount} {commentCount === 1 ? "comment" : "comments"}{" "}
          {isCommentsOpen ? "▲" : "▼"}
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {REACTION_OPTIONS.map((option) => {
          const count = summary.reactionCounts[option.type] || 0;
          const isActive = summary.userReaction === option.type;

          return (
            <button
              key={option.type}
              type="button"
              disabled={isUpdating}
              onClick={() => onReact(option.type)}
              aria-pressed={isActive}
              title={option.label}
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors disabled:opacity-60 ${
                isActive
                  ? "border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-950"
                  : "border-black/[.08] bg-zinc-50/70 text-zinc-700 hover:bg-black/[.05] dark:border-white/[.12] dark:bg-zinc-900/60 dark:text-zinc-300 dark:hover:bg-white/[.08]"
              }`}
            >
              <span aria-hidden="true">{option.emoji}</span>
              <span>{option.label}</span>
              {count > 0 && (
                <span
                  className={`rounded-full px-1.5 py-0.2 text-[11px] ${
                    isActive
                      ? "bg-white/20 text-white dark:bg-black/15 dark:text-zinc-950"
                      : "bg-black/[.06] text-zinc-600 dark:bg-white/[.1] dark:text-zinc-300"
                  }`}
                >
                  {count}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
