// Keep the invite out of request logs. Opening it only previews a pool.
export function joinInviteUrl(code: string, origin = window.location.origin): string {
  return new URL('/#join=' + encodeURIComponent(code.trim().toUpperCase()), origin).href;
}

export function parseJoinCode(input: string, origin = window.location.origin): string | null {
  const value = input.trim();
  const codePattern = /^[A-Z0-9_-]{4,64}$/i;
  if (codePattern.test(value)) return value.toUpperCase();

  try {
    const url = new URL(value);
    if (url.origin !== origin || url.pathname !== '/' || url.username || url.password) return null;
    const code = new URLSearchParams(url.hash.slice(1)).get('join');
    return code && codePattern.test(code) ? code.toUpperCase() : null;
  } catch {
    return null;
  }
}

export async function sharePoolInvite(name: string, code: string): Promise<'shared' | 'copied' | 'cancelled'> {
  const url = joinInviteUrl(code);
  const data = {
    title: 'Join ' + name,
    text: 'Join my pool “' + name + '” on Shane’s Retirement Fund. Invite code: ' + code,
    url,
  };
  if (navigator.share && (!navigator.canShare || navigator.canShare(data))) {
    try {
      await navigator.share(data);
      return 'shared';
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') return 'cancelled';
    }
  }
  await navigator.clipboard.writeText(url);
  return 'copied';
}
