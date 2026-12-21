'use client';

import { useMutation } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/shared/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/shared/components/ui/dialog';
import { Textarea } from '@/shared/components/ui/textarea';
import { useToday } from '@/shared/hooks/useToday';
import { useFitnessSpaceId } from '../hooks/useFitness';
import { useFitnessMutations } from '../hooks/useFitnessMutations';
import { describeWorkout } from './fitness-api';

type DescribeWorkoutDialogProps = { day: string; open: boolean; onOpenChange: (open: boolean) => void };

// The AI reads a typed workout and it is added to the day as done, with Undo; it can then be fixed in the editor.
// On a future day its sets are left to tick, like any planned workout.
export function DescribeWorkoutDialogComponent({ day, open, onOpenChange }: DescribeWorkoutDialogProps) {
  const spaceId = useFitnessSpaceId();
  const today = useToday();
  const { addWorkout, deleteWorkoutWithUndo } = useFitnessMutations();
  const [text, setText] = useState('');
  const [note, setNote] = useState<string | null>(null);
  const reading = useMutation({ mutationFn: describeWorkout });

  function handleLog(event: FormEvent) {
    event.preventDefault();
    if (!spaceId || !text.trim() || reading.isPending) return;
    setNote(null);
    reading.mutate(
      { spaceId, text },
      {
        onSuccess: ({ name, items }) => {
          if (items.length === 0) return setNote('The AI found no exercise in that. Try naming each one with its sets.');
          const done = day <= today;
          const workout = { id: crypto.randomUUID(), day, name, items: items.map((item) => ({ ...item, sets: item.sets.map((set) => ({ ...set, done })) })) };
          addWorkout.mutate(workout);
          toast(`Logged ${name}`, { action: { label: 'Undo', onClick: () => deleteWorkoutWithUndo(workout) } });
          setText('');
          onOpenChange(false);
        },
        onError: () => setNote("The AI couldn't read that just now. Please try again."),
      },
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={handleLog} className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>Describe your workout</DialogTitle>
            <DialogDescription>Write it as you would say it. The AI works out each exercise and its sets.</DialogDescription>
          </DialogHeader>
          <Textarea
            autoFocus
            rows={4}
            maxLength={2000}
            aria-label="What did you do?"
            placeholder="Bench press 3x8 at 60kg, 3x12 pull-ups, then a 5k run in 25 minutes"
            value={text}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) handleLog(event);
            }}
          />
          {note && (
            <p role="alert" className="text-sm text-muted-foreground">
              {note}
            </p>
          )}
          <DialogFooter>
            <Button type="submit" disabled={!text.trim() || reading.isPending}>
              Log workout
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
