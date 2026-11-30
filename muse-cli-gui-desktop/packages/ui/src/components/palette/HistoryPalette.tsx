import { Command } from "cmdk";
import { useMemo } from "react";
import { useApp } from "../../app/context.js";
import { useImeGuard } from "../../app/ime.js";
import { promptHistory, uniquePrompts } from "../../model/fold.js";
import { MagnifyingGlassIcon } from "../ui/icons.js";
import { Modal } from "../ui/overlays.js";

/** The thread's sent prompts, searchable: picking one fills the composer with it. */
export function HistoryPalette(props: { open: boolean; onOpenChange: (open: boolean) => void; sessionId: string; onPick: (text: string) => void }) {
  const ime = useImeGuard();
  const fold = useApp((s) => s.threads[props.sessionId]?.fold ?? null);
  const prompts = useMemo(() => (fold ? uniquePrompts(promptHistory(fold)) : []), [fold]);
  return (
    <Modal
      open={props.open}
      onOpenChange={props.onOpenChange}
      title="Search sent prompts"
      hideTitle
      bare
      className="top-[12%] w-[min(620px,calc(100%-16px))] overflow-hidden"
    >
      <Command loop label="Search sent prompts">
        <div className="flex items-center gap-2.5 border-b border-line px-4">
          <MagnifyingGlassIcon size={16} className="shrink-0 text-subtle" />
          <Command.Input
            onCompositionStart={ime.onCompositionStart}
            onCompositionEnd={ime.onCompositionEnd}
            onKeyUp={ime.onKeyUp}
            onKeyDown={(event) => {
              // cmdk selects on Enter after compositionend in WebKit; stop IME keys before its root handler.
              if (ime.isImeKey(event)) {
                event.stopPropagation();
              }
            }}
            placeholder="Search prompts in this thread"
            className="h-12 min-w-0 flex-1 bg-transparent text-base text-fg outline-none placeholder:text-subtle"
          />
        </div>
        <Command.List className="max-h-[min(440px,62vh)] overflow-y-auto p-1.5">
          <Command.Empty className="px-3 py-10 text-center text-sm text-muted">
            {prompts.length === 0 ? "No prompts sent in this thread yet." : "Nothing matches that search."}
          </Command.Empty>
          {prompts.map((prompt, index) => (
            <Command.Item
              key={`${index}:${prompt.slice(0, 32)}`}
              value={prompt}
              title={prompt}
              onSelect={() => {
                props.onPick(prompt);
                props.onOpenChange(false);
              }}
              className="flex h-9 cursor-default items-center gap-3 rounded-lg px-2.5 text-sm text-fg outline-none select-none data-[selected=true]:bg-hover"
            >
              <span className="min-w-0 flex-1 truncate">{prompt.replace(/\s+/g, " ")}</span>
            </Command.Item>
          ))}
        </Command.List>
      </Command>
    </Modal>
  );
}
