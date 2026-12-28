export const isSafeHttpUrl = (url?: string | null): boolean => {
  if (!url) return false;
  const trimmed = url.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
};

export const isValidGitHubIssueUrl = (url?: string | null): boolean => {
  if (!isSafeHttpUrl(url)) return false;
  try {
    const parsed = new URL(url!.trim());
    return parsed.hostname === 'github.com' && parsed.pathname.includes('/issues/');
  } catch {
    return false;
  }
};
