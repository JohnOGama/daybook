'use client';

import { Skeleton } from 'skullet/react';
import { Label } from '@/shared/components/ui/label';
import { Switch } from '@/shared/components/ui/switch';
import { useAssistantSettings } from '../hooks/useAssistantSettings';
import { ASSISTANT_TOOLS, TOOL_LABELS } from './assistant-api';

export function AssistantSettingsComponent() {
  const { offTools, isPending, setTool } = useAssistantSettings();

  return (
    <Skeleton loading={isPending} label="Loading the assistant settings">
      <div className="flex flex-col gap-4">
        <ul className="grid gap-x-8 gap-y-3 rounded-xl border bg-card p-4 sm:grid-cols-2">
          {ASSISTANT_TOOLS.map((tool) => (
            <li key={tool} className="flex items-center justify-between gap-4">
              <Label htmlFor={`assistant-tool-${tool}`} className="font-normal">
                {TOOL_LABELS[tool]}
              </Label>
              <Switch id={`assistant-tool-${tool}`} checked={!offTools.includes(tool)} onCheckedChange={(on) => setTool(tool, on)} disabled={isPending} />
            </li>
          ))}
        </ul>
        <p className="text-sm text-muted-foreground">Vault is never readable by the assistant.</p>
      </div>
    </Skeleton>
  );
}
