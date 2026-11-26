import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { MEAL_SLOTS, MEALS_FULL_WEEK } from '@weok/shared';
import type { Food, MealPlan, PlannedMeal } from '@weok/shared';
import { api } from './api.ts';
import { Icon } from './icons.tsx';
import { useForeground, useLive } from './live.ts';
import { navigate } from './nav.ts';
import { Sheet } from './Sheet.tsx';
import { parseWeeklyTime, WEEKDAYS } from './time.ts';
import { useLongPress } from './useLongPress.ts';

/** "Sun 15:00", or "Today" / "Tomorrow" (emphasised) when cooking is that close. */
function cookingLabel(value: string): { text: string; soon: boolean } {
  const { weekday, time } = parseWeeklyTime(value);
  const today = ((new Date().getDay() + 6) % 7) + 1;
  const days = (weekday - today + 7) % 7;
  if (days === 0) return { text: `Today ${time}`, soon: true };
  if (days === 1) return { text: `Tomorrow ${time}`, soon: true };
  return { text: `${WEEKDAYS[weekday - 1]} ${time}`, soon: false };
}

/**
 * A planned meal: the circle opens its recipe card; each dot underneath is a portion.
 * Tapping a dot eats one portion, tapping an eaten (faded) dot puts one back.
 */
function Slot(props: { meal: PlannedMeal; showPortions: boolean; onPortions: (left: number) => void; onOpen: () => void }) {
  const { meal } = props;
  return (
    <div className="meal-slot">
      <button className="meal-open" aria-label={`${meal.name} – open the recipe`} onClick={props.onOpen}>
        <span className="meal-circle filled" />
        <span className="meal-name">{meal.name}</span>
      </button>
      {props.showPortions && (
        <span className="portions" role="group" aria-label={`${meal.portionsLeft} of ${meal.portionsTotal} portions left`}>
          {Array.from({ length: meal.portionsTotal }, (_, index) => {
            const eaten = index >= meal.portionsLeft;
            return (
              <button
                key={index}
                className={eaten ? 'portion eaten' : 'portion'}
                aria-label={eaten ? 'Eaten – tap to put it back' : 'Portion – tap when eaten'}
                onClick={() => props.onPortions(meal.portionsLeft + (eaten ? 1 : -1))}
              />
            );
          })}
        </span>
      )}
    </div>
  );
}

function FoodRow(props: { food: Food; planned: boolean; onPlan: () => void; onOpen: () => void }) {
  const { food } = props;
  const press = useLongPress(props.onOpen, props.onPlan);
  return (
    <button
      className={props.planned ? 'food planned' : 'food'}
      aria-label={`${food.name}${food.favorite ? ', favourite' : ''}${props.planned ? ', planned this week' : ''}. Tap to plan, hold for the recipe`}
      {...press}
    >
      <span className={food.favorite ? 'favorite-dot on' : 'favorite-dot'} />
      {food.name}
    </button>
  );
}

function Stepper(props: { label: string; value: number; min: number; max: number; onChange: (value: number) => void }) {
  return (
    <div className="stepper-row compact">
      <span className="grow">{props.label}</span>
      <button className="ring small" aria-label="Fewer" disabled={props.value <= props.min} onClick={() => props.onChange(props.value - 1)}>
        −
      </button>
      <span className="number">{props.value}</span>
      <button className="ring small" aria-label="More" disabled={props.value >= props.max} onClick={() => props.onChange(props.value + 1)}>
        +
      </button>
    </div>
  );
}

/** The recipe card (design 13). Opened by holding a meal or a food. */
function FoodCard(props: { food: Food; meal?: PlannedMeal; act: (request: Promise<unknown>) => Promise<void>; onClose: () => void }) {
  const { food, meal, act } = props;
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(food.name);
  const [ingredients, setIngredients] = useState(food.ingredients.join('\n'));
  const [note, setNote] = useState(food.recipeNote);
  const [sent, setSent] = useState(false);

  async function save(event: FormEvent) {
    event.preventDefault();
    await act(
      api.updateFood(food.id, {
        name: name.trim() || food.name,
        ingredients: ingredients.split('\n').map((line) => line.trim()).filter(Boolean),
        recipeNote: note.trim(),
      }),
    );
    setEditing(false);
  }

  if (editing) {
    return (
      <Sheet label={`Edit ${food.name}`} onClose={props.onClose}>
        <form className="card-form" onSubmit={save}>
          <label>
            <span className="label">Name</span>
            <input value={name} onChange={(event) => setName(event.target.value)} maxLength={40} />
          </label>
          <label>
            <span className="label">Ingredients, one per line</span>
            <textarea rows={6} value={ingredients} onChange={(event) => setIngredients(event.target.value)} />
          </label>
          <label>
            <span className="label">Recipe</span>
            <textarea rows={4} value={note} onChange={(event) => setNote(event.target.value)} maxLength={2000} />
          </label>
          <div className="card-actions">
            <button
              type="button"
              className="quiet"
              onClick={() => {
                void act(api.deleteFood(food.id));
                props.onClose();
              }}
            >
              Delete this food
            </button>
            <button className="next inline" aria-label="Save">
              <Icon name="check" size={22} />
            </button>
          </div>
        </form>
      </Sheet>
    );
  }

  return (
    <Sheet label={food.name} onClose={props.onClose}>
      <div className="card-head">
        <h2>{food.name}</h2>
        <button
          className="favorite"
          aria-label="Favourite"
          aria-pressed={food.favorite}
          onClick={() => void act(api.updateFood(food.id, { favorite: !food.favorite }))}
        >
          <span className={food.favorite ? 'favorite-dot big on' : 'favorite-dot big'} />
        </button>
      </div>

      {meal && (
        <>
          <Stepper label="Portions" value={meal.portionsTotal} min={1} max={12} onChange={(value) => void act(api.updateMeal(meal.id, { portionsTotal: value }))} />
          <Stepper label="Left" value={meal.portionsLeft} min={0} max={meal.portionsTotal} onChange={(value) => void act(api.updateMeal(meal.id, { portionsLeft: value }))} />
        </>
      )}

      {food.ingredients.length > 0 && (
        <ul className="ingredients">
          {food.ingredients.map((ingredient) => (
            <li key={ingredient}>{ingredient}</li>
          ))}
        </ul>
      )}
      {food.recipeNote && <p className="recipe">{food.recipeNote}</p>}

      <div className="card-actions">
        <div className="card-links">
          <button className="quiet" onClick={() => setEditing(true)}>
            {food.ingredients.length || food.recipeNote ? 'Edit' : 'Add a recipe'}
          </button>
          {meal && (
            <button
              className="quiet"
              onClick={() => {
                void act(api.removeMeal(meal.id));
                props.onClose();
              }}
            >
              Take out of this week
            </button>
          )}
        </div>
        {food.ingredients.length > 0 &&
          (sent ? (
            <span className="hint">On the shopping list</span>
          ) : (
            <button
              className="next inline"
              aria-label="Add ingredients to shopping list"
              onClick={() => {
                setSent(true);
                void act(api.foodToShopping(food.id));
              }}
            >
              <Icon name="toShopping" size={24} />
            </button>
          ))}
      </div>
    </Sheet>
  );
}

function AddFoodSheet({ onAdd, onClose }: { onAdd: (name: string) => Promise<void>; onClose: () => void }) {
  const [name, setName] = useState('');
  async function submit(event: FormEvent) {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    setName('');
    await onAdd(trimmed);
  }
  return (
    <Sheet label="Add a new food" onClose={onClose}>
      <form className="sheet-row" onSubmit={submit}>
        <Icon name="meals" size={20} />
        <input aria-label="Food" placeholder="Food" value={name} onChange={(event) => setName(event.target.value)} maxLength={40} autoFocus enterKeyHint="done" />
        <button className="round" aria-label="Add">
          <Icon name="plus" size={18} />
        </button>
      </form>
    </Sheet>
  );
}

export function Meals() {
  const [plan, setPlan] = useState<MealPlan | undefined>(undefined);
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState<{ foodId: string; mealId?: string } | null>(null);

  const load = useCallback(() => api.meals().then(setPlan, () => {}), []);
  useEffect(() => void load(), [load]);
  useForeground(() => void load());
  useLive((event) => {
    if (event.type.startsWith('food.') || event.type.startsWith('meal.') || event.type === 'home.updated') void load();
  });

  /** Send a change, then take the server's word for the result. */
  const act = async (request: Promise<unknown>) => {
    await request.catch(() => {});
    await load();
  };

  if (!plan) return <main className="screen page" />;

  /** Portions are eaten (or put back) during the week; the dots are hidden while the coming week is chosen. */
  function setPortions(meal: PlannedMeal, left: number) {
    setPlan({ ...plan!, meals: plan!.meals.map((m) => (m.id === meal.id ? { ...m, portionsLeft: left } : m)) });
    void act(api.updateMeal(meal.id, { portionsLeft: left }));
  }

  const planned = new Set(plan.meals.map((meal) => meal.foodId));
  const full = plan.meals.length >= MEAL_SLOTS;
  // On the weekend every open slot is red until the week is full.
  const urgent = plan.planning && plan.meals.length < MEALS_FULL_WEEK;
  const cooking = plan.cookingTime ? cookingLabel(plan.cookingTime) : null;
  const openFood = open && plan.foods.find((food) => food.id === open.foodId);
  const openMeal = open?.mealId ? plan.meals.find((meal) => meal.id === open.mealId) : undefined;

  return (
    <main className="screen page">
      <button className="back" aria-label="Back" onClick={() => navigate('/')}>
        <Icon name="back" size={22} />
      </button>
      <span className="page-icon" aria-hidden="true">
        <Icon name="meals" size={22} />
      </span>

      <div className="meal-slots">
        {Array.from({ length: MEAL_SLOTS }, (_, index) => {
          const meal = plan.meals[index];
          return meal ? (
            <Slot
              key={meal.id}
              meal={meal}
              showPortions={!plan.planning}
              onPortions={(left) => setPortions(meal, left)}
              onOpen={() => setOpen({ foodId: meal.foodId, mealId: meal.id })}
            />
          ) : (
            <span key={index} className="meal-slot" role="img" aria-label="Empty meal slot – choose a meal below">
              <span className={urgent ? 'meal-circle urgent' : 'meal-circle'} />
            </span>
          );
        })}
      </div>

      <div className="weekly-time">
        <span className="rule" />
        {cooking && <span className={cooking.soon ? 'soon' : ''}>{cooking.text}</span>}
        <span className="rule short" />
      </div>

      <div className="foods">
        {plan.foods.map((food) => (
          <FoodRow
            key={food.id}
            food={food}
            planned={planned.has(food.id)}
            onPlan={() => !planned.has(food.id) && !full && void act(api.planMeal(food.id))}
            onOpen={() => setOpen({ foodId: food.id })}
          />
        ))}
      </div>

      <button className="add" aria-label="Add a new food" onClick={() => setAdding(true)}>
        <Icon name="plus" size={18} />
      </button>

      {adding && <AddFoodSheet onAdd={(name) => act(api.addFood(name))} onClose={() => setAdding(false)} />}
      {openFood && <FoodCard key={openFood.id} food={openFood} meal={openMeal} act={act} onClose={() => setOpen(null)} />}
    </main>
  );
}
