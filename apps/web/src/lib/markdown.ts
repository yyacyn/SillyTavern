function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function isSafeMediaUrl(url: string): boolean {
  return /^https?:\/\//i.test(url) || url.startsWith('/assets/');
}

function renderMediaTag(url: string, alt = ''): string {
  const cleanUrl = url.trim().replace(/\.gifv(\?.*)?$/i, '.mp4$1');
  if (!isSafeMediaUrl(cleanUrl)) return escapeHtml(url);
  const safeUrl = escapeHtml(cleanUrl);
  const safeAlt = escapeHtml(alt);
  if (/\.(mp4|webm)(\?.*)?$/i.test(cleanUrl)) {
    return `<video src="${safeUrl}" controls playsinline loop class="my-2.5 max-h-96 max-w-full rounded-xl border border-hairline bg-black"></video>`;
  }
  return `<img src="${safeUrl}" alt="${safeAlt}" referrerpolicy="no-referrer" loading="lazy" class="chat-zoomable cursor-zoom-in my-2.5 max-h-96 max-w-full rounded-xl border border-hairline object-contain bg-card" />`;
}

export function renderProse(raw: string): string {
  if (!raw) return '';
  // Strip any inline reasoning/thought blocks (closed or still streaming)
  const stripped = raw
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<think>[\s\S]*$/gi, '')
    .trim();
  if (!stripped) return '';

  // Extract safe HTML <img> / <video> tags and Markdown ![alt](url) before escaping HTML
  const slots: string[] = [];
  const hold = (html: string) => {
    const idx = slots.length;
    slots.push(html);
    return `@@MEDIA_SLOT_${idx}@@`;
  };

  let text = stripped
    // Raw HTML <img ... src="https://...">
    .replace(/<img\b[^>]*?\bsrc=["']([^"']+)["'][^>]*?>/gi, (_, src) =>
      isSafeMediaUrl(src) ? hold(renderMediaTag(src)) : '',
    )
    // Raw HTML <video ... src="https://...">...</video> or <video><source src="..."></video>
    .replace(/<video\b[^>]*?(?:\bsrc=["']([^"']+)["'])?[^>]*>([\s\S]*?)<\/video>/gi, (_, src, inner) => {
      const m = src || /<source\b[^>]*?\bsrc=["']([^"']+)["']/i.exec(inner || '')?.[1];
      return m && isSafeMediaUrl(m) ? hold(renderMediaTag(m)) : '';
    })
    // Markdown image ![alt](url)
    .replace(/!\[([^\]]*)\]\((https?:\/\/[^\s)]+|\/assets\/[^\s)]+)\)/gi, (_, alt, url) =>
      hold(renderMediaTag(url, alt)),
    )
    // Markdown link [label](url)
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/gi, (_, label, url) => {
      const safeLabel = escapeHtml(label);
      const safeUrl = escapeHtml(url);
      return hold(
        `<a href="${safeUrl}" target="_blank" rel="noopener noreferrer" class="text-accent hover:underline">${safeLabel}</a>`,
      );
    })
    // Bare image/video URLs (Imgur, Catbox, Discord CDN, etc.)
    .replace(
      /(^|[\s(])((?:https?:\/\/)[^\s<>)"']+\.(?:png|jpe?g|webp|gif|gifv|mp4|webm)(?:\?[^\s<>)"']*)?)/gi,
      (_, lead, url) => `${lead}${hold(renderMediaTag(url))}`,
    );

  const escaped = escapeHtml(text);
  const paragraphs = escaped.split(/\n{2,}/);
  let html = paragraphs
    .map((p) => {
      const formatted = p
        .replace(/`([^`]+)`/g, '<code class="font-mono text-[12.5px] bg-raised px-1.5 py-0.5 rounded">$1</code>')
        .replace(/\*\*([^*]+)\*\*/g, '<strong class="font-medium text-text">$1</strong>')
        .replace(/\*([^*]+)\*/g, '<span class="text-text-sec">$1</span>')
        .replace(/\n/g, '<br />');
      return `<p class="mb-3 last:mb-0">${formatted}</p>`;
    })
    .join('');

  for (let i = 0; i < slots.length; i++) {
    html = html.replace(`@@MEDIA_SLOT_${i}@@`, slots[i]);
  }
  return html;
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
