// The first-open info cards: the home screen's three-step tour and one card per section.
// The wording lives here, in one place, because it differs between a real home and a demo
// home and between a home of two and a home of one. Pure: the web app only draws it.
import type { SectionId } from './homeState.ts';

/** 'home' is the tour; the others are the sections' cards. */
export const TIP_IDS = ['home', 'meals', 'shopping', 'exercise', 'events'] as const;
export type TipId = (typeof TIP_IDS)[number];

/** One card: a title and up to three short lines. A tour is several cards. */
export interface TipCard {
  title: string;
  lines: string[];
  /** What the spotlight is on while this card shows. */
  spot: 'circles' | 'red' | 'edge' | 'meals' | 'shopping' | 'exercise' | 'events';
}

export interface TipContext {
  /** A demo home: bookings and date nights are added by hand there. */
  demo: boolean;
  /** The partner's initial, or null in a home of one. */
  partner: string | null;
  /** Meals that make a full week in this home. */
  mealsTarget?: number;
  /** The circle that is red on the home screen right now, if one is. Only the tour uses it. */
  sinking?: SectionId | null;
}

/** What the tour's second card says about the circle that is red right now. */
function redLine(context: TipContext): string {
  switch (context.sinking) {
    case 'exercise':
      return context.demo
        ? 'Here: sport. Book enough workouts for the week and it comes back up.'
        : 'Here: sport. Once enough workouts are booked, it comes back up.';
    case 'meals':
      return 'Here: meals. Choose the week’s meals and it comes back up.';
    case 'shopping':
      return 'Here: shopping. Once the list is bought, it comes back up.';
    case 'events':
      return 'Here: date night. Plan one for this month and it comes back up.';
    default:
      return 'Plan what is missing and it comes back up.';
  }
}

/** The cards of one tip, in order, for this home. */
export function tipCards(tip: TipId, context: TipContext): TipCard[] {
  const { demo, partner } = context;
  switch (tip) {
    case 'home':
      return [
        {
          title: 'Your week, on one line',
          spot: 'circles',
          lines: [
            'Four circles: meals, shopping, sport and date night.',
            'A circle grows as that part of the week fills up and presses the line.',
            'Tap a circle to open it.',
          ],
        },
        {
          title: 'Red means it needs you',
          spot: 'red',
          lines: [
            'When something isn’t planned, its circle turns red and sinks below the line.',
            redLine(context),
            'Reach your sport goal and the ball jumps.',
          ],
        },
        {
          title: 'Around the edges',
          spot: 'edge',
          lines: [
            'Swipe in from the left edge for your calendar.',
            'The gear top left opens settings.',
            // A home of one has no partner badge, so nothing is said about it.
            ...(partner ? [`${partner}, top right: your partner’s updates. Tap it to nudge them.`] : []),
          ],
        },
      ];
    case 'meals':
      return [
        {
          title: 'Plan a few meals for the week',
          spot: 'meals',
          lines: [
            `Cook ${context.mealsTarget ?? 3} meals on the weekend, eat them on weekdays.`,
            'Hold a food in your list and drag it up into an empty circle.',
            'Tap a dot under a meal when you eat a portion. Tap the time to change cooking day.',
          ],
        },
      ];
    case 'shopping':
      return [
        {
          title: 'One shared list',
          spot: 'shopping',
          lines: [
            'Top row: things you buy every week. Tap to say: grey dot = out, black = at home.',
            'Below: everything else. Tap an item when it’s in the basket.',
            'The basket top right shows this week’s buys and the shopping time.',
          ],
        },
      ];
    case 'exercise': {
      const swipe = partner ? `Swipe left: yours. Right: ${partner}’s. Up: not a workout.` : 'Sideways: yours. Up: not a workout.';
      return [
        {
          title: demo ? 'Your workouts land here' : 'Your bookings land here',
          spot: 'exercise',
          lines: demo
            ? [
                'In weokk, bookings come straight from your calendar. Here, add them with +.',
                `New ones wait in this pool. ${swipe}`,
                'Tap a big ball to see its workouts. Below: compare by week, month or year.',
              ]
            : [
                'Sport bookings from your shared calendar fall into this pool.',
                `${swipe} Same titles go to the same person next time.`,
                'Tap a big ball to see its workouts. Below: compare by week, month or year.',
              ],
        },
      ];
    }
    case 'events':
      return [
        {
          title: 'One date night a month',
          spot: 'events',
          lines: demo
            ? [
                'In weokk, any calendar event called “Date night” shows up here.',
                'No date night planned this month? The circle on home turns red.',
                'Below: your year at a glance. Add one with +.',
              ]
            : [
                'Any event called “Date night” in your shared calendar shows up here.',
                'No date night planned this month? The circle on home turns red.',
                'Below: your year at a glance.',
              ],
        },
      ];
  }
}

/** A card opens by itself only while the member has not seen it; the info button always opens it. */
export function tipOpensByItself(tip: TipId, seen: readonly TipId[]): boolean {
  return !seen.includes(tip);
}
