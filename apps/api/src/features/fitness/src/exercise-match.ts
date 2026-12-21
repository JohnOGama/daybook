import type { DescribedExercise } from '../../budget/index.ts';
import type { WorkoutInput } from './fitness-schemas.ts';
import type { ExerciseDto } from './fitness-workout-service.ts';

// A described exercise becomes the space's own exercise of the same kind whose name holds every search word (the
// shortest, so "bench press" finds "Bench press" before "Bench press, incline"), or else a one-off with the AI's muscles.
// Its sets are done: describing a workout logs what was done.
export function describedItem({ search, sets, ...exercise }: DescribedExercise, known: ExerciseDto[]): WorkoutInput['items'][number] {
  const words = search.split(/\s+/).filter(Boolean);
  const found = known
    .filter(({ name, kind }) => kind === exercise.kind && words.length > 0 && words.every((word) => name.toLowerCase().includes(word)))
    .sort((a, b) => a.name.length - b.name.length)[0];
  const done = sets.map((set) => ({ ...set, done: true }));
  if (!found) return { exerciseId: null, ...exercise, sets: done };
  return { exerciseId: found.id, name: found.name, kind: found.kind, primary: found.primary, secondary: found.secondary, sets: done };
}
