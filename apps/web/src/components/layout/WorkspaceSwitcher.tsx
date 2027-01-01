'use client';

import { ChevronDown } from 'lucide-react';
import { useApp } from '@/providers/AppProvider';

export function WorkspaceSwitcher() {
  const { workspaces, workspace, switchWorkspace } = useApp();
  if (!workspace) return null;

  return (
    <label
      title="Switch demo workspace"
      className="relative flex h-10 cursor-pointer items-center gap-2 rounded-xl border border-line bg-white/[0.04] py-1.5 pl-1.5 pr-8 text-sm transition-colors hover:border-line-strong"
    >
      <span
        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[0.68rem] font-bold"
        style={{ backgroundColor: `${workspace.accent}26`, color: workspace.accent }}
        aria-hidden="true"
      >
        {workspace.initials}
      </span>
      <span className="hidden max-w-[9.5rem] truncate text-sm font-medium text-ink sm:block">
        {workspace.name}
      </span>
      <select
        aria-label="Switch demo workspace"
        value={workspace.id}
        onChange={(event) => switchWorkspace(event.target.value)}
        className="absolute inset-0 h-full w-full cursor-pointer appearance-none rounded-xl opacity-0"
      >
        {workspaces.map((item) => (
          <option key={item.id} value={item.id}>
            {item.name}
          </option>
        ))}
      </select>
      <ChevronDown
        aria-hidden="true"
        className="pointer-events-none absolute right-2.5 h-4 w-4 text-faint"
      />
    </label>
  );
}
