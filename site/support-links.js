function escapeHtml(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function getValidSupportLinks(supportLinks) {
  if (!Array.isArray(supportLinks)) return [];

  return supportLinks.reduce((links, link) => {
    if (!link || typeof link.label !== 'string' || typeof link.url !== 'string') return links;

    const label = link.label.trim();
    try {
      const url = new URL(link.url);
      if (label && ['http:', 'https:'].includes(url.protocol)) {
        links.push({ label, url: url.href });
      }
    } catch {
      // Invalid persisted data should not make the containing page fail.
    }
    return links;
  }, []);
}

export function renderSupportLinks(supportLinks, options = {}) {
  const links = getValidSupportLinks(supportLinks);
  if (!links.length) return '';

  const inlineClass = options.inline ? ' support-links-inline' : '';
  return `
    <span class="support-links${inlineClass}">
      ${links.map(link => `
        <a class="support-link" href="${escapeHtml(link.url)}" target="_blank" rel="noopener noreferrer" title="${escapeHtml(link.label)}">${escapeHtml(link.label)}</a>
      `).join('')}
    </span>
  `;
}
