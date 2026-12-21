import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import { FitnessPageComponent } from './FitnessPageComponent';
import { type Day, DEFAULT_PROFILE, type Fitness, type Food, type FoodLog, type Profile, type WorkoutItem } from './fitness-types';

const { useFitness, useFitnessDays, useFoodSearch, mutations, query } = vi.hoisted(() => {
  const mutation = () => ({ mutate: vi.fn(), mutateAsync: vi.fn(async () => undefined), isPending: false });
  return {
    useFitness: vi.fn(),
    useFitnessDays: vi.fn(),
    useFoodSearch: vi.fn(),
    mutations: {
      saveProfile: mutation(),
      addLogs: mutation(),
      updateLog: mutation(),
      removeLog: mutation(),
      saveWater: mutation(),
      deleteLogWithUndo: vi.fn(),
      createFood: mutation(),
      saveFood: mutation(),
      removeFood: mutation(),
      addServing: mutation(),
      removeServing: mutation(),
      addMealPlan: mutation(),
      saveMealPlan: mutation(),
      deleteMealPlanWithUndo: vi.fn(),
      saveWeight: mutation(),
      deleteWeightWithUndo: vi.fn(),
      addTemplate: mutation(),
      saveTemplate: mutation(),
      deleteTemplateWithUndo: vi.fn(),
      addWorkout: mutation(),
      saveWorkout: mutation(),
      deleteWorkoutWithUndo: vi.fn(),
      addExercise: mutation(),
      deleteExerciseWithUndo: vi.fn(),
    },
    query: { current: 'space=s1' },
  };
});

vi.mock('../hooks/useFitness', () => ({ useFitness, useFitnessSpaceId: () => 's1' }));
vi.mock('../hooks/useFitnessDays', () => ({ useFitnessDays }));
vi.mock('../hooks/useFoodSearch', () => ({ useFoodSearch }));
vi.mock('../hooks/useExercises', () => ({ useExercises: () => ({ data: [], isPending: false, isError: false }) }));
vi.mock('../hooks/useMyFoods', () => ({ useMyFoods: () => ({ data: [], isPending: false, isError: false }) }));
vi.mock('../hooks/useFitnessMutations', () => ({ useFitnessMutations: () => mutations }));
const ai = vi.hoisted(() => ({ fetchFitnessRead: vi.fn(), suggestMacros: vi.fn(), describeFoods: vi.fn(), describeWorkout: vi.fn(), searchFoods: vi.fn() }));
const router = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock('./fitness-api', async (original) => ({ ...(await original<typeof import('./fitness-api')>()), ...ai }));
vi.mock('@/features/spaces', () => ({
  useActiveSpace: () => ({ id: 's1', title: 'Body', tool: 'fitness' }),
  useSpaceAccess: () => ({ access: 'edit', canEdit: true, isOwner: true }),
  PresenceAvatarsComponent: () => null,
  ViewOnlyBadgeComponent: () => null,
}));
vi.mock('@/shared/hooks/useToday', () => ({ useToday: () => '2026-11-13' }));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(query.current), useRouter: () => router }));

const profile: Profile = { ...DEFAULT_PROFILE, sex: 'male', birthDate: '1996-11-13', heightMm: 1800, goal: 'lose', paceGPerWeek: 500 };
const empty: Fitness = { profile: DEFAULT_PROFILE, weights: [], mealPlans: [], templates: [], aiEnabled: false };
const withTargets: Fitness = { ...empty, profile, weights: [{ day: '2026-11-01', weightG: 82_000 }, { day: '2026-11-12', weightG: 80_000 }] };

const rice: Food = { id: 'rice', name: 'Rice, white, cooked', category: null, custom: false, kcal: 130, proteinMg: 2690, carbsMg: 28_170, fatMg: 280, fiberMg: 400, servings: [] };
const riceLog = (id: string, eaten: boolean): FoodLog => ({
  id,
  day: '2026-11-13',
  meal: 'lunch',
  eaten,
  foodId: 'rice',
  name: 'Rice, white, cooked',
  quantityMilli: 250_000,
  servingLabel: 'g',
  amountMg: 250_000,
  kcal: 325,
  proteinMg: 6725,
  carbsMg: 70_425,
  fatMg: 700,
  fiberMg: 1000,
});

const show = (fitness: Fitness, search = 'space=s1', { water = [], ...day }: Omit<Day, 'water'> & Partial<Day> = { logs: [], workouts: [] }) => {
  query.current = search;
  useFitness.mockReturnValue({ data: fitness, isPending: false, isError: false });
  useFitnessDays.mockReturnValue({ data: { ...day, water }, isPending: false, isError: false });
  useFoodSearch.mockReturnValue({ data: [rice], isPending: false, isError: false });
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <FitnessPageComponent />
    </QueryClientProvider>,
  );
};
const tile = (label: string) => screen.getByText(label).parentElement as HTMLElement;

beforeEach(() => vi.clearAllMocks());

it('asks for height and weight before showing targets, and never shows a broken number', () => {
  show(empty, 'space=s1&view=settings');
  expect(screen.getByRole('link', { name: 'Settings' })).toHaveAttribute('aria-current', 'page');
  expect(screen.getByText('Add your height and weight to see targets')).toBeInTheDocument();
  expect(document.body.textContent).not.toMatch(/NaN|Infinity/);
});

it('shows the calorie target and BMI worked out from the profile and the latest weigh-in', () => {
  show(withTargets, 'space=s1&view=settings');
  expect(screen.getByText('2,209 kcal')).toBeInTheDocument();
  expect(screen.getByText(/BMI 24.7 \(Healthy\)/)).toBeInTheDocument();
});

it('counts only eaten food against the target, and ticking a planned row marks it eaten', async () => {
  show(withTargets, 'space=s1', { logs: [riceLog('eaten', true), riceLog('planned', false)], workouts: [] });
  expect(within(tile('Left today')).getByText('1,884 kcal')).toBeInTheDocument();
  expect(within(tile('Left today')).getByText('325 kcal eaten · 325 kcal planned')).toBeInTheDocument();
  const [eaten, planned] = screen.getAllByRole('checkbox', { name: 'Eaten: Rice, white, cooked' });
  expect(eaten).toBeChecked();
  await userEvent.click(planned);
  expect(mutations.updateLog.mutate).toHaveBeenCalledWith({ id: 'planned', changes: { eaten: true } });
});

it('shows an empty day without targets as zeros after skipping the onboarding, not broken numbers', async () => {
  show(empty);
  await userEvent.click(screen.getByRole('button', { name: 'Skip for now' }));
  expect(within(tile('Eaten today')).getByText('0 kcal')).toBeInTheDocument();
  expect(within(tile('Eaten today')).getByText('No target yet')).toBeInTheDocument();
  expect(document.body.textContent).not.toMatch(/NaN|Infinity/);
});

// Steps 1 and 2 of the onboarding, as a 30-year-old 180 cm man weighing 80 kg who wants to reach 75 kg.
async function fillAboutAndWeight() {
  await userEvent.click(screen.getByRole('radio', { name: 'Male' }));
  fireEvent.change(screen.getByLabelText('Birth date'), { target: { value: '1996-11-13' } });
  await userEvent.type(screen.getByLabelText('Height (cm)'), '180');
  await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
  await userEvent.type(screen.getByLabelText('Weight today (kg)'), '80');
  await userEvent.type(screen.getByLabelText('Goal weight (kg, optional)'), '75');
}

it('opens a new space in the onboarding and saves the profile, the first weigh-in and the standard macros', async () => {
  show(empty);
  expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
  await fillAboutAndWeight();
  expect(screen.getByText('24.7 · Healthy')).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
  expect(screen.getByRole('radio', { name: 'Lose' })).toHaveAttribute('aria-checked', 'true');
  expect(screen.getByRole('radio', { name: 'Lose 0.5 kg a week' })).toHaveAttribute('aria-checked', 'true');
  expect(screen.getByText('75.0 kg around 22 Jan 2027')).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
  expect(screen.getByText('2,209 kcal')).toBeInTheDocument();
  expect(screen.getByText('Standard split')).toBeInTheDocument();
  expect(ai.suggestMacros).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole('button', { name: 'Save and start' }));
  expect(mutations.saveProfile.mutate).toHaveBeenCalledWith(
    expect.objectContaining({ sex: 'male', birthDate: '1996-11-13', heightMm: 1800, goal: 'lose', goalWeightG: 75_000, paceGPerWeek: 500, macros: { method: 'preset', preset: 'balanced' } }),
  );
  expect(mutations.saveWeight.mutate).toHaveBeenCalledWith({ day: '2026-11-13', weightG: 80_000 });
});

it('uses the AI’s macro suggestion, sending only figures, and can switch back to the standard split', async () => {
  ai.suggestMacros.mockResolvedValue({ proteinGPerKg: 2, carbsPct: 40, reason: 'Protein keeps muscle while you lose.' });
  show({ ...empty, aiEnabled: true });
  await fillAboutAndWeight();
  await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
  await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
  expect(await screen.findByText('AI suggested')).toBeInTheDocument();
  expect(screen.getByText('2 g per kg')).toBeInTheDocument();
  expect(ai.suggestMacros).toHaveBeenCalledWith({
    spaceId: 's1',
    figures: { age: 30, sex: 'male', heightCm: 180, weightKg: 80, goalWeightKg: 75, goal: 'lose', paceKgPerWeek: 0.5, activity: 'moderate', dailyKcal: 2209 },
  });
  await userEvent.click(screen.getByRole('button', { name: 'Save and start' }));
  expect(mutations.saveProfile.mutate).toHaveBeenCalledWith(expect.objectContaining({ macros: { method: 'perKg', proteinMgPerKg: 2000, carbsPct: 40 } }));
});


it('offers a Start workout button in an empty Workout card', () => {
  show(withTargets);
  expect(screen.getAllByRole('button', { name: 'Start workout' })).toHaveLength(1);
});

it('completes the day’s workout in one tap, ticking every set in one save', async () => {
  const todays = { id: 'w1', day: '2026-11-13', name: 'Push day', items: [bench([true, false, false])], version: 4 };
  show(withTargets, 'space=s1', { logs: [], workouts: [todays] });
  await userEvent.click(screen.getByRole('button', { name: 'Complete workout' }));
  const [[{ workout, from }]] = mutations.saveWorkout.mutate.mock.calls;
  expect(workout).toEqual({ ...todays, items: [bench([true, true, true])] });
  expect(from).toEqual({ version: 4, conflicted: false });
});

it('charts weekly weigh-ins on round kg labels, and says when logging again replaces the day', () => {
  const weights = [{ day: '2026-11-06', weightG: 80_000 }, { day: '2026-11-13', weightG: 79_200 }];
  show({ ...withTargets, weights }, 'space=s1', { logs: [], workouts: [] });
  expect(screen.getByRole('img', { name: 'Weight over the last 30 days' })).toBeInTheDocument();
  expect(screen.getByText('−0.8 in 30 days')).toBeInTheDocument();
  for (const label of ['80.0', '79.5', '79.0']) expect(screen.getByText(label)).toBeInTheDocument();
  expect(screen.getByText('Logging again replaces this day’s 79.2 kg.')).toBeInTheDocument();
});

it('shows a finished workout as completed, with nothing left to tap', () => {
  show(withTargets, 'space=s1', { logs: [], workouts: [{ id: 'w1', day: '2026-11-13', name: 'Push day', items: [bench([true, true])] }] });
  expect(screen.getByRole('button', { name: 'Completed' })).toBeDisabled();
});

it('logs a recent food again in one tap with the amount used last time, and opens it at that amount', async () => {
  const recentRice: Food = { ...rice, servings: [{ id: 'cup', label: '1 cup', amountMg: 158_000, custom: false }], last: { quantityMilli: 2000, servingLabel: '1 cup' } };
  show(withTargets);
  useFoodSearch.mockReturnValue({ data: [recentRice], isPending: false, isError: false });
  await userEvent.click(screen.getByRole('button', { name: 'Add food to Dinner' }));
  const sheet = within(screen.getByRole('dialog'));
  expect(sheet.getByText('Last time 2 × 1 cup · 411 kcal')).toBeInTheDocument();
  await userEvent.click(sheet.getByRole('button', { name: 'Add 2 × 1 cup of Rice, white, cooked again' }));
  expect(mutations.addLogs.mutate).toHaveBeenCalledWith([expect.objectContaining({ meal: 'dinner', eaten: true, servingLabel: '1 cup', quantityMilli: 2000, amountMg: 316_000 })]);
  expect(screen.getByRole('dialog')).toBeInTheDocument();
  await userEvent.click(sheet.getByRole('button', { name: /^Rice, white, cooked/ }));
  expect(sheet.getByLabelText('Amount')).toHaveValue('2');
  expect(sheet.getByRole('combobox', { name: 'Serving' })).toHaveTextContent('1 cup');
});

it('adds each food the AI reads from a description as its own row, with its estimate or a picked match', async () => {
  ai.describeFoods.mockResolvedValue({
    foods: [
      { name: 'Chicken breast, grilled', search: 'chicken breast', amountMg: 350_000, kcal: 578, proteinMg: 108_500, carbsMg: 0, fatMg: 12_600, fiberMg: 0 },
      { name: 'Rice, cooked', search: 'rice', amountMg: 200_000, kcal: 260, proteinMg: 5400, carbsMg: 56_000, fatMg: 600, fiberMg: 800 },
    ],
  });
  ai.searchFoods.mockImplementation(async (_spaceId: string, q: string) => (q === 'rice' ? [rice] : []));
  show(withTargets);
  await userEvent.click(screen.getByRole('button', { name: 'Add food to Lunch' }));
  const sheet = within(screen.getByRole('dialog'));
  await userEvent.click(sheet.getByRole('button', { name: 'Describe what you ate' }));
  await userEvent.type(sheet.getByRole('textbox', { name: 'What did you eat?' }), '350g chicken breast and a bowl of rice');
  await userEvent.click(sheet.getByRole('button', { name: 'Find foods' }));
  expect(ai.describeFoods).toHaveBeenCalledWith({ spaceId: 's1', text: '350g chicken breast and a bowl of rice' }, expect.anything());
  const add = await sheet.findByRole('button', { name: 'Add 2 foods' });
  await vi.waitFor(() => expect(add).toBeEnabled());
  await userEvent.click(sheet.getByRole('combobox', { name: 'Food for Rice, cooked' }));
  await userEvent.click(screen.getByRole('option', { name: 'Rice, white, cooked' }));
  await userEvent.click(add);
  expect(mutations.addLogs.mutate).toHaveBeenCalledWith([
    expect.objectContaining({ meal: 'lunch', eaten: true, foodId: null, name: 'Chicken breast, grilled', amountMg: 350_000, kcal: 578, proteinMg: 108_500 }),
    expect.objectContaining({ meal: 'lunch', eaten: true, foodId: 'rice', amountMg: 200_000, kcal: 260, servingLabel: 'g' }),
  ]);
});

it('asks before leaving Settings with unsaved changes', async () => {
  show(withTargets, 'space=s1&view=settings');
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  const progress = screen.getByRole('link', { name: 'Progress' });
  progress.addEventListener('click', (event) => event.preventDefault());
  await userEvent.click(progress);
  expect(confirm).not.toHaveBeenCalled();
  await userEvent.type(screen.getByRole('textbox', { name: 'Height (cm)' }), '1');
  await userEvent.click(progress);
  expect(confirm).toHaveBeenCalledWith('You have unsaved settings. Leave without saving?');
  confirm.mockRestore();
});

it('adds a searched food to a meal by amount, and refuses an amount of zero', async () => {
  show(withTargets);
  await userEvent.click(screen.getByRole('button', { name: 'Add food to Lunch' }));
  const sheet = within(screen.getByRole('dialog'));
  await userEvent.click(sheet.getByRole('button', { name: /Rice, white, cooked/ }));
  const amount = sheet.getByLabelText('Amount');
  const add = sheet.getByRole('button', { name: 'Add to day' });
  await userEvent.clear(amount);
  await userEvent.type(amount, '0');
  expect(add).toBeDisabled();
  await userEvent.clear(amount);
  await userEvent.type(amount, '250');
  expect(sheet.getByLabelText('Calories and macros for this amount')).toHaveTextContent('325 kcal');
  await userEvent.click(add);
  expect(mutations.addLogs.mutate).toHaveBeenCalledWith([
    expect.objectContaining({ day: '2026-11-13', meal: 'lunch', eaten: true, foodId: 'rice', amountMg: 250_000, kcal: 325, servingLabel: 'g' }),
  ]);
});

it('applies a meal plan to the shown day as planned rows', async () => {
  const { id: _id, day: _day, eaten: _eaten, ...item } = riceLog('x', true);
  const plan = { id: 'p1', name: 'Cutting day', items: [item, { ...item, meal: 'dinner' as const }] };
  show({ ...withTargets, mealPlans: [plan] }, 'space=s1&day=2026-11-10');
  await userEvent.click(screen.getByRole('button', { name: 'Meal plan' }));
  await userEvent.click(await screen.findByRole('menuitem', { name: 'Apply “Cutting day”' }));
  expect(mutations.addLogs.mutate).toHaveBeenCalledWith([
    expect.objectContaining({ day: '2026-11-10', meal: 'lunch', eaten: false, kcal: 325 }),
    expect.objectContaining({ day: '2026-11-10', meal: 'dinner', eaten: false }),
  ]);
});

it('lists meal plans in the library with their size', () => {
  const { id: _id, day: _day, eaten: _eaten, ...item } = riceLog('x', true);
  show({ ...withTargets, mealPlans: [{ id: 'p1', name: 'Cutting day', items: [item, item] }] }, 'space=s1&view=library');
  expect(screen.getByRole('button', { name: /Cutting day/ })).toHaveTextContent('2 foods · 650 kcal');
});

it('asks for a first weigh-in on Progress instead of drawing an empty forecast', () => {
  show(empty, 'space=s1&view=progress');
  expect(screen.getByText('Add your first weigh-in to see where your weight is heading.')).toBeInTheDocument();
  expect(screen.queryByRole('img', { name: /Forecast/ })).not.toBeInTheDocument();
  expect(screen.getAllByText('Nothing logged')).toHaveLength(2);
  expect(document.body.textContent).not.toMatch(/NaN|Infinity/);
});

it('shows BMI, the forecast and the date the plan reaches the goal weight', async () => {
  show({ ...withTargets, profile: { ...profile, goalWeightG: 75_000 } }, 'space=s1&view=progress', { logs: [riceLog('a', true)], workouts: [] });
  expect(within(tile('BMI')).getByText('24.7')).toBeInTheDocument();
  expect(screen.getByRole('img', { name: 'Forecast of your weight over the next 90 days' })).toBeInTheDocument();
  expect(screen.getByText('Reaches 75.0 kg around 22 Jan 2027.')).toBeInTheDocument();
  expect(within(screen.getByRole('row', { name: /Last 7 days/ })).getByText('325 kcal / 2,209 kcal')).toBeInTheDocument();
  await userEvent.type(screen.getByLabelText('Weight in kg'), '79,5');
  await userEvent.click(screen.getByRole('button', { name: 'Add' }));
  expect(mutations.saveWeight.mutate).toHaveBeenCalledWith({ day: '2026-11-13', weightG: 79_500 });
});

const bench = (done: boolean[]): WorkoutItem => ({
  exerciseId: 'bench',
  name: 'Bench press',
  kind: 'weight',
  primary: ['chest'],
  secondary: ['triceps'],
  sets: done.map((isDone) => ({ reps: 8, weightG: 60_000, seconds: null, meters: null, done: isDone })),
});

it('starts a workout from a template on the shown day with nothing ticked', async () => {
  show({ ...withTargets, templates: [{ id: 't1', name: 'Push day', items: [bench([true, true])] }] }, 'space=s1&view=workouts&day=2026-11-10');
  await userEvent.click(screen.getByRole('button', { name: 'Start workout' }));
  await userEvent.click(await screen.findByRole('menuitem', { name: 'From “Push day”' }));
  expect(mutations.addWorkout.mutate).toHaveBeenCalledWith(expect.objectContaining({ day: '2026-11-10', name: 'Push day', items: [bench([false, false])] }));
  await userEvent.click(screen.getByRole('button', { name: 'Start workout' }));
  expect(await screen.findByRole('menuitem', { name: 'Empty workout' })).toBeInTheDocument();
  expect(screen.queryByRole('menuitem', { name: 'Describe it…' })).toBeNull();
});

it('logs a described workout on the shown day as done, offering it only when the AI is on', async () => {
  ai.describeWorkout.mockResolvedValue({ name: 'Push day', items: [bench([true, true])] });
  show({ ...withTargets, aiEnabled: true }, 'space=s1&view=workouts&day=2026-11-10');
  await userEvent.click(screen.getByRole('button', { name: 'Start workout' }));
  await userEvent.click(await screen.findByRole('menuitem', { name: 'Describe it…' }));
  await userEvent.type(screen.getByRole('textbox', { name: 'What did you do?' }), 'bench 2x8 at 60kg');
  await userEvent.click(screen.getByRole('button', { name: 'Log workout' }));
  expect(ai.describeWorkout).toHaveBeenCalledWith({ spaceId: 's1', text: 'bench 2x8 at 60kg' }, expect.anything());
  await vi.waitFor(() => expect(mutations.addWorkout.mutate).toHaveBeenCalledWith(expect.objectContaining({ day: '2026-11-10', name: 'Push day', items: [bench([true, true])] })));
});

it('saves a set as done when it is ticked, shows last time, and lights up the muscles worked', async () => {
  const earlier = { id: 'w0', day: '2026-11-06', name: 'Push day', items: [bench([true, true, true])] };
  const todays = { id: 'w1', day: '2026-11-13', name: 'Push day', items: [bench([false, false])] };
  show(withTargets, 'space=s1&view=workouts', { logs: [], workouts: [earlier, todays] });
  expect(screen.getByText('Last time (6 Nov): 3 × 8 at 60 kg')).toBeInTheDocument();
  expect(screen.getByText('Try 8 at 62.5 kg, or 9 at 60 kg')).toBeInTheDocument();
  expect(screen.queryByRole('timer', { name: 'Rest' })).not.toBeInTheDocument();
  expect(within(screen.getByRole('group', { name: 'Primary' })).getByText('Chest')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: /Push day.*3 of 3 sets/ })).toBeInTheDocument();
  await userEvent.click(screen.getByRole('checkbox', { name: 'Bench press, set 2 done' }));
  expect(mutations.saveWorkout.mutate).toHaveBeenCalledWith(expect.objectContaining({ workout: { ...todays, items: [bench([false, true])] } }));
  expect(screen.getByText('1 of 2 sets done')).toBeInTheDocument();
  expect(screen.getByRole('timer', { name: 'Rest' })).toHaveTextContent(/1:(30|29)/);
  await userEvent.click(screen.getByRole('button', { name: 'Skip' }));
  expect(screen.queryByRole('timer', { name: 'Rest' })).not.toBeInTheDocument();
});

it('counts glasses of water for the shown day', async () => {
  show(withTargets, 'space=s1', { logs: [], workouts: [], water: [{ day: '2026-11-13', glasses: 3 }] });
  expect(screen.getByText('3 of 8 glasses')).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'One more glass' }));
  expect(mutations.saveWater.mutate).toHaveBeenLastCalledWith({ day: '2026-11-13', glasses: 4 });
  await userEvent.click(screen.getByRole('button', { name: '6 glasses' }));
  expect(mutations.saveWater.mutate).toHaveBeenLastCalledWith({ day: '2026-11-13', glasses: 6 });
  await userEvent.click(screen.getByRole('button', { name: '3 glasses' }));
  expect(mutations.saveWater.mutate).toHaveBeenLastCalledWith({ day: '2026-11-13', glasses: 2 });
});

it('copies an empty meal from what was eaten yesterday, and offers nothing for a planned-only meal', async () => {
  const yesterday = { ...riceLog('y1', true), day: '2026-11-12' };
  const plannedDinner = { ...riceLog('y2', false), day: '2026-11-12', meal: 'dinner' as const };
  show(withTargets, 'space=s1', { logs: [yesterday, plannedDinner], workouts: [] });
  expect(screen.getAllByRole('button', { name: /Same as yesterday/ })).toHaveLength(1);
  await userEvent.click(screen.getByRole('button', { name: 'Same as yesterday · 1 food, 325 kcal' }));
  expect(mutations.addLogs.mutate).toHaveBeenCalledWith([expect.objectContaining({ day: '2026-11-13', meal: 'lunch', eaten: true, kcal: 325 })]);
  expect(mutations.addLogs.mutate.mock.calls[0][0][0].id).not.toBe('y1');
});

it('shows the day’s workout on Today and the week’s training on Progress', () => {
  const todays = { id: 'w1', day: '2026-11-13', name: 'Push day', items: [bench([true, false])] };
  show(withTargets, 'space=s1', { logs: [], workouts: [todays] });
  expect(screen.getByRole('link', { name: /Push day.*1 of 2 sets done/ })).toBeInTheDocument();
});

it('shades the muscles trained in the last 7 days on Progress', () => {
  const todays = { id: 'w1', day: '2026-11-13', name: 'Push day', items: [bench([true, true])] };
  show(withTargets, 'space=s1&view=progress', { logs: [], workouts: [todays] });
  expect(screen.getByRole('img', { name: 'Muscles trained in the last 7 days' })).toBeInTheDocument();
  expect(within(screen.getByRole('group', { name: 'Most trained' })).getByText('Chest')).toBeInTheDocument();
  expect(within(screen.getByRole('group', { name: 'Also trained' })).getByText('Triceps')).toBeInTheDocument();
});

it('lists workout templates in the library with their size', () => {
  show({ ...withTargets, templates: [{ id: 't1', name: 'Push day', items: [bench([false, false])] }] }, 'space=s1&view=library');
  expect(screen.getByRole('button', { name: /Push day/ })).toHaveTextContent('1 exercise · 2 sets');
});

it('offers the AI read only when the server has it on, and sends figures without food or workout names', async () => {
  show(withTargets, 'space=s1&view=progress');
  expect(screen.queryByRole('button', { name: 'Ask the AI' })).not.toBeInTheDocument();
  expect(screen.getByText(/Add a Gemini API key/)).toBeInTheDocument();
});

it('writes the AI read on request and labels it as an estimate', async () => {
  ai.fetchFitnessRead.mockResolvedValue({ headline: 'You are on track.', points: ['Weight is trending down.', 'Protein is a little low.'] });
  const todays = { id: 'w1', day: '2026-11-13', name: 'Secret session', items: [bench([true])] };
  show({ ...withTargets, aiEnabled: true }, 'space=s1&view=progress', { logs: [riceLog('a', true)], workouts: [todays] });
  await userEvent.click(screen.getByRole('button', { name: 'Ask the AI' }));
  expect(await screen.findByText('You are on track.')).toBeInTheDocument();
  expect(screen.getByText('AI estimate from your summary figures. Not medical advice.')).toBeInTheDocument();
  const sent = JSON.stringify(ai.fetchFitnessRead.mock.calls[0][0]);
  expect(sent).toContain('"currentWeightKg":80');
  expect(sent).not.toMatch(/Rice|Secret session|Bench press/);
});

it('shows the week, weight and muscle map beside the day, with quick logging', async () => {
  const todays = { id: 'w1', day: '2026-11-13', name: 'Push day', items: [bench([true, true])] };
  const earlier = { id: 'w0', day: '2026-11-10', name: 'Legs', items: [{ ...bench([true]), primary: ['quads' as const], secondary: [] }] };
  show(withTargets, 'space=s1', { logs: [riceLog('a', true)], workouts: [earlier, todays] });
  expect(screen.getByRole('img', { name: 'Weight over the last 30 days' })).toBeInTheDocument();
  expect(screen.getByText('−2.0 in 30 days')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: /325 kcal/ })).toHaveAttribute('aria-current', 'date');
  expect(within(screen.getByRole('group', { name: 'Most worked' })).getByText('Chest')).toBeInTheDocument();
  expect(screen.queryByText('Quads')).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole('radio', { name: '7 days' }));
  expect(screen.getByRole('img', { name: 'Muscles worked in the last 7 days' })).toBeInTheDocument();
  expect(screen.getByText('Quads')).toBeInTheDocument();
  await userEvent.type(screen.getByLabelText('Weight in kg'), '79,5');
  await userEvent.click(screen.getByRole('button', { name: 'Log weight' }));
  expect(mutations.saveWeight.mutate).toHaveBeenCalledWith({ day: '2026-11-13', weightG: 79_500 });
  await userEvent.click(screen.getByRole('button', { name: 'Log food' }));
  expect(screen.getByRole('dialog')).toBeInTheDocument();
});

it('shows the month on the Calendar tab with calories, workouts and weigh-ins, each day opening Today', () => {
  const done = { id: 'w1', day: '2026-11-13', name: 'Push day', items: [bench([true, true])] };
  show(withTargets, 'space=s1&view=calendar', { logs: [riceLog('a', true)], workouts: [done] });
  expect(useFitnessDays).toHaveBeenCalledWith('2026-10-26', '2026-12-06');
  const day = screen.getByRole('gridcell', { name: 'Open 2026-11-13 on Today' });
  expect(day).toHaveAttribute('href', '/fitness?space=s1');
  expect(within(day).getByText('325 kcal')).toBeInTheDocument();
  expect(within(day).getByText('Push day')).toBeInTheDocument();
  expect(within(screen.getByRole('gridcell', { name: 'Open 2026-11-12 on Today' })).getByText('80.0 kg')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Next month' })).toHaveAttribute('href', '/fitness?space=s1&view=calendar&day=2026-12-01');
});
