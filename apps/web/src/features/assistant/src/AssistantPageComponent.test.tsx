import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConversationMessage, ConversationState } from '../hooks/useAssistantConversation';
import { AssistantPageComponent, greeting } from './AssistantPageComponent';
import { dotField, pushAway, ThinkingDotsComponent } from './ThinkingDotsComponent';

const conversation = vi.hoisted(() => ({
  current: {} as {
    messages: ConversationMessage[];
    state: ConversationState;
    mode: 'chat' | 'voice';
    level: number;
    error: string | null;
    send: ReturnType<typeof vi.fn>;
    stop: ReturnType<typeof vi.fn>;
    clear: ReturnType<typeof vi.fn>;
    startVoice: ReturnType<typeof vi.fn>;
    stopVoice: ReturnType<typeof vi.fn>;
  },
}));
vi.mock('../hooks/useAssistantConversation', () => ({ useAssistantConversation: () => conversation.current }));

const message = (id: string, role: ConversationMessage['role'], text: string, extra: Partial<ConversationMessage> = {}): ConversationMessage => ({ id, role, text, streaming: false, via: 'chat', ...extra });
const status = () => screen.getByRole('status').textContent;

beforeEach(() => {
  conversation.current = { messages: [], state: 'idle', mode: 'chat', level: 0, error: null, send: vi.fn(), stop: vi.fn(), clear: vi.fn(), startVoice: vi.fn(), stopVoice: vi.fn() };
});

describe('AssistantPageComponent', () => {
  it('shows the greeting and suggestions before any message, and the conversation after', () => {
    vi.setSystemTime(new Date(2026, 10, 16, 19, 0));
    const { rerender } = render(<AssistantPageComponent />);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Good evening. What can I help with?');
    expect(screen.getByRole('button', { name: "What's on today?" })).toBeInTheDocument();
    vi.useRealTimers();
    conversation.current.messages = [message('1', 'user', "What's on today?"), message('2', 'assistant', 'Three things.\nThe review first.', { streaming: true })];
    rerender(<AssistantPageComponent />);
    expect(screen.queryByRole('heading', { level: 1 })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: "What's on today?" })).not.toBeInTheDocument();
    const log = screen.getByRole('log');
    expect(log).toHaveTextContent("What's on today?");
    expect(log).toHaveTextContent('Three things.');
  });

  it('a suggestion is sent as a message', async () => {
    render(<AssistantPageComponent />);
    await userEvent.click(screen.getByRole('button', { name: "What's on today?" }));
    expect(conversation.current.send).toHaveBeenCalledWith("What's on today?");
  });

  it('sending clears the input; a blank one sends nothing', async () => {
    render(<AssistantPageComponent />);
    const input = screen.getByRole('textbox', { name: 'Ask the assistant' });
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(conversation.current.send).not.toHaveBeenCalled();
    await userEvent.type(input, 'Plan my week{Enter}');
    expect(conversation.current.send).toHaveBeenCalledWith('Plan my week');
    expect(input).toHaveValue('');
  });

  it('shows the status line for each state', () => {
    const { rerender } = render(<AssistantPageComponent />);
    for (const [state, line] of [
      ['idle', 'Ready when you are'],
      ['thinking', 'Thinking…'],
      ['listening', 'Listening…'],
      ['speaking', 'Speaking…'],
    ] as const) {
      conversation.current.state = state;
      rerender(<AssistantPageComponent />);
      expect(status()).toBe(line);
    }
  });

  it('swaps Send for Stop while a reply streams', async () => {
    conversation.current.messages = [message('1', 'user', 'Hi'), message('2', 'assistant', 'Hel', { streaming: true })];
    conversation.current.state = 'speaking';
    render(<AssistantPageComponent />);
    expect(screen.queryByRole('button', { name: 'Send' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Stop' }));
    expect(conversation.current.stop).toHaveBeenCalled();
  });

  it('the mic starts and stops voice', async () => {
    const { rerender } = render(<AssistantPageComponent />);
    await userEvent.click(screen.getByRole('button', { name: 'Talk' }));
    expect(conversation.current.startVoice).toHaveBeenCalled();
    conversation.current.mode = 'voice';
    conversation.current.state = 'listening';
    rerender(<AssistantPageComponent />);
    await userEvent.click(screen.getByRole('button', { name: 'Stop talking' }));
    expect(conversation.current.stopVoice).toHaveBeenCalled();
    // Typing still works in voice mode.
    expect(screen.getByRole('button', { name: 'Send' })).toBeInTheDocument();
  });

  it('says AI is off when the server has no key, and keeps the input', () => {
    conversation.current.error = 'AI features are off. Set GEMINI_API_KEY on the server to turn them on.';
    render(<AssistantPageComponent />);
    expect(screen.getByRole('alert')).toHaveTextContent('GEMINI_API_KEY');
    expect(screen.getByRole('textbox', { name: 'Ask the assistant' })).toBeInTheDocument();
  });

  it('Clear starts again', async () => {
    conversation.current.messages = [message('1', 'user', 'Hi'), message('2', 'assistant', 'Hello.')];
    render(<AssistantPageComponent />);
    await userEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(conversation.current.clear).toHaveBeenCalled();
  });

  it('leaves out an empty reply that is still thinking', () => {
    conversation.current.messages = [message('1', 'user', 'Hi'), message('2', 'assistant', '', { streaming: true })];
    conversation.current.state = 'thinking';
    render(<AssistantPageComponent />);
    expect(screen.getByRole('log').querySelectorAll('[data-role]')).toHaveLength(1);
  });
});

describe('ThinkingDotsComponent', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  const label = () => screen.getByRole('img').getAttribute('aria-label');

  it('switches state on the field only, so the dots never restart and glide from one state to the other', () => {
    const { rerender } = render(<ThinkingDotsComponent thinking={false} />);
    const img = screen.getByRole('img');
    const dots = () => [...img.children] as HTMLElement[];
    // Every dot keeps the same classes and timings in both states; only the field's class changes.
    const snapshot = () => dots().map((dot) => dot.outerHTML);
    const idle = snapshot();
    expect(img.className).not.toContain('assistant-field-thinking');
    // Idle twinkles at scattered times; the breath follows distance from the centre.
    expect(new Set(dots().map((dot) => dot.style.getPropertyValue('--twinkle-delay'))).size).toBeGreaterThan(20);
    expect(new Set(dots().map((dot) => dot.style.getPropertyValue('--breath-delay'))).size).toBeGreaterThan(3);
    rerender(<ThinkingDotsComponent thinking />);
    expect(img.className).toContain('assistant-field-thinking');
    expect(snapshot()).toEqual(idle);
  });

  it('glides the thinking strength up frame by frame, then back down, so every browser animates it', () => {
    const { rerender } = render(<ThinkingDotsComponent thinking={false} />);
    const amp = () => Number(screen.getByRole('img').style.getPropertyValue('--amp') || 0);
    rerender(<ThinkingDotsComponent thinking />);
    expect(label()).toBe('Thinking…');
    act(() => vi.advanceTimersByTime(350));
    expect(amp()).toBeGreaterThan(0);
    expect(amp()).toBeLessThan(1);
    act(() => vi.advanceTimersByTime(400));
    expect(amp()).toBe(1);
    rerender(<ThinkingDotsComponent thinking={false} />);
    expect(label()).toBe('Ready when you are');
    act(() => vi.advanceTimersByTime(750));
    expect(amp()).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('follows the voice level quickly when not thinking, and settles', () => {
    const { rerender } = render(<ThinkingDotsComponent thinking={false} level={0} />);
    const amp = () => Number(screen.getByRole('img').style.getPropertyValue('--amp') || 0);
    rerender(<ThinkingDotsComponent thinking={false} level={0.6} />);
    act(() => vi.advanceTimersByTime(200));
    expect(amp()).toBeCloseTo(0.6);
    rerender(<ThinkingDotsComponent thinking={false} level={0.2} />);
    act(() => vi.advanceTimersByTime(200));
    expect(amp()).toBeCloseTo(0.2);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('thinking breathes out from the centre: no circling, dots farther out start later', () => {
    const field = dotField();
    const centre = field.find((dot) => dot.x === 80 && dot.y === 80);
    const left = field.find((dot) => dot.x === 0 && dot.y === 80);
    const right = field.find((dot) => dot.x === 160 && dot.y === 80);
    // Same distance, same moment: the breath is round, not a sweep going round.
    expect(left?.breath).toBe(right?.breath);
    expect(centre?.breath).toBe(0);
    expect(right?.breath).toBeGreaterThan(0);
    // And the idle twinkle is the same on every render, not random each time.
    expect(dotField().map((dot) => dot.twinkle)).toEqual(field.map((dot) => dot.twinkle));
  });

  it('gives every dot a way to move: in and out from the centre while thinking, a small drift while idle', () => {
    const field = dotField();
    const right = field.find((dot) => dot.x === 160 && dot.y === 80);
    expect(right?.dx).toBeCloseTo(1);
    expect(right?.dy).toBeCloseTo(0);
    expect(field.every((dot) => Math.abs(dot.fx) <= 4 && Math.abs(dot.fy) <= 4)).toBe(true);
    expect(new Set(field.map((dot) => `${dot.fx},${dot.fy}`)).size).toBeGreaterThan(10);

    render(<ThinkingDotsComponent thinking={false} />);
    const dot = screen.getByRole('img').children[0] as HTMLElement;
    expect(['--dx', '--dy', '--fx', '--fy'].every((name) => dot.style.getPropertyValue(name) !== '')).toBe(true);
  });
});

describe('pushAway', () => {
  const dot = { x: 80, y: 80 };
  it('pushes a dot near the pointer straight away from it, harder the closer it is, and grows it', () => {
    const near = pushAway(dot, { x: 83 - 10, y: 83 });
    const nearer = pushAway(dot, { x: 83 - 4, y: 83 });
    expect(near.x).toBeGreaterThan(0);
    expect(near.y).toBeCloseTo(0);
    expect(nearer.x).toBeGreaterThan(near.x);
    expect(nearer.x).toBeLessThanOrEqual(12);
    expect(near.grow).toBeGreaterThan(1);
  });

  it('leaves dots outside the reach alone', () => {
    expect(pushAway(dot, { x: 300, y: 300 })).toEqual({ x: 0, y: 0, grow: 1 });
  });

  it('moves the dots under the pointer, and lets them go when it leaves', () => {
    vi.useFakeTimers();
    render(<ThinkingDotsComponent thinking={false} />);
    const field = screen.getByRole('img');
    field.getBoundingClientRect = () => ({ left: 0, top: 0, right: 166, bottom: 166, width: 166, height: 166, x: 0, y: 0, toJSON: () => ({}) });
    const centre = [...field.children].find((d) => (d as HTMLElement).style.left === '80px' && (d as HTMLElement).style.top === '80px') as HTMLElement;
    // The pointer just left of the centre dot's middle (83, 83): it is pushed right.
    fireEvent.pointerMove(field, { clientX: 76, clientY: 83 });
    act(() => vi.advanceTimersByTime(20));
    expect(Number.parseFloat(centre.style.getPropertyValue('--hx'))).toBeGreaterThan(0);
    fireEvent.pointerLeave(field);
    act(() => vi.advanceTimersByTime(20));
    expect(centre.style.getPropertyValue('--hx')).toBe('0px');
    vi.useRealTimers();
  });
});

describe('dotField', () => {
  it('keeps the grid to a circle', () => {
    const dots = dotField();
    expect(dots.every((dot) => dot.distance <= 5.2)).toBe(true);
    expect(dots.length).toBeGreaterThanOrEqual(75);
    expect(dots.length).toBeLessThanOrEqual(90);
    for (const corner of [
      [0, 0],
      [160, 0],
      [0, 160],
      [160, 160],
    ]) {
      expect(dots.some((dot) => dot.x === corner[0] && dot.y === corner[1])).toBe(false);
    }
  });
});

describe('greeting', () => {
  it.each([
    [9, 'Good morning. What can I help with?'],
    [12, 'Good afternoon. What can I help with?'],
    [18, 'Good evening. What can I help with?'],
  ])('at %i:00 says %s', (hour, text) => {
    expect(greeting(hour)).toBe(text);
  });
});
