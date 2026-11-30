import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent, PointerEvent } from 'react';
import { MEAL_SLOTS } from '@weok/shared';
import type { Food, Me, MealPlan, PlannedMeal } from '@weok/shared';
import { api } from './api.ts';
import { DemoNote } from './demo.tsx';
import { Icon } from './icons.tsx';
import { useForeground, useLive } from './live.ts';
import { goBack, navigate } from './nav.ts';
import { WeeklyTimeDivider } from './SettingsRows.tsx';
import { Sheet } from './Sheet.tsx';
import { parseWeeklyTime, WEEKDAYS } from './time.ts';
import { InfoButton, useTip } from './Tips.tsx';

/** A food is picked up for dragging after it has been held this long without moving… */
const HOLD_MS = 180;
/** …a finger that moves further than this before then is scrolling the list. */
const SCROLL_PX = 8;
/** Once picked up, the drag begins with the first real movement. */
const DRAG_PX = 4;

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
function Slot(props: {
  meal: PlannedMeal;
  showPortions: boolean;
  /** A food is being dragged over this slot: dropping it here replaces this meal. */
  target: boolean;
  slotRef: (element: HTMLElement | null) => void;
  onPortions: (left: number) => void;
  onOpen: () => void;
}) {
  const { meal } = props;
  return (
    <div className={props.target ? 'meal-slot target' : 'meal-slot'} ref={props.slotRef}>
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

/**
 * A food in the collection. A tap opens its card. Held for a moment and then moved, it is
 * dragged (up, onto one of the week's circles); a finger that moves straight away is
 * scrolling the list, which keeps working as usual.
 */
function FoodRow(props: {
  food: Food;
  planned: boolean;
  onOpen: () => void;
  onDrag: (x: number, y: number) => void;
  onDrop: (x: number, y: number) => void;
  onCancel: () => void;
}) {
  const { food } = props;
  const row = useRef<HTMLButtonElement>(null);
  const press = useRef<{ x: number; y: number; timer: number; armed: boolean; dragging: boolean } | null>(null);
  const dragged = useRef(false);

  // Once a food is picked up, the page must not scroll under the finger. Touch scrolling
  // can only be refused from a listener that is not passive, which React's are.
  useEffect(() => {
    const element = row.current;
    if (!element) return;
    const hold = (event: TouchEvent) => {
      if (press.current?.armed) event.preventDefault();
    };
    element.addEventListener('touchmove', hold, { passive: false });
    return () => element.removeEventListener('touchmove', hold);
  }, []);
  useEffect(() => () => clearTimeout(press.current?.timer), []);

  const end = () => {
    const current = press.current;
    clearTimeout(current?.timer);
    press.current = null;
    return current;
  };
  const handlers = {
    onPointerDown: (event: PointerEvent) => {
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      dragged.current = false;
      const current = { x: event.clientX, y: event.clientY, armed: false, dragging: false, timer: 0 };
      current.timer = window.setTimeout(() => (current.armed = true), HOLD_MS);
      press.current = current;
    },
    onPointerMove: (event: PointerEvent<HTMLButtonElement>) => {
      const current = press.current;
      if (!current) return;
      const distance = Math.hypot(event.clientX - current.x, event.clientY - current.y);
      if (!current.armed) {
        if (distance > SCROLL_PX) end(); // moved at once: a scroll, not a pick-up
        return;
      }
      if (!current.dragging) {
        if (distance < DRAG_PX) return;
        current.dragging = true;
        dragged.current = true;
        event.currentTarget.setPointerCapture(event.pointerId);
      }
      props.onDrag(event.clientX, event.clientY);
    },
    onPointerUp: (event: PointerEvent) => {
      if (end()?.dragging) props.onDrop(event.clientX, event.clientY);
    },
    onPointerCancel: () => {
      if (end()?.dragging) props.onCancel();
    },
    onContextMenu: (event: { preventDefault: () => void }) => event.preventDefault(),
    // The click that ends a drag is not a tap.
    onClick: () => {
      if (!dragged.current) props.onOpen();
      dragged.current = false;
    },
  };

  return (
    <button
      ref={row}
      className={props.planned ? 'food planned' : 'food'}
      aria-label={`${food.name}${food.favorite ? ', favourite' : ''}${props.planned ? ', planned this week' : ''}. Tap for its card; hold and drag it up to plan it`}
      {...handlers}
    >
      <span className={food.favorite ? 'favorite-dot on' : 'favorite-dot'} />
      <span className="grow">{food.name}</span>
      {props.planned && <span className="planned-mark" aria-hidden="true" />}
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

/**
 * The food card (design 13): recipe, ingredients, notes. Opened by tapping a food in the
 * collection or a planned meal's circle. A food that is not in the week has "Add to this
 * week" (the same as dragging it into the first empty slot); a planned one has "Take out
 * of this week". Deleting the food for good is in the card's edit view.
 */
function FoodCard(props: {
  food: Food;
  meal?: PlannedMeal;
  /** Plans the food into the first empty slot; absent when it is planned or the week is full. */
  onPlan?: () => void;
  weekFull: boolean;
  act: (request: Promise<unknown>) => Promise<void>;
  onClose: () => void;
}) {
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

      {/* Without dragging: the same as dropping the food into the first empty slot. */}
      {props.onPlan && (
        <button
          className="pill card-plan"
          onClick={() => {
            props.onPlan!();
            props.onClose();
          }}
        >
          Add to this week
        </button>
      )}
      {!meal && !props.onPlan && props.weekFull && <p className="hint">This week is full. Drag it onto a meal to replace that one.</p>}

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

/** Where a dragged food is: over slot n, elsewhere in the top area, or nowhere that counts. */
type Over = number | 'top' | null;

export function Meals({ me, onChanged }: { me: Me; onChanged: () => void }) {
  const [plan, setPlan] = useState<MealPlan | undefined>(undefined);
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState<{ foodId: string; mealId?: string } | null>(null);
  /** The food being dragged, with where the finger is. */
  const [drag, setDrag] = useState<{ food: Food; x: number; y: number; over: Over } | null>(null);
  const slots = useRef<(HTMLElement | null)[]>([]);
  const divider = useRef<HTMLDivElement>(null);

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

  const tip = useTip('meals', { me, onChanged, ready: plan !== undefined });
  if (!plan) return <main className="screen page" />;

  /** Portions are eaten (or put back) during the week; the dots are hidden while the coming week is chosen. */
  function setPortions(meal: PlannedMeal, left: number) {
    setPlan({ ...plan!, meals: plan!.meals.map((m) => (m.id === meal.id ? { ...m, portionsLeft: left } : m)) });
    void act(api.updateMeal(meal.id, { portionsLeft: left }));
  }

  const planned = new Set(plan.meals.map((meal) => meal.foodId));
  const full = plan.meals.length >= MEAL_SLOTS;
  // On the weekend every open slot is red until the week is full.
  const urgent = plan.planning && plan.meals.length < plan.target;
  const cooking = plan.cookingTime ? cookingLabel(plan.cookingTime) : null;
  const openFood = open && plan.foods.find((food) => food.id === open.foodId);
  // A planned food's card is the same card wherever it was opened from: with its portions
  // and "Take out of this week".
  const openMeal = open ? plan.meals.find((meal) => (open.mealId ? meal.id === open.mealId : meal.foodId === open.foodId)) : undefined;

  /** What is under the finger: one of the week's circles, the rest of the top area, or nothing. */
  function over(x: number, y: number): Over {
    for (const [index, element] of slots.current.entries()) {
      const box = element?.getBoundingClientRect();
      if (box && x >= box.left && x <= box.right && y >= box.top && y <= box.bottom) return index;
    }
    const line = divider.current?.getBoundingClientRect();
    return line && y < line.top ? 'top' : null;
  }
  /** The slot a drop would fill: the occupied one under the finger, otherwise the first empty one. */
  const landing = (where: Over): number | null => {
    if (where === null) return null;
    if (typeof where === 'number' && plan.meals[where]) return where;
    return full ? null : plan.meals.length;
  };
  function drop(food: Food, x: number, y: number) {
    const slot = landing(over(x, y));
    setDrag(null);
    if (slot === null) return; // dropped elsewhere: nothing happens
    const occupied = plan!.meals[slot];
    // On an occupied circle the food replaces that meal; anywhere else up there it takes the first empty slot.
    void act(api.planMeal(food.id, occupied?.id));
  }
  const target = drag ? landing(drag.over) : null;

  return (
    <main className={drag ? 'screen page dragging' : 'screen page'}>
      <button className="back" aria-label="Back" onClick={() => goBack('/')}>
        <Icon name="back" size={22} />
      </button>
      <InfoButton onClick={tip.show} />
      <button className="basket" aria-label="Meals settings" onClick={() => navigate('/meals/settings')}>
        <Icon name="meals" size={22} />
      </button>

      <div className="meal-slots">
        {Array.from({ length: MEAL_SLOTS }, (_, index) => {
          const meal = plan.meals[index];
          const ref = (element: HTMLElement | null) => void (slots.current[index] = element);
          return meal ? (
            <Slot
              key={meal.id}
              meal={meal}
              showPortions={!plan.planning}
              target={target === index}
              slotRef={ref}
              onPortions={(left) => setPortions(meal, left)}
              onOpen={() => setOpen({ foodId: meal.foodId, mealId: meal.id })}
            />
          ) : (
            <span key={index} ref={ref} className={target === index ? 'meal-slot target' : 'meal-slot'} role="img" aria-label="Empty meal slot – drag a food here, or use “Add to this week” on its card">
              <span className={urgent ? 'meal-circle urgent' : 'meal-circle'} />
            </span>
          );
        })}
      </div>

      {/* The cooking time divides the page; a tap changes it right here, as on the shopping page. */}
      <WeeklyTimeDivider
        ref={divider}
        label="Cooking time"
        value={plan.cookingTime}
        text={cooking?.text ?? null}
        soon={cooking?.soon}
        onChange={(cookingTime) => void act(api.updateHome({ cookingTime }))}
      />

      <div className="foods">
        {plan.foods.map((food) => (
          <FoodRow
            key={food.id}
            food={food}
            planned={planned.has(food.id)}
            onOpen={() => setOpen({ foodId: food.id })}
            onDrag={(x, y) => setDrag({ food, x, y, over: over(x, y) })}
            onDrop={(x, y) => drop(food, x, y)}
            onCancel={() => setDrag(null)}
          />
        ))}
      </div>

      {/* The food under the finger: a small black circle with its name. */}
      {drag && (
        <div className="food-ghost" style={{ left: drag.x, top: drag.y }} aria-hidden="true">
          <span className="ghost-circle" />
          <span className="ghost-name">{drag.food.name}</span>
        </div>
      )}

      {me.home.demo && <DemoNote>Hold a food and drag it up into the week to plan it. Tap it to see its recipe. Everything you change stays in your demo home.</DemoNote>}

      <button className="add" aria-label="Add a new food" onClick={() => setAdding(true)}>
        <Icon name="plus" size={18} />
      </button>

      {adding && <AddFoodSheet onAdd={(name) => act(api.addFood(name))} onClose={() => setAdding(false)} />}
      {openFood && (
        <FoodCard
          key={openFood.id}
          food={openFood}
          meal={openMeal}
          weekFull={full}
          onPlan={!planned.has(openFood.id) && !full ? () => void act(api.planMeal(openFood.id)) : undefined}
          act={act}
          onClose={() => setOpen(null)}
        />
      )}
      {tip.card}
    </main>
  );
}
