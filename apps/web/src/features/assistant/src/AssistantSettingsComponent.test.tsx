import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AssistantSettingsComponent } from './AssistantSettingsComponent';

const { toast } = vi.hoisted(() => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('sonner', () => ({ toast }));

let fetchMock: ReturnType<typeof vi.fn>;

function renderSettings() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>
      <AssistantSettingsComponent />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  fetchMock = vi.fn(async (_url: string, init?: RequestInit) => (init?.method === 'PUT' ? Response.json(JSON.parse(String(init.body))) : Response.json({ offTools: [] })));
  vi.stubGlobal('fetch', fetchMock);
  toast.error.mockClear();
});

afterEach(() => vi.unstubAllGlobals());

const saved = () => fetchMock.mock.calls.filter(([, init]) => init?.method === 'PUT').map(([, init]) => JSON.parse(String(init.body)));

it('lists every tool switched on, says Vault is never read, and switches one off', async () => {
  renderSettings();
  const budget = await screen.findByRole('switch', { name: 'Budget' });
  await waitFor(() => expect(budget).toBeChecked());
  expect(screen.getAllByRole('switch')).toHaveLength(12);
  expect(screen.getByText('Vault is never readable by the assistant.')).toBeInTheDocument();
  await userEvent.click(budget);
  expect(budget).not.toBeChecked();
  await waitFor(() => expect(saved()).toEqual([{ offTools: ['budget'] }]));
});

it('switches a tool back on, and puts it back when saving fails', async () => {
  fetchMock.mockImplementation(async (_url: string, init?: RequestInit) => (init?.method === 'PUT' ? new Response(null, { status: 500 }) : Response.json({ offTools: ['jobs'] })));
  renderSettings();
  const jobs = await screen.findByRole('switch', { name: 'Job hunt' });
  await waitFor(() => expect(jobs).not.toBeChecked());
  await userEvent.click(jobs);
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Could not save the assistant settings'));
  expect(saved()).toEqual([{ offTools: [] }]);
  await waitFor(() => expect(jobs).not.toBeChecked());
});
