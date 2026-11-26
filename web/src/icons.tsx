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
