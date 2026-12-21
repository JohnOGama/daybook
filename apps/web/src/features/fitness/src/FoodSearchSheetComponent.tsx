'use client';

import { useMutation, useQueries } from '@tanstack/react-query';
import { ArrowLeft, ListPlus, Plus } from 'lucide-react';
import { type FormEvent, type ReactNode, useState } from 'react';
import { Skeleton } from 'skullet/react';
import { toast } from 'sonner';
import { Button } from '@/shared/components/ui/button';
import { Checkbox } from '@/shared/components/ui/checkbox';
import { Input } from '@/shared/components/ui/input';
import { Textarea } from '@/shared/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/shared/components/ui/select';
import { DrawerCloseButtonComponent } from '@/shared/components/DrawerCloseButtonComponent';
import { Drawer, DrawerContent, DrawerDescription, DrawerHeader, DrawerTitle } from '@/shared/components/ui/drawer';
import { useFitnessSpaceId } from '../hooks/useFitness';
import { useFitnessMutations } from '../hooks/useFitnessMutations';
import { useFoodSearch } from '../hooks/useFoodSearch';
import { describeFoods, type EatenFood, searchFoods } from './fitness-api';
import { formatGrams, formatKcal, parseAmount } from './fitness-format';
import { type Food, type FoodItem, type FoodLog, type Meal, MEAL_LABELS, MEALS } from './fitness-types';
import { type DescribedFood, parseDescription } from './food-describe';
import { formatQuantity, itemFor, lastItem, scaleItem, type ServingChoice, servingsFor } from './food-math';

// `pick` hands the chosen food and amount back to the caller (a meal plan); the others write to a day's log.
export type FoodSheetState =
  | { mode: 'add'; day: string; meal: Meal }
  | { mode: 'edit'; log: FoodLog }
  | { mode: 'pick'; meal: Meal; onPick: (item: FoodItem, meal: Meal) => void }
  | null;

const SAMPLE_FOODS: Food[] = ['Rice, white, cooked', 'Chicken breast, grilled', 'Egg, whole, boiled', 'Banana, raw'].map((name, index) => ({
  id: `sample-${index}`,
  name,
  category: null,
  custom: false,
  kcal: 130,
  proteinMg: 2700,
  carbsMg: 28_000,
  fatMg: 300,
  fiberMg: 400,
  servings: [],
}));

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1.5 text-sm">
      <span className="font-medium">{label}</span>
      {children}
    </label>
  );
}

function MealSelect({ value, onChange }: { value: Meal; onChange: (meal: Meal) => void }) {
  return (
    <Select value={value} onValueChange={(meal) => onChange(meal as Meal)}>
      <SelectTrigger aria-label="Meal" className="w-full">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {MEALS.map((meal) => (
          <SelectItem key={meal} value={meal}>
            {MEAL_LABELS[meal]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function Numbers({ item }: { item: Pick<FoodItem, 'kcal' | 'proteinMg' | 'carbsMg' | 'fatMg'> | null }) {
  return (
    <p aria-label="Calories and macros for this amount" className="rounded-lg border bg-card px-3 py-2 text-sm tabular-nums">
      {item ? `${formatKcal(item.kcal)} · protein ${formatGrams(item.proteinMg)} · carbs ${formatGrams(item.carbsMg)} · fat ${formatGrams(item.fatMg)}` : 'Type an amount above zero.'}
    </p>
  );
}

// What a row in the food list says under the name: last time's amount, or calories per 100 g and per serving.
function foodDetail(food: Food, last: FoodItem | null): string {
  if (last) return `Last time ${formatQuantity(last)} · ${formatKcal(last.kcal)}`;
  const serving = food.servings[0];
  const perServing = serving ? ` · ${serving.label} ${formatKcal(itemFor(food, 1, serving).kcal)}` : '';
  return `${formatKcal(food.kcal)} per 100 g${perServing}${food.custom ? ' · yours' : ''}`;
}

type SearchProps = { onChoose: (food: Food) => void; onCreate: (name: string) => void; onQuickAdd: (item: FoodItem) => void; onDescribe: () => void };

function Search({ onChoose, onCreate, onQuickAdd, onDescribe }: SearchProps) {
  const [text, setText] = useState('');
  const { data, isPending, isError } = useFoodSearch(text);
  const foods = isPending ? SAMPLE_FOODS : (data ?? []);
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 p-4">
      <Input autoFocus aria-label="Search foods" placeholder="Search foods, for example cooked rice" value={text} onChange={(event) => setText(event.target.value)} />
      {isError && (
        <p role="alert" className="text-sm text-destructive">
          Could not search foods. Please try again.
        </p>
      )}
      {!text.trim() && foods.length > 0 && <p className="text-xs font-medium text-muted-foreground">Recently logged</p>}
      <Skeleton loading={isPending} label="Loading foods">
        <ul aria-label="Foods" className="flex min-h-0 flex-1 flex-col overflow-y-auto">
          {foods.map((food) => {
            const last = lastItem(food);
            return (
              <li key={food.id} className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => onChoose(food)}
                  className="flex min-w-0 flex-1 flex-col rounded-lg px-2 py-2 text-left outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span className="text-sm font-medium">{food.name}</span>
                  <span className="text-xs text-muted-foreground tabular-nums">{foodDetail(food, last)}</span>
                </button>
                {last && (
                  <Button type="button" variant="outline" size="sm" className="shrink-0" aria-label={`Add ${formatQuantity(last)} of ${food.name} again`} onClick={() => onQuickAdd(last)}>
                    <Plus aria-hidden />
                    Add
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      </Skeleton>
      {!isPending && !isError && foods.length === 0 && (
        <p className="text-sm text-muted-foreground">{text.trim() ? 'No foods match that.' : 'Search the food list, or add a food of your own.'}</p>
      )}
      <Button type="button" variant="outline" onClick={() => onCreate(text.trim())}>
        <Plus aria-hidden />
        {text.trim() ? `Add “${text.trim()}” as my own food` : 'Add my own food'}
      </Button>
      <Button type="button" variant="outline" onClick={onDescribe}>
        <ListPlus aria-hidden />
        Describe what you ate
      </Button>
    </div>
  );
}

type AmountProps = { food: Food; meal: Meal; canPlan: boolean; onBack: () => void; onAdd: (item: FoodItem, meal: Meal, eaten: boolean) => void };

function Amount({ food, meal: startingMeal, canPlan, onBack, onAdd }: AmountProps) {
  const { addServing } = useFitnessMutations();
  const [added, setAdded] = useState<ServingChoice[]>([]);
  const servings = [...servingsFor(food), ...added];
  const last = lastItem(food);
  const [servingLabel, setServingLabel] = useState(last?.servingLabel ?? 'g');
  const [amount, setAmount] = useState(last ? String(last.quantityMilli / 1000) : '100');
  const [meal, setMeal] = useState(startingMeal);
  const [eaten, setEaten] = useState(true);
  const [newLabel, setNewLabel] = useState('');
  const [newGrams, setNewGrams] = useState('');
  const serving = servings.find(({ label }) => label === servingLabel) ?? servings[0];
  const quantity = parseAmount(amount);
  const item = quantity === null ? null : itemFor(food, quantity, serving);
  const servingGrams = parseAmount(newGrams);

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (item) onAdd(item, meal, eaten);
  }

  function saveServing() {
    const label = newLabel.trim();
    if (!label || servingGrams === null || servings.some((existing) => existing.label === label)) return;
    const amountMg = Math.round(servingGrams * 1000);
    addServing.mutate({ id: crypto.randomUUID(), foodId: food.id, label, amountMg });
    setAdded((current) => [...current, { label, amountMg }]);
    setServingLabel(label);
    setAmount('1');
    setNewLabel('');
    setNewGrams('');
  }

  return (
    <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4">
      <Button type="button" variant="ghost" size="sm" className="self-start text-muted-foreground" onClick={onBack}>
        <ArrowLeft aria-hidden />
        Back to search
      </Button>
      <div>
        <p className="text-sm font-semibold">{food.name}</p>
        <p className="text-xs text-muted-foreground tabular-nums">
          Per 100 g: {formatKcal(food.kcal)} · protein {formatGrams(food.proteinMg)} · carbs {formatGrams(food.carbsMg)} · fat {formatGrams(food.fatMg)}
        </p>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Amount">
          <Input autoFocus inputMode="decimal" autoComplete="off" className="tabular-nums" value={amount} onChange={(event) => setAmount(event.target.value)} />
        </Field>
        <Field label="Serving">
          <Select
            value={serving.label}
            onValueChange={(label) => {
              setServingLabel(label);
              setAmount(label === 'g' ? '100' : '1');
            }}
          >
            <SelectTrigger aria-label="Serving" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {servings.map(({ label, amountMg }) => (
                <SelectItem key={label} value={label}>
                  {label}
                  {/^\d/.test(label) || !['g', 'kg', 'oz', 'lb'].includes(label) ? ` (${formatGrams(amountMg)})` : ''}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      </div>
      <Numbers item={item} />
      <Field label="Meal">
        <MealSelect value={meal} onChange={setMeal} />
      </Field>
      {canPlan && (
        <label className="flex items-center gap-2 text-sm">
          <Checkbox checked={eaten} onCheckedChange={(checked) => setEaten(checked === true)} />
          I have eaten this (untick to add it as planned)
        </label>
      )}
      <details className="rounded-lg border px-3 py-2 text-sm">
        <summary className="cursor-pointer font-medium">Add a serving size for this food</summary>
        <p className="mt-2 text-xs text-muted-foreground">For example “1 tbsp” or “my bowl”, and what it weighs. It is saved for next time.</p>
        <div className="mt-2 grid grid-cols-[1fr_6rem_auto] items-end gap-2">
          <Input aria-label="Serving name" placeholder="1 tbsp" maxLength={40} value={newLabel} onChange={(event) => setNewLabel(event.target.value)} />
          <Input aria-label="Serving weight in grams" placeholder="grams" inputMode="decimal" value={newGrams} onChange={(event) => setNewGrams(event.target.value)} />
          <Button type="button" variant="outline" disabled={!newLabel.trim() || servingGrams === null} onClick={saveServing}>
            Save
          </Button>
        </div>
      </details>
      <Button type="submit" disabled={!item} className="mt-auto">
        {canPlan ? 'Add to day' : 'Add to plan'}
      </Button>
    </form>
  );
}

type Choice = { foodId?: string; amount?: string; unit?: string };
// `estimate` is the AI's own numbers for the food, offered first and logged as a one-off (no food id).
type Line = DescribedFood & { estimate?: Food };

const SAMPLE_LINES: Line[] = SAMPLE_FOODS.slice(0, 2).map((food) => ({ text: food.name, quantity: 150, unit: 'g', search: '', estimate: food }));

function lineFor(food: EatenFood, index: number): Line {
  const per100g = (value: number) => Math.round((value * 100_000) / food.amountMg);
  const estimate: Food = {
    id: `estimate-${index}`,
    name: food.name,
    category: null,
    custom: false,
    kcal: per100g(food.kcal),
    proteinMg: per100g(food.proteinMg),
    carbsMg: per100g(food.carbsMg),
    fatMg: per100g(food.fatMg),
    fiberMg: per100g(food.fiberMg),
    servings: [],
  };
  return { text: food.name, quantity: food.amountMg / 1000, unit: 'g', search: food.search, estimate };
}

// One described food: the AI estimate or best match (or the one picked), at the given amount, or a serving or 100 g when none was given.
function describedRow(line: Line, foods: Food[], choice: Choice) {
  const food = foods.find(({ id }) => id === choice.foodId) ?? foods[0];
  if (!food) return null;
  const servings = servingsFor(food);
  const fallback = (line.unit && servings.find(({ label }) => label === line.unit)) || food.servings[0] || servings[0];
  const serving = servings.find(({ label }) => label === choice.unit) ?? fallback;
  const amount = choice.amount ?? String(line.quantity ?? (serving.label === 'g' ? 100 : 1));
  const quantity = parseAmount(amount);
  const item = quantity === null ? null : { ...itemFor(food, quantity, serving), foodId: food === line.estimate ? null : food.id };
  return { food, servings, serving, amount, item };
}

function Describe({ onBack, onAdd }: { onBack: () => void; onAdd: (items: FoodItem[]) => void }) {
  const spaceId = useFitnessSpaceId();
  const [text, setText] = useState('');
  const [lines, setLines] = useState<Line[]>([]);
  const [choices, setChoices] = useState<Choice[]>([]);
  const [note, setNote] = useState<string | null>(null);
  const reading = useMutation({ mutationFn: describeFoods });
  const results = useQueries({
    queries: lines.map(({ search }) => ({
      queryKey: ['fitness-foods', spaceId, search],
      queryFn: () => searchFoods(spaceId as string, search),
      enabled: Boolean(spaceId),
    })),
  });
  const pending = reading.isPending || results.some(({ isPending }) => isPending);
  const shown = reading.isPending ? SAMPLE_LINES : lines;
  const rows = shown.map((line, index) => {
    const result = reading.isPending ? undefined : results[index];
    const found = !result || result.isPending ? SAMPLE_FOODS : (result.data ?? []);
    const foods = line.estimate ? [line.estimate, ...found.slice(0, 9)] : found.slice(0, 10);
    return { line, foods, row: describedRow(line, foods, choices[index] ?? {}) };
  });
  const items = pending ? [] : rows.flatMap(({ row }) => (row?.item ? [row.item] : []));

  const choose = (index: number, change: Choice) =>
    setChoices((current) => Object.assign([...current], { [index]: { ...current[index], ...change } }));

  // The AI reads the text; if it can't, the simple reader takes over so the foods can still be found.
  function handleFind(event: FormEvent) {
    event.preventDefault();
    if (!spaceId || !text.trim() || reading.isPending) return;
    setChoices([]);
    reading.mutate(
      { spaceId, text },
      {
        onSuccess: ({ foods }) => {
          setLines(foods.map(lineFor));
          setNote(foods.length === 0 ? 'The AI found no food in that. Try naming each food and how much.' : null);
        },
        onError: () => {
          setLines(parseDescription(text));
          setNote("The AI couldn't read that just now, so it was read without it. Check each food and amount.");
        },
      },
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4">
      <Button type="button" variant="ghost" size="sm" className="self-start text-muted-foreground" onClick={onBack}>
        <ArrowLeft aria-hidden />
        Back to search
      </Button>
      <form onSubmit={handleFind} className="flex flex-col gap-2">
        <Field label="What did you eat?">
          <Textarea
            autoFocus
            rows={3}
            maxLength={2000}
            placeholder="350g chicken breast, 250g oatmeal"
            value={text}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) handleFind(event);
            }}
          />
        </Field>
        <p className="text-xs text-muted-foreground">Write it as you would say it. The AI works out each food and how much, and estimates its numbers.</p>
        <Button type="submit" variant="outline" disabled={!text.trim() || reading.isPending}>
          Find foods
        </Button>
      </form>
      {results.some(({ isError }) => isError) && (
        <p role="alert" className="text-sm text-destructive">
          Could not search foods. Please try again.
        </p>
      )}
      {note && <p className="text-sm text-muted-foreground">{note}</p>}
      {shown.length > 0 && (
        <Skeleton loading={pending} label="Finding foods">
          <ul aria-label="Described foods" className="flex flex-col gap-3">
            {rows.map(({ line, foods, row }, index) => (
              <li key={`${index}-${line.text}`} className="flex flex-col gap-2 rounded-lg border p-3">
                {!line.estimate && <p className="text-xs text-muted-foreground">“{line.text}”</p>}
                {row ? (
                  <>
                    <Select value={row.food.id} onValueChange={(foodId) => choose(index, { foodId, unit: undefined })}>
                      <SelectTrigger aria-label={`Food for ${line.text}`} className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {foods.map((food) => (
                          <SelectItem key={food.id} value={food.id}>
                            {food === line.estimate ? `${food.name} (AI estimate)` : food.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <div className="grid grid-cols-2 gap-2">
                      <Input
                        aria-label={`Amount for ${line.text}`}
                        inputMode="decimal"
                        autoComplete="off"
                        className="tabular-nums"
                        value={row.amount}
                        onChange={(event) => choose(index, { amount: event.target.value })}
                      />
                      <Select value={row.serving.label} onValueChange={(unit) => choose(index, { unit })}>
                        <SelectTrigger aria-label={`Serving for ${line.text}`} className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {row.servings.map(({ label }) => (
                            <SelectItem key={label} value={label}>
                              {label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <Numbers item={row.item} />
                  </>
                ) : (
                  <p className="text-sm text-muted-foreground">No food matches “{line.search}”. Search for it on its own, or add it as your own food.</p>
                )}
              </li>
            ))}
          </ul>
        </Skeleton>
      )}
      {lines.length > 0 && (
        <Button type="button" disabled={items.length === 0 || pending} className="mt-auto" onClick={() => onAdd(items)}>
          {items.length === 1 ? 'Add 1 food' : `Add ${items.length} foods`}
        </Button>
      )}
    </div>
  );
}

function NewFood({ name: startingName, onBack, onCreated }: { name: string; onBack: () => void; onCreated: (food: Food) => void }) {
  const { createFood } = useFitnessMutations();
  const [name, setName] = useState(startingName);
  const [numbers, setNumbers] = useState({ kcal: '', protein: '', carbs: '', fat: '', fibre: '' });
  const [servingLabel, setServingLabel] = useState('');
  const [servingGrams, setServingGrams] = useState('');
  const set = (key: keyof typeof numbers) => (event: { target: { value: string } }) => setNumbers((current) => ({ ...current, [key]: event.target.value }));
  // Zero is a fair answer for a macro, so an empty or zero box reads as 0 here.
  const read = (text: string) => (text.trim() === '' || Number(text.replace(',', '.')) === 0 ? 0 : parseAmount(text));
  const kcal = read(numbers.kcal);
  const macros = [read(numbers.protein), read(numbers.carbs), read(numbers.fat), read(numbers.fibre)];
  const grams = parseAmount(servingGrams);
  const servingOk = servingLabel.trim() === '' || grams !== null;
  const valid = name.trim() !== '' && kcal !== null && kcal <= 900 && macros.every((value) => value !== null && value <= 100) && servingOk;

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!valid) return;
    const [proteinMg, carbsMg, fatMg, fiberMg] = macros.map((value) => Math.round((value as number) * 1000));
    const servings = servingLabel.trim() && grams !== null ? [{ id: crypto.randomUUID(), label: servingLabel.trim(), amountMg: Math.round(grams * 1000) }] : [];
    const food = { id: crypto.randomUUID(), name: name.trim(), kcal: Math.round(kcal as number), proteinMg, carbsMg, fatMg, fiberMg };
    await createFood.mutateAsync({ ...food, servings });
    onCreated({ ...food, category: null, custom: true, servings: servings.map((serving) => ({ ...serving, custom: true })) });
  }

  return (
    <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4">
      <Button type="button" variant="ghost" size="sm" className="self-start text-muted-foreground" onClick={onBack}>
        <ArrowLeft aria-hidden />
        Back to search
      </Button>
      <Field label="Name">
        <Input autoFocus maxLength={120} value={name} onChange={(event) => setName(event.target.value)} />
      </Field>
      <p className="text-xs text-muted-foreground">Numbers per 100 g, as on a food label.</p>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Calories (kcal)">
          <Input inputMode="decimal" value={numbers.kcal} onChange={set('kcal')} />
        </Field>
        <Field label="Protein (g)">
          <Input inputMode="decimal" value={numbers.protein} onChange={set('protein')} />
        </Field>
        <Field label="Carbs (g)">
          <Input inputMode="decimal" value={numbers.carbs} onChange={set('carbs')} />
        </Field>
        <Field label="Fat (g)">
          <Input inputMode="decimal" value={numbers.fat} onChange={set('fat')} />
        </Field>
        <Field label="Fibre (g), optional">
          <Input inputMode="decimal" value={numbers.fibre} onChange={set('fibre')} />
        </Field>
      </div>
      <p className="text-xs text-muted-foreground">Optional: a serving of your own, such as “1 piece” and what it weighs.</p>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Serving name">
          <Input maxLength={40} placeholder="1 piece" value={servingLabel} onChange={(event) => setServingLabel(event.target.value)} />
        </Field>
        <Field label="Weight (g)">
          <Input inputMode="decimal" value={servingGrams} onChange={(event) => setServingGrams(event.target.value)} />
        </Field>
      </div>
      <Button type="submit" disabled={!valid || createFood.isPending} className="mt-auto">
        Save food
      </Button>
    </form>
  );
}

function EditLog({ log, onDone }: { log: FoodLog; onDone: () => void }) {
  const { updateLog, deleteLogWithUndo } = useFitnessMutations();
  const [amount, setAmount] = useState(String(log.quantityMilli / 1000));
  const [meal, setMeal] = useState(log.meal);
  const quantity = parseAmount(amount);
  const scaled = quantity === null ? null : scaleItem(log, quantity);

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!scaled) return;
    const { id: _id, day: _day, ...changes } = { ...scaled, meal };
    updateLog.mutate({ id: log.id, changes });
    onDone();
  }

  return (
    <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4">
      <p className="text-sm font-semibold">{log.name}</p>
      <Field label={`Amount (${/^\d/.test(log.servingLabel) ? `× ${log.servingLabel}` : log.servingLabel})`}>
        <Input autoFocus inputMode="decimal" autoComplete="off" className="tabular-nums" value={amount} onChange={(event) => setAmount(event.target.value)} />
      </Field>
      <Numbers item={scaled} />
      <Field label="Meal">
        <MealSelect value={meal} onChange={setMeal} />
      </Field>
      <div className="mt-auto flex gap-2">
        <Button
          type="button"
          variant="outline"
          className="text-destructive"
          onClick={() => {
            deleteLogWithUndo(log);
            onDone();
          }}
        >
          Remove
        </Button>
        <Button type="submit" disabled={!scaled} className="flex-1">
          Save
        </Button>
      </div>
    </form>
  );
}

function AddFlow({ state, onClose }: { state: Exclude<FoodSheetState, null | { mode: 'edit' }>; onClose: () => void }) {
  const { addLogs } = useFitnessMutations();
  const [step, setStep] = useState<{ at: 'search' } | { at: 'amount'; food: Food } | { at: 'new'; name: string } | { at: 'describe' }>({ at: 'search' });

  function add(item: FoodItem, meal: Meal, eaten: boolean) {
    if (state.mode === 'pick') state.onPick(item, meal);
    else addLogs.mutate([{ ...item, id: crypto.randomUUID(), day: state.day, meal, eaten }]);
    onClose();
  }

  // Adds the same amount as last time and keeps the list open, so several foods can be added in a row.
  function quickAdd(item: FoodItem) {
    if (state.mode === 'pick') state.onPick(item, state.meal);
    else addLogs.mutate([{ ...item, id: crypto.randomUUID(), day: state.day, meal: state.meal, eaten: true }]);
    toast.success(`Added ${formatQuantity(item)} of ${item.name} to ${state.mode === 'pick' ? 'the plan' : MEAL_LABELS[state.meal]}`);
  }

  // Each described food becomes its own row, all in the meal the sheet was opened for.
  function addMany(items: FoodItem[]) {
    if (state.mode === 'pick') for (const item of items) state.onPick(item, state.meal);
    else addLogs.mutate(items.map((item) => ({ ...item, id: crypto.randomUUID(), day: state.day, meal: state.meal, eaten: true })));
    toast.success(`Added ${items.length === 1 ? '1 food' : `${items.length} foods`} to ${state.mode === 'pick' ? 'the plan' : MEAL_LABELS[state.meal]}`);
    onClose();
  }

  if (step.at === 'describe') {
    return <Describe onBack={() => setStep({ at: 'search' })} onAdd={addMany} />;
  }
  if (step.at === 'amount') {
    return <Amount food={step.food} meal={state.meal} canPlan={state.mode === 'add'} onBack={() => setStep({ at: 'search' })} onAdd={add} />;
  }
  if (step.at === 'new') {
    return <NewFood name={step.name} onBack={() => setStep({ at: 'search' })} onCreated={(food) => setStep({ at: 'amount', food })} />;
  }
  return <Search onChoose={(food) => setStep({ at: 'amount', food })} onCreate={(name) => setStep({ at: 'new', name })} onQuickAdd={quickAdd} onDescribe={() => setStep({ at: 'describe' })} />;
}

export function FoodSearchSheetComponent({ state, onClose }: { state: FoodSheetState; onClose: () => void }) {
  return (
    <Drawer direction="right" open={state !== null} onOpenChange={(open) => !open && onClose()}>
      <DrawerContent className="gap-0 data-[vaul-drawer-direction=right]:w-full data-[vaul-drawer-direction=right]:sm:max-w-md">
        <DrawerCloseButtonComponent />
        <DrawerHeader className="border-b pr-12">
          <DrawerTitle>{state?.mode === 'edit' ? 'Edit food' : 'Add food'}</DrawerTitle>
          <DrawerDescription>
            {state?.mode === 'edit' ? `${formatQuantity(state.log)} logged. Change the amount or the meal, or remove it.` : 'Search the food list, then say how much.'}
          </DrawerDescription>
        </DrawerHeader>
        {state?.mode === 'edit' && <EditLog key={state.log.id} log={state.log} onDone={onClose} />}
        {state && state.mode !== 'edit' && <AddFlow state={state} onClose={onClose} />}
      </DrawerContent>
    </Drawer>
  );
}
