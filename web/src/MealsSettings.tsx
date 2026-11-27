import type { Me } from '@weok/shared';
import { Icon } from './icons.tsx';
import { navigate } from './nav.ts';
import { CookingTimeRow, DefaultPortionsRow, MealsTargetRow } from './SettingsRows.tsx';

/**
 * The meals page's own settings, behind its bowl icon: when the home cooks, how many
 * portions a newly planned meal has, and how many meals make a full week (which drives
 * the home screen's meals circle and the red empty slots). The bowl is shown as active
 * here; tapping it again, or the back button, returns to the meals page.
 */
export function MealsSettings({ me, onChanged }: { me: Me; onChanged: () => void }) {
  return (
    <main className="screen">
      <button className="back" aria-label="Back" onClick={() => navigate('/meals')}>
        <Icon name="back" size={22} />
      </button>
      <button className="basket on" aria-label="Meals settings – back to meals" aria-pressed="true" onClick={() => navigate('/meals')}>
        <Icon name="meals" size={20} />
      </button>
      <div className="rows">
        <CookingTimeRow me={me} onChanged={onChanged} />
        <DefaultPortionsRow me={me} onChanged={onChanged} />
        <MealsTargetRow me={me} onChanged={onChanged} />
      </div>
    </main>
  );
}
