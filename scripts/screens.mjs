// Development only: screenshots of our screens next to the designs, for visual review.
//
//   npm run screens            all screens
//   npm run screens -- 14 22   only these
//
// No dependency: it drives the Chrome (or Edge) already installed on this computer through
// the DevTools protocol, using Node's built-in WebSocket. The app is the production build
// in web/dist, served by a tiny server in this script that answers every API call from the
// fixtures below, so each screen shows the same content as its design and no database or
// sign-in is involved. Each design (docs/design/weok-design/screens/NN-*.html) is rendered
// in the same browser at 390 × 844.
//
// Output, in .screens/ (git-ignored):  NN-ours.png, NN-design.png, NN-pair.png (side by side)
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { homeState } from '../shared/src/index.ts';
import { SCENARIOS } from '../shared/src/scenarios.ts';

const root = path.resolve(import.meta.dirname, '..');
const dist = path.join(root, 'web', 'dist');
const designs = path.join(root, 'docs', 'design', 'weok-design', 'screens');
const out = path.join(root, '.screens');
const PORT = 4390;
const DEBUG_PORT = 9334;
const ORIGIN = `http://localhost:${PORT}`;
const WIDTH = 390;
const HEIGHT = 844;

// ---------- Fixtures: the content of the designs ----------

const THURSDAY = '2026-11-26'; // the designs' "today": Thursday 26 November
const scenario = (screen) => homeState(SCENARIOS.find((entry) => entry.screen === screen).input);
const item = (name, state, by, forMeal = false, kind = 'oneoff') => ({ id: name, name, kind, state, forMeal, addedBy: by, boughtBy: by });
const staple = (name, home, forMeal = false) => item(name, home ? 'home' : 'needed', 'G', forMeal, 'staple');
const food = (name, favorite, ingredients = [], recipeNote = '') => ({ id: name, name, favorite, ingredients, recipeNote });
const meal = (name, portionsLeft, portionsTotal) => ({ id: `meal-${name}`, foodId: name, name, portionsLeft, portionsTotal });
const event = (title, date, time = null, note = '', together = false) => ({ id: title, title, date, time, note, together, fromCalendar: false });
const workout = (initial, date, sport, time, done) => ({ id: `${initial}${date}${sport}`, memberId: initial.toLowerCase(), initial, date, time, sport, title: sport, done });

const me = {
  // Everyone in the fixtures has seen the info cards, unless a screen is about one.
  member: { id: 'g', initial: 'G', role: 'owner', isSystemAdmin: false, birthday: '1993-07-08', weeklyTarget: 4, tipsSeen: ['home', 'meals', 'shopping', 'exercise', 'events'] },
  home: { name: 'Our home', metOn: '2020-12-03', shoppingTime: '6 10:00', cookingTime: '7 15:00', reminderTime: '18:00', mealsTarget: 3, defaultPortions: 4, staples: 8, demo: false },
  members: [
    { id: 'g', initial: 'G', weeklyTarget: 4 },
    { id: 'e', initial: 'E', birthday: '1991-03-14', weeklyTarget: 4 },
  ],
};
const noUpdates = { unread: 0, from: null, items: [] };
const updates = {
  unread: 3,
  from: 'E',
  items: [
    { id: 'u1', initial: 'E', section: 'shopping', text: 'Added Tomatoes', at: '2026-11-26T10:00:00', nudge: false },
    { id: 'u2', initial: 'E', section: 'exercise', text: 'Booked Beat81 · Tue 07:00', at: '2026-11-26T07:00:00', nudge: false },
    { id: 'u3', initial: 'E', section: 'meals', text: 'Chose this week’s meals', at: '2026-11-22T18:00:00', nudge: false },
  ],
};
const foods = [
  food('Chili', true),
  food('Chicken curry', true, ['Chicken thighs', 'Onion', 'Garlic', 'Fresh ginger', 'Curry paste', 'Coconut milk', 'Rice'], 'Brown the chicken, soften onion, garlic and ginger, stir in paste and coconut milk, simmer 30 min. Rice on the side.'),
  food('Pasta bake', true),
  food('Lentil soup', false),
  food('Stuffed peppers', false),
  food('Roast vegetables', false),
];
const weekMeals = { weekStart: '2026-11-23', planning: false, cookingTime: '7 15:00', target: 3, meals: [meal('Chili', 2, 4), meal('Lentil soup', 2, 3), meal('Chicken curry', 4, 4)], foods };
const staples = [staple('Milk', true), staple('Eggs', false, true), staple('Bread', false), staple('Coffee', true), staple('Yogurt', true), staple('Butter', true), staple('Cheese', false), staple('Olive oil', true)];
const shopping = {
  shoppingTime: '6 10:00',
  staples,
  needed: [item('Chicken thighs', 'needed', 'G', true), item('Coconut milk', 'needed', 'E', true), item('Fresh ginger', 'needed', 'G', true), item('Tomatoes', 'needed', 'E'), item('Dish soap', 'needed', 'G')],
  bought: ['Batteries:G', 'Milk:E', 'Coffee:G', 'Yogurt:E', 'Butter:G', 'Olive oil:E', 'Chicken thighs:G', 'Coconut milk:E', 'Tomatoes:E'].map((entry) => {
    const [name, by] = entry.split(':');
    return item(name, 'bought', by);
  }),
};
const manyItems = [
  ['Dish soap', 'G', 0], ['Rice', 'E', 1], ['Onions', 'G', 1], ['Garlic', 'G', 1], ['Lemons', 'E', 0], ['Paper towels', 'E', 0], ['Spinach', 'G', 1],
  ['Chickpeas', 'E', 1], ['Shampoo', 'G', 0], ['Feta', 'E', 1], ['Trash bags', 'G', 0], ['Apples', 'G', 0], ['Oat milk', 'E', 0],
].map(([name, by, forMeal]) => item(name, 'needed', by, Boolean(forMeal)));
const SPORTS = ['Pilates', 'Beat81', 'Yoga'];
const done = (owner, count, from = '2026-11-23') =>
  Array.from({ length: count }, (_, index) => {
    const sport = SPORTS[index % SPORTS.length];
    const date = new Date(Date.parse(`${from}T00:00:00Z`) + (index % 4) * 86_400_000).toISOString().slice(0, 10);
    return { id: `${owner}${from}${index}`, studioId: sport, date, time: index % 2 ? '18:30' : null, sport, title: owner === 'E' ? `Wellhub: ${sport} Mitte` : `${sport} Mitte`, done: true, fromCalendar: true, ownerId: owner.toLowerCase(), owner };
  });
const exercise = (mine, theirs, last = 0) => ({
  today: THURSDAY,
  period: 'W',
  me: { id: 'g', initial: 'G', target: 4, recurring: [{ id: 'r1', sportId: 'Pilates', sport: 'Pilates', weekday: 4, time: '18:30' }], now: done('G', mine), before: done('G', last, '2026-11-16') },
  others: [{ id: 'e', initial: 'E', target: 4, now: done('E', theirs) }],
  studios: SPORTS.map((name, index) => ({ id: name, name, count: 9 - 3 * index })),
  pool: [],
  ignored: [],
});
const pool = [['Beat81 Park', '2026-11-27', '07:00'], ['Reformer Mitte', '2026-11-24', '18:00'], ['Bouldering', '2026-11-25', '19:00']].map(([sport, date, time]) => ({ id: sport, sport, studioId: null, title: sport === 'Beat81 Park' ? 'Wellhub: Beat81 Park Workout' : sport, date, time, done: date <= THURSDAY, fromCalendar: true, ownerId: null, owner: null }));
const months = ['done', 'done', 'done', 'missed', 'done', 'done', 'missed', 'done', 'done', 'done', 'planned', 'future'];
const dateNights = { today: THURSDAY, year: 2026, month: 11, night: { id: 'n1', title: 'Date night – Restaurant Lucia', date: '2026-11-28', time: '20:00' }, done: false, months };
const calendar = (from, to) => ({
  today: THURSDAY,
  weekStart: '2026-11-23',
  from,
  to,
  events: [event('Date night – Restaurant Lucia', '2026-11-28', '20:00')],
  occasions: [{ date: '2026-11-27', kind: 'birthday', initial: 'E', years: 35 }, { date: '2026-11-29', kind: 'met', initial: null, years: 6 }].filter((day) => day.date >= from && day.date <= to),
  workouts: [
    workout('G', '2026-11-23', 'Pilates', null, true), workout('E', '2026-11-23', 'Beat81', null, true), workout('E', '2026-11-24', 'Beat81', null, true),
    workout('G', '2026-11-25', 'Yoga', null, true), workout('G', '2026-11-26', 'Pilates', '18:30', false), workout('G', '2026-11-27', 'Beat81', '07:00', false),
  ],
  recurring: [],
  targets: [{ memberId: 'g', initial: 'G', target: 4, planned: 4 }, { memberId: 'e', initial: 'E', target: 4, planned: 2 }],
  shoppingTime: '6 10:00',
  cookingTime: '7 15:00',
  meals: ['Chili', 'Lentil soup', 'Chicken curry'],
});

// ----- The demo (designs 37–57) and the info cards (51–64) -----
const ALL_TIPS = ['home', 'meals', 'shopping', 'exercise', 'events'];
const unseen = (tip) => ALL_TIPS.filter((entry) => entry !== tip);
/** A visitor: nobody is signed in. */
const signedOut = { 'GET /api/me': { __status: 401 } };
/** The home screen of the demo and of the tour: sport is red and sinking. */
const redSport = scenario('01').map((circle) => (circle.section === 'exercise' ? { ...circle, size: 0, state: 'sinking', lift: 0 } : circle));
const demoMe = (partner, seen = ALL_TIPS) => ({
  member: { id: 'm', initial: 'M', role: 'owner', isSystemAdmin: false, birthday: null, weeklyTarget: 4, tipsSeen: seen },
  home: { ...me.home, name: 'Demo', metOn: null, demo: true },
  members: [{ id: 'm', initial: 'M', birthday: null, weeklyTarget: 4 }, ...(partner ? [{ id: 'j', initial: 'J', birthday: null, weeklyTarget: 3 }] : [])],
});
const demoPool = [['Beat81', '2026-11-23', '07:35'], ['YTTP', '2026-11-27', '08:15'], ['Beat81', '2026-11-21', '10:00']].map(([sport, date, time], index) => ({
  id: `pool${index}`, sport, studioId: sport, title: sport, date, time, done: date <= THURSDAY, fromCalendar: true, ownerId: null, owner: null,
}));
const demoExercise = (partner) => ({
  ...exercise(2, 3),
  me: { id: 'm', initial: 'M', target: 4, recurring: [], now: done('M', 2), before: done('M', 1, '2026-11-16') },
  others: partner ? [{ id: 'j', initial: 'J', target: 3, now: done('J', 3) }] : [],
  studios: [{ id: 'Beat81', name: 'Beat81', count: 9 }, { id: 'YTTP', name: 'YTTP', count: 6 }],
  pool: demoPool,
});
const demoHome = (partner = true, seen = ALL_TIPS) => ({
  'GET /api/me': demoMe(partner, seen),
  'GET /api/home': { circles: redSport },
  'GET /api/exercise': demoExercise(partner),
});
/** A real home whose member has not seen one of the cards yet. */
const firstOpen = (tip) => ({
  'GET /api/me': { ...me, member: { ...me.member, tipsSeen: unseen(tip) } },
  'GET /api/home': { circles: redSport },
  'GET /api/updates': updates,
  'GET /api/exercise': { ...exercise(2, 3), pool },
});
const noDateNight = { ...dateNights, night: null, months: months.map((state) => (state === 'planned' ? 'open' : state)) };

/** What every screen starts from; a screen overrides the routes it is about. */
const base = {
  'GET /api/me': me,
  'GET /api/home': { circles: scenario('01') },
  'GET /api/updates': noUpdates,
  'GET /api/items': shopping,
  'GET /api/meals': weekMeals,
  'GET /api/exercise': exercise(2, 3),
  'GET /api/date-nights': dateNights,
  'GET /api/calendar': (url) => calendar(url.searchParams.get('from') ?? '2026-11-23', url.searchParams.get('to') ?? '2026-11-29'),
  'GET /api/calendar-links': { calendar: { linked: true, checkedAt: null, failing: false }, feedUrl: null },
  'GET /api/push': { publicKey: '', devices: 0 },
  'GET /api/admin/stats': { homes: 1 },
  'POST /api/invites/check': { kind: 'new_home' },
  // Setup needs a real passkey ceremony; the browser gets a virtual authenticator for it.
  'POST /api/register/options': {
    flowId: 'flow',
    options: {
      challenge: 'c2NyZWVuc2hvdC1jaGFsbGVuZ2U',
      rp: { name: 'weok', id: 'localhost' },
      user: { id: 'dXNlcg', name: 'G', displayName: 'G' },
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
      attestation: 'none',
    },
  },
  'POST /api/register/verify': { recoveryCode: 'apple arrow autumn badge baker bamboo banana barrel basket beach beacon berry' },
};

const home = (screen, extra = {}) => ({ path: '/', fixtures: { 'GET /api/home': { circles: scenario(screen) }, ...extra } });
const click = (selector) => ({ click: selector });
const type = (text) => ({ type: text });

/** Screen number → where to go, what to change, what to do before the picture. */
const SCREENS = {
  '01': home('01'),
  '05b': { path: '/', fixtures: { 'GET /api/home': { circles: [{ section: 'meals', size: 1, state: 'pressing', lift: 0 }, { section: 'shopping', size: 1, state: 'pressing', lift: 0 }, { section: 'exercise', size: 1, state: 'jumping', lift: 90 }, { section: 'events', size: 0, state: 'sinking', lift: 0 }] } }, steps: [{ wait: 2600 }] },
  '05c': { path: '/', fixtures: { 'GET /api/home': { circles: [{ section: 'meals', size: 1, state: 'pressing', lift: 0 }, { section: 'shopping', size: 1, state: 'pressing', lift: 0 }, { section: 'exercise', size: 1, state: 'jumping', lift: 90 }, { section: 'events', size: 0.7, state: 'normal', lift: 0 }] } }, steps: [{ wait: 2600 }] },
  '01g': { path: '/', steps: [click('.home-gear'), { wait: 400 }] },
  '01s': { path: '/', steps: [{ js: `(() => { const el = document.querySelector('main.home'); const t = (x) => new Touch({ identifier: 1, target: el, clientX: x, clientY: 400 }); el.dispatchEvent(new TouchEvent('touchstart', { bubbles: true, touches: [t(4)], changedTouches: [t(4)] })); el.dispatchEvent(new TouchEvent('touchend', { bubbles: true, touches: [], changedTouches: [t(200)] })); })()` }, { wait: 500 }] },
  '01m': { path: '/', steps: [{ js: `(() => { const el = document.querySelector('main.home'); const t = (x) => new Touch({ identifier: 1, target: el, clientX: x, clientY: 400 }); el.dispatchEvent(new TouchEvent('touchstart', { bubbles: true, touches: [t(200)], changedTouches: [t(200)] })); el.dispatchEvent(new TouchEvent('touchend', { bubbles: true, touches: [], changedTouches: [t(360)] })); })()` }, { wait: 500 }] },
  '01b': { path: '/', steps: [click('.home-gear'), { wait: 400 }, click('.back'), { wait: 400 }, { js: `(() => { const el = document.querySelector('main.home'); const t = (x) => new Touch({ identifier: 1, target: el, clientX: x, clientY: 400 }); el.dispatchEvent(new TouchEvent('touchstart', { bubbles: true, touches: [t(4)], changedTouches: [t(4)] })); el.dispatchEvent(new TouchEvent('touchend', { bubbles: true, touches: [], changedTouches: [t(200)] })); })()` }, { wait: 500 }] },
  '02': { ...home('02'), fixtures: { 'GET /api/home': { circles: scenario('02') }, 'GET /api/me': { ...me, members: [me.members[0]] } } },
  '03': { ...home('03'), date: '2026-11-29' },
  '04': home('04'),
  '05': home('05'),
  '06': home('06'),
  '07': home('07'),
  // 08 is the physics prototype, not a screen.
  '09': home('01', { 'GET /api/updates': updates }),
  '10': { ...home('01', { 'GET /api/updates': updates }), steps: [click('.badge')] },
  '11': { path: '/meals' },
  '12': { path: '/meals', date: '2026-11-28', fixtures: { 'GET /api/meals': { ...weekMeals, weekStart: '2026-11-30', planning: true, meals: [meal('Pasta bake', 4, 4)] } } },
  '13': { path: '/meals', steps: [click('[aria-label^="Chicken curry – open"]')] },
  '14': { path: '/shopping' },
  '15': { path: '/shopping', fixtures: { 'GET /api/items': { ...shopping, needed: manyItems } } },
  // The same list after one swipe to the left: the whole chain has moved on by one ball.
  '11b': { path: '/meals/settings' },
  '11d': { path: '/meals', steps: [{ js: `(() => {
      const food = [...document.querySelectorAll('.food')].find((row) => !row.classList.contains('planned'));
      const from = food.getBoundingClientRect();
      const slot = document.querySelectorAll('.meal-slot')[1].getBoundingClientRect();
      const at = (x, y) => ({ bubbles: true, pointerId: 1, pointerType: 'touch', clientX: x, clientY: y });
      food.setPointerCapture = () => {};
      food.dispatchEvent(new PointerEvent('pointerdown', at(from.left + 60, from.top + 20)));
      setTimeout(() => {
        food.dispatchEvent(new PointerEvent('pointermove', at(from.left + 60, from.top + 10)));
        food.dispatchEvent(new PointerEvent('pointermove', at(slot.left + 40, slot.top + 30)));
      }, 260);
    })()` }, { wait: 700 }] },
  '11c': { path: '/meals', steps: [click('.food'), { wait: 400 }] },
  '14c': { path: '/shopping', steps: [click('.time-tap'), { wait: 300 }] },
  '15b': { path: '/shopping', fixtures: { 'GET /api/items': { ...shopping, needed: [...manyItems, ...manyItems.map((entry) => ({ ...entry, id: `${entry.id}2`, name: `${entry.name} 2` }))] } }, steps: [{ js: `window.scrollTo(0, 5000)` }, { wait: 300 }] },
  '16': { path: '/shopping/settings' },
  '14d': { path: '/shopping', fixtures: { 'GET /api/items': { ...shopping, staples: [item('Milk', 'home', 'G', false, 'staple'), item('Eggs', 'needed', 'G', false, 'staple'), item('Rice', 'needed', 'G', true, 'staple'), item('Butter', 'unknown', 'G', false, 'staple'), item('Coffee', 'unknown', 'G', false, 'staple'), item('Bread', 'home', 'G', false, 'staple')] } }, steps: [{ js: `document.querySelectorAll('.staples .item')[1].dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))` }, { wait: 700 }] },
  '14e': { path: '/shopping', fixtures: { 'GET /api/items': { ...shopping, staples: [item('Milk', 'home', 'G', false, 'staple'), item('Eggs', 'needed', 'G', false, 'staple'), item('Rice', 'needed', 'G', true, 'staple'), item('Butter', 'unknown', 'G', false, 'staple'), item('Coffee', 'unknown', 'G', false, 'staple'), item('Bread', 'home', 'G', false, 'staple')] } } },
  '17': { path: '/exercise' },
  '17b': { path: '/exercise', fixtures: { 'GET /api/exercise': { ...exercise(2, 3), pool } }, steps: [{ wait: 1200 }] },
  '18': { path: '/exercise', fixtures: { 'GET /api/exercise': exercise(2, 3, 0) }, steps: [click('.tabs.compare .tab:nth-child(2)')] },
  '19': { path: '/exercise', steps: [click('.tabs.compare .tab:nth-child(3)')] },
  '20': { path: '/exercise', fixtures: { 'GET /api/exercise': exercise(4, 3) } },
  '19b': { path: '/exercise', steps: [click('.tabs.compare .tab:nth-child(3)'), { wait: 300 }, { js: `(() => { const ball = document.querySelector('svg.horizon g[role="button"]'); ball.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); })()` }, { wait: 700 }] },
  '32b': { path: '/settings', steps: [{ js: `[...document.querySelectorAll('button.row')].find((row) => row.textContent.includes('Studios')).click()` }, { wait: 300 }] },
  '19c': { path: '/exercise', fixtures: { 'GET /api/exercise': { ...exercise(2, 3), me: { ...exercise(2, 3).me, now: [['Beat81', 9], ['YTTP', 6], ['Holmes Place', 4], ['Boulderklub', 2], ['Lotus Loft', 1], ['Urban Heroes', 1]].flatMap(([sport, count]) => done('G', count).map((entry, index) => ({ ...entry, id: `${sport}${index}`, sport, studioId: sport, title: `${sport} class` }))) } } }, steps: [click('.tabs.compare .tab:nth-child(3)'), { wait: 400 }] },
  '19d': { path: '/exercise', fixtures: { 'GET /api/exercise': { ...exercise(2, 3), me: { ...exercise(2, 3).me, now: [['Beat81', 9], ['YTTP', 6], ['Holmes Place', 4], ['Boulderklub', 2], ['Lotus Loft', 1], ['Urban Heroes', 1]].flatMap(([sport, count]) => done('G', count).map((entry, index) => ({ ...entry, id: `${sport}${index}`, sport, studioId: sport, title: `${sport} class` }))) } } }, steps: [click('.tabs.compare .tab:nth-child(3)'), { wait: 400 }, { js: `document.querySelector('.horizon-strip').scrollTo({ left: 5000 })` }, { wait: 600 }] },
  '17c': { path: '/exercise', fixtures: { 'GET /api/exercise': exercise(1, 3, 2) } },
  '17d': { path: '/exercise', fixtures: { 'GET /api/exercise': { ...exercise(70, 30), period: 'Y' } } },
  '17e': { path: '/exercise', fixtures: { 'GET /api/exercise': { ...exercise(70, 30), period: 'Y', pool } }, steps: [{ wait: 1500 }] },
  '17f': { path: '/exercise', fixtures: { 'GET /api/exercise': { ...exercise(70, 30), period: 'Y', pool } }, steps: [{ wait: 1500 }, { js: `document.querySelector('.home.exercise').scrollTo({ top: 5000 })` }, { wait: 400 }] },
  '34': { path: '/events/settings' },
  '33': { path: '/exercise/settings' },
  '21b': { path: '/exercise', steps: [click('svg.horizon g[role="button"]:nth-of-type(2)')] },
  '21c': { path: '/exercise', fixtures: { 'GET /api/exercise': { ...exercise(2, 3), pool } }, steps: [{ wait: 1200 }, click('.pool-ball')] },
  '21': { path: '/exercise', fixtures: { 'GET /api/exercise': exercise(2, 2) }, steps: [click('svg.horizon g[role="button"]')] },
  '22': { path: '/events' },
  '22b': { path: '/events', steps: [click('.dn-ball')] },
  '23': { path: '/events', fixtures: { 'GET /api/date-nights': { ...dateNights, night: null, months: months.map((state) => (state === 'planned' ? 'open' : state)) } } },
  '24': { path: '/calendar' },
  '25': { path: '/calendar', steps: [click('.tabs.views .tab:nth-child(2)'), click('[aria-label="2026-11-28"]')] },
  '26': { path: '/calendar', steps: [click('.tabs.views .tab:nth-child(3)')] },
  '27': { path: '/invite#token', steps: [click('input.initial'), type('G')] },
  '28': {
    path: '/invite#token',
    fixtures: { 'GET /api/exercise': { ...exercise(0, 0), me: { ...exercise(0, 0).me, recurring: [{ id: 'r1', sportId: 'Pilates', sport: 'Pilates', weekday: 4, time: '18:30' }] } } },
    steps: [click('input.initial'), type('G'), { js: `document.querySelector('input[type=date]').focus()` }, { date: '1993-07-08' }, click('.next'), { wait: 1500 }, click('.next'), { wait: 400 }],
  },
  '29': {
    path: '/invite#token',
    fixtures: { 'GET /api/calendar-links': { calendar: { linked: false, checkedAt: null, failing: false }, feedUrl: null } },
    steps: [click('input.initial'), type('G'), { js: `document.querySelector('input[type=date]').focus()` }, { date: '1993-07-08' }, click('.next'), { wait: 1500 }, click('.next'), { wait: 400 }, click('.next'), { wait: 400 }],
  },
  '29b': {
    path: '/invite#token',
    fixtures: {
      'GET /api/calendar-links': { calendar: { linked: false, checkedAt: null, failing: false }, feedUrl: null },
      'POST /api/calendar-links/preview': { workouts: 7, dateNights: 2, events: 31, days: 30 },
    },
    steps: [click('input.initial'), type('G'), { js: `document.querySelector('input[type=date]').focus()` }, { date: '1993-07-08' }, click('.next'), { wait: 1500 }, click('.next'), { wait: 400 }, click('.next'), { wait: 400 }, click('.link-field input'), type('webcal://p01-caldav.icloud.com/published/2/abc'), { js: `document.querySelector('.link-field').requestSubmit()` }, { wait: 500 }],
  },
  '30': { path: '/shopping', steps: [click('.add'), { wait: 300 }, type('Lemons')] },
  '32': { path: '/settings' },
  '32c': { path: '/settings', steps: [{ js: `document.querySelector('.people button.dot').click()` }, { wait: 300 }] },
  // The end of settings: download, and delete the home (its owner) or leave it (a member).
  '32d': { path: '/settings', steps: [{ js: `document.scrollingElement.scrollTo(0, 5000)` }, { wait: 200 }] },
  '32e': { path: '/settings', steps: [click('.danger'), { wait: 300 }, click('.sheet input'), type('DELETE')] },
  '32f': { path: '/settings', fixtures: { 'GET /api/me': { ...me, member: { ...me.member, role: 'member' } } }, steps: [click('.danger'), { wait: 300 }] },
  // Deleted: signed out from then on, and on the landing page with the note about the passkey.
  '37d': {
    path: '/settings',
    fixtures: { 'GET /api/me': (() => { let asked = 0; return () => (asked++ === 0 ? me : { __status: 401 }); })() },
    steps: [click('.danger'), { wait: 300 }, click('.sheet input'), type('DELETE'), click('.end-action'), { wait: 600 }],
  },
  // The landing page, the demo and the legal pages.
  '37': { path: '/', fixtures: signedOut },
  '38': { path: '/demo', fixtures: signedOut, steps: [click('input.start-circle'), type('M'), click('.start-who ~ .start-initial input'), type('J')] },
  '38b': { path: '/demo', fixtures: signedOut, steps: [click('input.start-circle'), type('M'), click('.start-choice')] },
  '37s': { path: '/signin', fixtures: signedOut },
  '39': { path: '/', fixtures: demoHome() },
  '40': { path: '/', fixtures: demoHome(false) },
  '41': { path: '/exercise', fixtures: demoHome(), steps: [{ wait: 1200 }] },
  '42': { path: '/exercise', fixtures: demoHome(), steps: [{ wait: 1200 }, click('.demo-add'), { wait: 300 }] },
  '43': { path: '/exercise', fixtures: demoHome(false), steps: [{ wait: 1200 }] },
  '44': { path: '/events', fixtures: demoHome() },
  '45': { path: '/events', fixtures: { ...demoHome(), 'GET /api/date-nights': noDateNight }, steps: [click('.demo-add'), { wait: 300 }] },
  '46': { path: '/settings', fixtures: demoHome() },
  '47': { path: '/impressum', fixtures: signedOut },
  '48': { path: '/privacy', fixtures: signedOut },
  '49': { path: '/meals', fixtures: demoHome() },
  '50': { path: '/shopping', fixtures: demoHome() },
  // The info cards on their first open: in the demo, then in a real home.
  '51': { path: '/', fixtures: demoHome(true, unseen('home')) },
  '52': { path: '/', fixtures: demoHome(true, unseen('home')), steps: [click('.tip-next')] },
  '53': { path: '/', fixtures: demoHome(true, unseen('home')), steps: [click('.tip-next'), click('.tip-next')] },
  '53b': { path: '/', fixtures: demoHome(false, unseen('home')), steps: [click('.tip-next'), click('.tip-next')] },
  '54': { path: '/meals', fixtures: demoHome(true, unseen('meals')) },
  '55': { path: '/shopping', fixtures: demoHome(true, unseen('shopping')) },
  '56': { path: '/exercise', fixtures: demoHome(true, unseen('exercise')), steps: [{ wait: 1200 }] },
  '56b': { path: '/exercise', fixtures: demoHome(false, unseen('exercise')), steps: [{ wait: 1200 }] },
  '57': { path: '/events', fixtures: demoHome(true, unseen('events')) },
  '58': { path: '/', fixtures: firstOpen('home') },
  '59': { path: '/', fixtures: firstOpen('home'), steps: [click('.tip-next')] },
  '60': { path: '/', fixtures: firstOpen('home'), steps: [click('.tip-next'), click('.tip-next')] },
  '61': { path: '/meals', fixtures: firstOpen('meals') },
  '62': { path: '/shopping', fixtures: firstOpen('shopping') },
  '63': { path: '/exercise', fixtures: firstOpen('exercise'), steps: [{ wait: 1200 }] },
  '64': { path: '/events', fixtures: firstOpen('events') },
  // The info button opens a card again, for someone who has seen it.
  '64b': { path: '/events', steps: [click('.info')] },
};

// ---------- A server for the built app, the fixtures and the designs ----------

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
let fixtures = base;

/** A design file as a page of its own: the artboard markup without the canvas runtime. */
function designPage(number) {
  const file = fs.readdirSync(designs).find((name) => name.startsWith(`${number}-`));
  if (!file) return null;
  const source = fs.readFileSync(path.join(designs, file), 'utf8');
  const board = source.slice(source.indexOf('<x-dc>') + 6, source.indexOf('</x-dc>')).replace(/<\/?helmet>/g, '');
  return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><body style="margin:0">${board}`;
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, ORIGIN);
  const send = (status, type, body) => res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' }).end(body);

  if (url.pathname.startsWith('/api/')) {
    const fixture = fixtures[`${req.method} ${url.pathname}`];
    // A fixture can also be an error: { __status: 401 } is "not signed in".
    const answer = typeof fixture === 'function' ? fixture(url) : fixture;
    if (answer?.__status) return send(answer.__status, 'application/json', '{"error":"fixture"}');
    if (answer !== undefined) return send(200, 'application/json', JSON.stringify(answer));
    // Writes succeed and change nothing; unknown reads are a mistake in the fixtures.
    if (req.method !== 'GET') return send(200, 'application/json', '{"ok":true}');
    console.warn(`   no fixture for GET ${url.pathname}`);
    return send(404, 'application/json', '{"error":"no fixture"}');
  }
  if (url.pathname.startsWith('/__design/')) {
    const page = designPage(url.pathname.slice(10, 12));
    return page ? send(200, 'text/html; charset=utf-8', page) : send(404, 'text/plain', 'no such design');
  }
  if (url.pathname.startsWith('/__shot/')) {
    const file = path.join(out, path.basename(url.pathname));
    return fs.existsSync(file) ? send(200, 'image/png', fs.readFileSync(file)) : send(404, 'text/plain', 'missing');
  }
  if (url.pathname.startsWith('/__pair/')) {
    const number = url.pathname.slice(8).replace('.html', '');
    const figure = (label, name) => `<figure style="margin:0"><figcaption style="height:22px">${label}</figcaption><img src="/__shot/${number}-${name}.png" width="${WIDTH}" height="${HEIGHT}" style="display:block;outline:1px solid #ccc"></figure>`;
    return send(200, 'text/html; charset=utf-8', `<!doctype html><meta charset="utf-8"><body style="margin:0;padding:6px 8px;background:#fff;display:flex;gap:12px;font:13px system-ui">${figure(`${number} design`, 'design')}${figure(`${number} ours`, 'ours')}`);
  }
  // The built app; any other path is one of its screens.
  const file = path.join(dist, url.pathname === '/' ? 'index.html' : url.pathname);
  if (file.startsWith(dist) && fs.existsSync(file) && fs.statSync(file).isFile()) {
    return send(200, TYPES[path.extname(file)] ?? 'application/octet-stream', fs.readFileSync(file));
  }
  return send(200, 'text/html', fs.readFileSync(path.join(dist, 'index.html')));
});

// ---------- The browser, over the DevTools protocol ----------

function findBrowser() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ];
  const found = candidates.find((candidate) => candidate && fs.existsSync(candidate));
  if (!found) throw new Error('No Chrome or Edge found. Set CHROME_PATH to its executable.');
  return found;
}

async function connect() {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'weok-screens-'));
  const chrome = spawn(findBrowser(), [
    '--headless=new', `--remote-debugging-port=${DEBUG_PORT}`, `--user-data-dir=${profile}`,
    '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', '--disable-gpu', 'about:blank',
  ], { stdio: 'ignore' });

  let version;
  for (let attempt = 0; attempt < 50 && !version; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 200));
    version = await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/version`).then((response) => response.json(), () => undefined);
  }
  if (!version) throw new Error('The browser did not start.');

  const socket = new WebSocket(version.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  let nextId = 0;
  const pending = new Map();
  const waiting = [];
  socket.onmessage = (message) => {
    const data = JSON.parse(message.data);
    if (data.id !== undefined) {
      const { resolve, reject } = pending.get(data.id);
      pending.delete(data.id);
      if (data.error) reject(new Error(`${data.error.message}`));
      else resolve(data.result);
    } else {
      for (const waiter of waiting.filter((entry) => entry.method === data.method)) {
        waiting.splice(waiting.indexOf(waiter), 1);
        waiter.resolve(data.params);
      }
    }
  };
  let sessionId;
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++nextId;
    pending.set(id, { resolve, reject });
    socket.send(JSON.stringify({ id, method, params, sessionId }));
  });
  const once = (method, timeout = 10_000) => new Promise((resolve) => {
    waiting.push({ method, resolve });
    setTimeout(resolve, timeout);
  });

  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  sessionId = (await send('Target.attachToTarget', { targetId, flatten: true })).sessionId;
  await send('Page.enable');
  await send('Runtime.enable');
  // Reduce Motion: a jumping ball rests in the air instead of bouncing, so pictures repeat.
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  // Setup creates a passkey: a virtual authenticator answers instead of a person.
  await send('WebAuthn.enable');
  await send('WebAuthn.addVirtualAuthenticator', {
    options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  });

  return {
    send,
    once,
    async close() {
      socket.close();
      chrome.kill();
      await new Promise((resolve) => setTimeout(resolve, 300));
      fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
    },
  };
}

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function capture(browser, url, file, { width = WIDTH, height = HEIGHT, steps = [], date, settle = 900, motion = false } = {}) {
  const { send, once } = browser;
  // Pictures are taken with Reduce Motion, so that they repeat; a screen that is about a
  // movement (motion: true) is taken with motion on.
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: motion ? 'no-preference' : 'reduce' }] });
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width === WIDTH });
  // The designs are dated: the page's clock is set to that day, at noon.
  const clock = `(() => { const fixed = new Date('${date ?? THURSDAY}T12:00:00').getTime(); const Real = Date;
    globalThis.Date = class extends Real { constructor(...args) { super(...(args.length ? args : [fixed])); } static now() { return fixed; } }; })();`;
  const { identifier } = await send('Page.addScriptToEvaluateOnNewDocument', { source: clock });
  await send('Page.navigate', { url: 'about:blank' });
  const loaded = once('Page.loadEventFired');
  await send('Page.navigate', { url });
  await loaded;
  await pause(settle);

  for (const step of steps) {
    if (step.click) {
      const { result } = await send('Runtime.evaluate', {
        expression: `(() => { const el = document.querySelector(${JSON.stringify(step.click)}); if (!el) return 'missing';
          if (el.matches('input, textarea')) el.focus(); el.dispatchEvent(new MouseEvent('click', { bubbles: true })); return 'ok'; })()`,
      });
      if (result.value !== 'ok') console.warn(`   nothing to click: ${step.click}`);
      await pause(450);
    } else if (step.type) {
      await send('Input.insertText', { text: step.type });
      await pause(150);
    } else if (step.date) {
      // A date field takes its value through React's own setter.
      await send('Runtime.evaluate', {
        expression: `(() => { const el = document.querySelector('input[type=date]');
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify(step.date)});
          el.dispatchEvent(new Event('input', { bubbles: true })); })()`,
      });
      await pause(150);
    } else if (step.js) {
      await send('Runtime.evaluate', { expression: step.js, awaitPromise: true });
      await pause(150);
    } else if (step.wait) {
      await pause(step.wait);
    }
  }

  const { data } = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(file, Buffer.from(data, 'base64'));
  await send('Page.removeScriptToEvaluateOnNewDocument', { identifier });
}

// ---------- Run ----------

if (!fs.existsSync(path.join(dist, 'index.html'))) {
  console.error('web/dist is missing. Run: npm run build');
  process.exit(1);
}
fs.mkdirSync(out, { recursive: true });
const wanted = process.argv.slice(2).map((arg) => arg.padStart(2, '0'));
// (An entry such as '15b' is a second state of screen 15 and is compared with design 15.)
const numbers = Object.keys(SCREENS).filter((number) => wanted.length === 0 || wanted.includes(number)).sort();

await new Promise((resolve) => server.listen(PORT, '127.0.0.1', resolve));
const browser = await connect();
try {
  for (const number of numbers) {
    const screen = SCREENS[number];
    fixtures = { ...base, ...screen.fixtures };
    await capture(browser, `${ORIGIN}${screen.path}`, path.join(out, `${number}-ours.png`), screen);
    await capture(browser, `${ORIGIN}/__design/${number}.html`, path.join(out, `${number}-design.png`), { settle: 300 });
    await capture(browser, `${ORIGIN}/__pair/${number}.html`, path.join(out, `${number}-pair.png`), { width: WIDTH * 2 + 28, height: HEIGHT + 34, settle: 400 });
    console.log(`${number}  ${screen.path}`);
  }
} finally {
  await browser.close();
  server.close();
}
console.log(`\n${numbers.length} screens in ${path.relative(root, out)}/ (NN-pair.png shows design and ours side by side)`);
