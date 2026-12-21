import { describe, expect, it } from 'vitest';
import type { DescribedExercise } from '../../budget/index.ts';
import { describedItem } from './exercise-match.ts';
import type { ExerciseDto } from './fitness-workout-service.ts';

const exercise = (name: string, kind: ExerciseDto['kind']): ExerciseDto => ({ id: name, name, kind, equipment: null, primary: ['chest'], secondary: [], custom: false });
const known = [exercise('Bench press, incline', 'weight'), exercise('Bench press', 'weight'), exercise('Running', 'time')];
const set = { reps: 8, weightG: 60_000, seconds: null, meters: null };
const described = (search: string, kind: DescribedExercise['kind']): DescribedExercise => ({ name: 'Mine', search, kind, primary: ['quads'], secondary: [], sets: [set] });

describe('describedItem', () => {
  it('takes the shortest known exercise of the same kind holding every word, with its sets done', () => {
    expect(describedItem(described('bench press', 'weight'), known)).toEqual({ exerciseId: 'Bench press', name: 'Bench press', kind: 'weight', primary: ['chest'], secondary: [], sets: [{ ...set, done: true }] });
  });

  it('keeps the AI exercise as a one-off when nothing of that kind matches', () => {
    expect(describedItem(described('bench press', 'reps'), known)).toMatchObject({ exerciseId: null, name: 'Mine', kind: 'reps', primary: ['quads'] });
    expect(describedItem(described('', 'time'), known)).toMatchObject({ exerciseId: null });
  });
});
