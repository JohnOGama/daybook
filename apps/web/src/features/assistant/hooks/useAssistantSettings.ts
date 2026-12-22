import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { type AssistantSettings, type AssistantTool, fetchAssistantSettings, saveAssistantSettings } from '../src/assistant-api';

export const ASSISTANT_SETTINGS_KEY = ['assistant-settings'];

export function useAssistantSettings() {
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: ASSISTANT_SETTINGS_KEY, queryFn: fetchAssistantSettings });

  const save = useMutation({
    mutationFn: saveAssistantSettings,
    onMutate: async (offTools) => {
      await queryClient.cancelQueries({ queryKey: ASSISTANT_SETTINGS_KEY });
      const before = queryClient.getQueryData<AssistantSettings>(ASSISTANT_SETTINGS_KEY);
      queryClient.setQueryData<AssistantSettings>(ASSISTANT_SETTINGS_KEY, { offTools });
      return { before };
    },
    onError: (_error, _offTools, context) => {
      queryClient.setQueryData(ASSISTANT_SETTINGS_KEY, context?.before);
      toast.error('Could not save the assistant settings');
    },
  });

  const setTool = (tool: AssistantTool, on: boolean) => {
    const current = queryClient.getQueryData<AssistantSettings>(ASSISTANT_SETTINGS_KEY)?.offTools ?? [];
    save.mutate(on ? current.filter((off) => off !== tool) : [...current.filter((off) => off !== tool), tool]);
  };

  return { offTools: query.data?.offTools ?? [], isPending: query.isPending, setTool };
}
