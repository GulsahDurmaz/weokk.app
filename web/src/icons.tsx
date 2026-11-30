import type { SectionId } from '@weok/shared';

/** Line icons from the designs, drawn on a 24 × 24 grid with a 1.6 px stroke. */
export const SECTION_ICON: Record<SectionId, string[]> = {
  meals: ['M3 11h18a9 9 0 0 1-18 0z', 'M8 7c0-1 1-1 1-2.5M12 7c0-1 1-1 1-2.5M16 7c0-1 1-1 1-2.5'],
  shopping: ['M3 9h18l-2 11H5z', 'M8 9l3-5M16 9l-3-5'],
  exercise: ['M6.5 6v12M17.5 6v12M3.5 9v6M20.5 9v6M6.5 12h11'],
  events: ['M12 20s-7.5-4.6-7.5-10.2A4.2 4.2 0 0 1 12 7.3a4.2 4.2 0 0 1 7.5 2.5C19.5 15.4 12 20 12 20z'],
};

const GLYPH = {
  back: ['M15 5l-7 7 7 7'],
  forward: ['M5 12h14M13 6l6 6-6 6'],
  plus: ['M12 5v14M5 12h14'],
  share: ['M12 3v12M7 8l5-5 5 5', 'M5 13v7h14v-7'],
  check: ['M5 12.5l4.5 4.5L19 7'],
  info: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'M12 11v5.5', 'M12 7.6v.1'],
  gear: [
    'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
    'M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z',
  ],
  toShopping: ['M3 9h18l-2 11H5z', 'M8 9l3-5M16 9l-3-5', 'M12 12v5M9.5 14.5h5'],
  ...SECTION_ICON,
};

export function Icon({ name, size = 16, color = 'currentColor' }: { name: keyof typeof GLYPH; size?: number; color?: string }) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke={color}
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      style={{ flex: 'none' }}
    >
      {GLYPH[name].map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}
