// What a visitor sees at "/" (design "DemoLanding"), the demo's start screen ("DemoStart")
// and the two legal pages ("DemoImpressum", "DemoPrivacy"). Signed-in people never see the
// landing page: they go straight to their home.
import { useState } from 'react';
import type { ReactNode } from 'react';
import { api, errorMessage } from './api.ts';
import { DemoLabel } from './demo.tsx';
import { useViewport } from './Horizon.tsx';
import { Icon } from './icons.tsx';
import { goBack, navigate } from './nav.ts';
import { INK, SINK_DROP_RATIO, SinkingBall } from './SinkingBall.tsx';

/** The landing page's horizon: three resting circles and one red one sinking (design: 390 wide). */
const LINE_Y = 90;
const BALLS = [
  { x: 103, r: 30, dip: 4 },
  { x: 171, r: 40, dip: 5 },
  { x: 300, r: 30, dip: 0 },
];
const RED = { x: 240, r: 22 };

function LandingHorizon() {
  const { width } = useViewport();
  // The design's 390 px drawing, centred on the page: it starts in the page's 40 px side
  // padding (at the screen's edge on a 390 px phone).
  const shift = (Math.min(width, 440) - 390) / 2 - 40;
  return (
    <svg className="landing-horizon" aria-hidden="true" width="390" height="200" viewBox="0 0 390 200" style={{ marginLeft: shift }}>
      <path d={`M24 ${LINE_Y}H62C78 ${LINE_Y} 84 ${LINE_Y + 4} 103 ${LINE_Y + 4}C122 ${LINE_Y + 4} 128 ${LINE_Y} 144 ${LINE_Y}H152C162 ${LINE_Y} 170 ${LINE_Y + 5} 171 ${LINE_Y + 5}C188 ${LINE_Y + 5} 196 ${LINE_Y} 212 ${LINE_Y}H366`} fill="none" stroke={INK} strokeOpacity="0.2" />
      {BALLS.map((ball) => (
        <circle key={ball.x} cx={ball.x} cy={LINE_Y + ball.dip - ball.r} r={ball.r} fill={INK} />
      ))}
      <SinkingBall cx={RED.x} cy={LINE_Y + RED.r * SINK_DROP_RATIO} r={RED.r} lineY={LINE_Y} />
    </svg>
  );
}

/** The wordmark as on the design: the name, with its "o" a red dot. */
function LandingWordmark() {
  return (
    <div className="landing-wordmark" role="img" aria-label="weokk">
      we
      <span className="landing-o" />
      kk
    </div>
  );
}

/** How someone just left for good: they deleted their home, or left it. */
export type Farewell = 'deleted' | 'left';

export function Landing({ farewell = null }: { farewell?: Farewell | null }) {
  return (
    <main className="landing">
      {farewell && (
        <p className="demo-note landing-farewell" role="status">
          {farewell === 'deleted' ? 'Your home and everything in it are deleted.' : 'You have left the home.'} You can also remove the weokk passkey in the Passwords app.
        </p>
      )}
      <LandingWordmark />
      <p className="landing-line">A shared week, on one line.</p>
      <p className="landing-about">Meals, shopping, sport and date night as four circles. Each one grows, sinks or jumps with how your week is going.</p>
      <LandingHorizon />
      <button className="cta" onClick={() => navigate('/demo')}>
        Try weokk
      </button>
      <p className="landing-note">No sign-up. A demo home with sample data, deleted after 3 days.</p>
      <button className="landing-signin" onClick={() => navigate('/signin')}>
        Sign in
      </button>
      <nav className="landing-legal">
        <a
          href="/impressum"
          onClick={(event) => {
            event.preventDefault();
            navigate('/impressum');
          }}
        >
          Impressum
        </a>
        <a
          href="/privacy"
          onClick={(event) => {
            event.preventDefault();
            navigate('/privacy');
          }}
        >
          Privacy
        </a>
      </nav>
    </main>
  );
}

/** One letter in a circle that is tapped to change: an input drawn as the circle itself. */
function InitialInput(props: { label: string; value: string; onChange: (value: string) => void; filled?: boolean; autoFocus?: boolean }) {
  return (
    <label className="start-initial">
      <input
        className={props.filled ? 'start-circle filled' : 'start-circle'}
        aria-label={props.label}
        value={props.value}
        maxLength={2}
        autoCapitalize="characters"
        autoComplete="off"
        autoFocus={props.autoFocus}
        onFocus={(event) => event.target.select()}
        // The last letter typed wins, so typing over the old one just works.
        onChange={(event) => props.onChange([...event.target.value].filter((char) => /\p{L}/u.test(char)).at(-1)?.toUpperCase() ?? '')}
      />
      <span className="start-caption">{props.label === 'Your initial' ? 'Tap to change' : props.label}</span>
    </label>
  );
}

/** "Try weokk": the visitor's initial, alone or with a simulated partner. Nothing else is asked. */
export function DemoStart({ onDone }: { onDone: () => void }) {
  const [initial, setInitial] = useState('');
  const [partnered, setPartnered] = useState(true);
  const [partner, setPartner] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const ready = initial !== '' && (!partnered || partner !== '');

  async function start() {
    setBusy(true);
    setError('');
    try {
      await api.startDemo(initial, partnered ? partner : null);
      onDone();
    } catch (caught) {
      setError(errorMessage(caught));
      setBusy(false);
    }
  }

  return (
    <main className="screen start">
      <button className="back" aria-label="Back" onClick={() => goBack('/')}>
        <Icon name="back" size={22} />
      </button>
      <DemoLabel />
      <h1 className="start-title">Your initial</h1>
      <InitialInput label="Your initial" value={initial} onChange={setInitial} filled autoFocus />
      <div className="start-who" role="radiogroup" aria-label="Who uses it">
        <button role="radio" aria-checked={!partnered} className={partnered ? 'start-choice' : 'start-choice on'} onClick={() => setPartnered(false)}>
          Just me
        </button>
        <button role="radio" aria-checked={partnered} className={partnered ? 'start-choice on' : 'start-choice'} onClick={() => setPartnered(true)}>
          With a partner
        </button>
      </div>
      {partnered && (
        <>
          <InitialInput label="Partner’s initial" value={partner} onChange={setPartner} />
          <p className="start-hint">In the demo your partner is simulated, so you can see how sharing works on your own.</p>
        </>
      )}
      {error && <p className="start-hint error">{error}</p>}
      <button className="cta start-go" disabled={!ready || busy} onClick={() => void start()}>
        Start the demo
      </button>
    </main>
  );
}

function LegalPage({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="screen legal">
      <button className="back" aria-label="Back" onClick={() => goBack('/')}>
        <Icon name="back" size={22} />
      </button>
      <h1>{title}</h1>
      {children}
    </main>
  );
}

/** Who answers for the site, and how to reach them: shown on both legal pages. */
const OWNER = { name: 'Gülsah Durmaz', city: 'Berlin', country: 'Germany', email: 'zahidegulsahdurmaz@gmail.com' };

const Email = () => <a href={`mailto:${OWNER.email}`}>{OWNER.email}</a>;

export function Impressum() {
  return (
    <LegalPage title="Impressum">
      <h2>Responsible</h2>
      <p>
        {OWNER.name}
        <br />
        {OWNER.city}
        <br />
        {OWNER.country}
      </p>
      <h2>Contact</h2>
      <p>
        <Email />
      </p>
      <h2>About</h2>
      <p>weokk is a personal, non-commercial project.</p>
    </LegalPage>
  );
}

export function Privacy() {
  return (
    <LegalPage title="Privacy">
      <h2>The demo</h2>
      <p>The demo asks for no personal data. It stores an initial and the sample data you change, in a demo home that is deleted after 3 days.</p>
      <h2>Cookies</h2>
      <p>One session cookie keeps you in your demo home. No tracking, no analytics, no ads.</p>
      <h2>Where</h2>
      <p>Data is stored on our own server in the EU (Helsinki, Finland). Nothing is shared with third parties.</p>
      <h2>Contact</h2>
      <p>
        <Email />
      </p>
    </LegalPage>
  );
}
