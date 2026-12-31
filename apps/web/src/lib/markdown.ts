function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function renderProse(raw: string): string {
  if (!raw) return '';
  const escaped = escapeHtml(raw);
  const paragraphs = escaped.split(/\n{2,}/);
  return paragraphs
    .map((p) => {
      const formatted = p
        .replace(/`([^`]+)`/g, '<code class="font-mono text-[12.5px] bg-raised px-1.5 py-0.5 rounded">$1</code>')
        .replace(/\*\*([^*]+)\*\*/g, '<strong class="font-medium text-text">$1</strong>')
        .replace(/\*([^*]+)\*/g, '<span class="text-text-sec">$1</span>')
        .replace(/\n/g, '<br />');
      return `<p class="mb-3 last:mb-0">${formatted}</p>`;
    })
    .join('');
}

export function assetUrl(relPath: string | null | undefined): string {
  if (!relPath) return '';
  if (relPath.startsWith('http://') || relPath.startsWith('https://') || relPath.startsWith('data:')) {
    return relPath;
  }
  return `/assets/${relPath.split('/').map(encodeURIComponent).join('/')}`;
}

export function formatTime(iso: string): string {
  try {
    return new Date(iso).toLocaleString([], {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}
