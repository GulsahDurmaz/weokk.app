import { useState } from 'react';
import { api, errorMessage } from './api.ts';

/** Creating and sharing an invite link; used by setup and settings. */
export function useInviteLink() {
  const [invite, setInvite] = useState<{ url: string; life: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');

  async function create(kind: 'join_home' | 'new_home') {
    setError('');
    setCopied(false);
    try {
      const { url } = await (kind === 'new_home' ? api.createHomeInvite() : api.createInvite());
      setInvite({ url, life: kind === 'new_home' ? '7 days' : '48 hours' });
    } catch (caught) {
      setError(errorMessage(caught));
    }
  }

  async function share() {
    if (!invite) return;
    try {
      if (navigator.share) {
        await navigator.share({ url: invite.url });
      } else {
        await navigator.clipboard.writeText(invite.url);
        setCopied(true);
      }
    } catch {
      // Share sheet dismissed, or clipboard unavailable: the link stays visible to copy by hand.
    }
  }

  return { invite, copied, error, create, share };
}

export function InviteLink({ link }: { link: ReturnType<typeof useInviteLink> }) {
  return (
    <>
      {link.invite && (
        <div className="invite-link">
          <p className="link">{link.invite.url}</p>
          <button className="pill" onClick={link.share}>
            {link.copied ? 'Copied' : 'Share link'}
          </button>
          <p className="hint">Works once, for {link.invite.life}.</p>
        </div>
      )}
      {link.error && <p className="hint">{link.error}</p>}
    </>
  );
}
