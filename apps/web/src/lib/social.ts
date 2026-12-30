import { siFacebook, siInstagram, siTelegram, siTiktok, siWhatsapp, siX, siYoutube } from 'simple-icons';
import { api } from './api';
import { useAsync } from './useAsync';

/** Icons and colours come from the Simple Icons package. */
export const PLATFORMS = [
  { id: 'whatsapp', name: 'WhatsApp', icon: siWhatsapp, about: 'Announcements and updates', example: 'https://whatsapp.com/channel/…' },
  { id: 'telegram', name: 'Telegram', icon: siTelegram, about: 'Market updates and community news', example: 'https://t.me/yourname' },
  { id: 'youtube', name: 'YouTube', icon: siYoutube, about: 'Lessons and analysis', example: 'https://youtube.com/@yourname' },
  { id: 'instagram', name: 'Instagram', icon: siInstagram, about: 'Highlights and lessons', example: 'https://instagram.com/yourname' },
  { id: 'x', name: 'X', icon: siX, about: 'Quick market notes', example: 'https://x.com/yourname' },
  { id: 'tiktok', name: 'TikTok', icon: siTiktok, about: 'Short trading lessons', example: 'https://tiktok.com/@yourname' },
  { id: 'facebook', name: 'Facebook', icon: siFacebook, about: 'News and community', example: 'https://facebook.com/yourpage' },
] as const;

export interface SocialLink { platform: string; url: string; handle: string; description: string }

/** Saved accounts in display order. A failed request simply shows none. */
export function useSocialLinks() {
  const s = useAsync(() => api<{ links?: SocialLink[] }>('/social-links'));
  const links = s.status === 'ready' ? s.data?.links ?? [] : [];
  return { loaded: s.status === 'ready', links: PLATFORMS.flatMap((p) => { const link = links.find((l) => l.platform === p.id); return link?.url.startsWith('https://') ? [{ ...p, ...link }] : []; }) };
}
