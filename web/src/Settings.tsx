import { useEffect, useState } from 'react';
import type { Me } from '@weok/shared';
import { api, errorMessage } from './api.ts';
import { navigate } from './nav.ts';

export function Settings({ me, onSignedOut }: { me: Me; onSignedOut: () => void }) {
  const [inviteUrl, setInviteUrl] = useState('');
  const [inviteLife, setInviteLife] = useState('');
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');
  const [homes, setHomes] = useState<number | undefined>(undefined);
  const isSystemAdmin = me.member.isSystemAdmin;

  useEffect(() => {
    if (isSystemAdmin) api.stats().then((stats) => setHomes(stats.homes), () => {});
  }, [isSystemAdmin]);

  async function invite(kind: 'join_home' | 'new_home') {
    setError('');
    setCopied(false);
    try {
      setInviteLife(kind === 'new_home' ? '7 days' : '48 hours');
      setInviteUrl((await (kind === 'new_home' ? api.createHomeInvite() : api.createInvite())).url);
    } catch (caught) {
      setError(errorMessage(caught));
    }
  }

  async function share() {
    try {
      if (navigator.share) {
        await navigator.share({ url: inviteUrl });
      } else {
        await navigator.clipboard.writeText(inviteUrl);
        setCopied(true);
      }
    } catch {
      // Share sheet dismissed, or clipboard unavailable: the link stays visible to copy by hand.
    }
  }

  async function signOut() {
    await api.signOut();
    onSignedOut();
  }

  return (
    <main className="screen">
      <button className="dot corner" aria-label="Back" onClick={() => navigate('/')}>
        ←
      </button>
      <div className="people">
        {me.members.map((member) => (
          <span key={member.id} className="dot">
            {member.initial}
          </span>
        ))}
      </div>

      <button className="action" onClick={() => invite('join_home')}>
        Invite someone
      </button>
      {isSystemAdmin && (
        <button className="quiet" onClick={() => invite('new_home')}>
          Invite a new home{homes === undefined ? '' : ` (${homes} so far)`}
        </button>
      )}
      {inviteUrl && (
        <>
          <p className="link">{inviteUrl}</p>
          <button className="quiet" onClick={share}>
            {copied ? 'Copied' : 'Share link'}
          </button>
          <p className="note">Works once, for {inviteLife}.</p>
        </>
      )}
      {error && <p className="note">{error}</p>}

      <button className="quiet" onClick={signOut}>
        Sign out
      </button>
    </main>
  );
}
