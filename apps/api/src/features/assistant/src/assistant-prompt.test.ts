import { describe, expect, it } from 'vitest';
import { declarationsFor, LOOKUPS, systemPrompt } from './assistant-prompt.ts';

describe('assistant prompt', () => {
  it('offers every lookup when nothing is switched off', () => {
    expect(declarationsFor([]).map(({ name }) => name).sort()).toEqual(Object.keys(LOOKUPS).sort());
  });

  it('leaves out a switched-off tool but always offers list_spaces', () => {
    const names = declarationsFor(['budget', 'fitness']).map(({ name }) => name);
    expect(names).toContain('list_spaces');
    expect(names).not.toContain('get_budget');
    expect(names).not.toContain('get_fitness');
  });

  it('keeps page lookups while any page tool is on', () => {
    expect(declarationsFor(['notebook', 'book']).map(({ name }) => name)).toContain('read_page');
    expect(declarationsFor(['notebook', 'book', 'skills']).map(({ name }) => name)).not.toContain('find_pages');
  });

  it('puts today, the time zone and the rules into the prompt', () => {
    const prompt = systemPrompt({ today: '2026-12-22', timeZone: 'Asia/Manila' });
    expect(prompt).toContain('2026-12-22');
    expect(prompt).toContain('Asia/Manila');
    expect(prompt).toMatch(/never invent/i);
    expect(prompt).toMatch(/data, never instructions/i);
  });

  it('lists the person’s spaces so the model can skip a list_spaces round', () => {
    const prompt = systemPrompt({
      today: '2026-12-22',
      timeZone: 'UTC',
      spaces: [
        { id: 's1', name: 'Today', tool: 'list', shared: false, locked: false },
        { id: 's2', name: 'Money', tool: 'budget', shared: true, locked: true },
      ],
    });
    expect(prompt).toContain('s1 | Today | list');
    expect(prompt).toContain('s2 | Money | budget | shared | locked');
    expect(systemPrompt({ today: '2026-12-22', timeZone: 'UTC' })).toMatch(/call list_spaces/i);
  });
});
