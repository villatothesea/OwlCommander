// Minimal Markdown -> HTML renderer for the user guide subset:
// headings, paragraphs, bold/italic/inline code, fenced code, lists,
// tables, links, images, hr, blockquote. No external deps.
(function () {
  'use strict';

  function esc(s) {
    return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function inline(s) {
    // code first so nothing inside it is formatted
    const codes = [];
    s = s.replace(/`([^`]+)`/g, (_, c) => {
      codes.push(c);
      return '' + (codes.length - 1) + '';
    });
    s = esc(s);
    s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_, alt, src) => {
      return `<img src="${src}" alt="${alt}" loading="lazy">`;
    });
    s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, txt, href) => {
      return `<a href="${href}">${txt}</a>`;
    });
    s = s.replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>');
    s = s.replace(/(^|\W)\*([^*\n]+)\*/g, '$1<i>$2</i>');
    s = s.replace(/\x01(\d+)\x01/g, (_, i) => `<code>${esc(codes[+i])}</code>`);
    return s;
  }

  function table(lines) {
    const rows = lines.map((l) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim()));
    if (rows.length < 2) return null;
    const sep = rows[1].every((c) => /^:?-{2,}:?$/.test(c));
    if (!sep) return null;
    const head = rows[0];
    const body = rows.slice(2);
    let h = '<table><thead><tr>' + head.map((c) => `<th>${inline(c)}</th>`).join('') + '</tr></thead><tbody>';
    for (const r of body) h += '<tr>' + r.map((c) => `<td>${inline(c)}</td>`).join('') + '</tr>';
    return h + '</tbody></table>';
  }

  window.renderMarkdown = function (src) {
    const lines = src.replace(/\r\n/g, '\n').split('\n');
    const out = [];
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];

      if (/^```/.test(line)) {
        const buf = [];
        i++;
        while (i < lines.length && !/^```/.test(lines[i])) buf.push(lines[i++]);
        i++;
        out.push(`<pre class="code-block">${esc(buf.join('\n'))}</pre>`);
        continue;
      }
      if (/^\s*$/.test(line)) { i++; continue; }
      const h = /^(#{1,6})\s+(.*)$/.exec(line);
      if (h) {
        const lvl = h[1].length;
        const text = h[2].trim();
        const id = text.toLowerCase().replace(/<[^>]+>/g, '').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '');
        out.push(`<h${Math.min(lvl + 1, 6)} id="${id}">${inline(text)}</h${Math.min(lvl + 1, 6)}>`);
        i++;
        continue;
      }
      if (/^---+\s*$/.test(line)) { out.push('<hr>'); i++; continue; }
      if (/^>\s?/.test(line)) {
        const buf = [];
        while (i < lines.length && /^>\s?/.test(lines[i])) buf.push(lines[i++].replace(/^>\s?/, ''));
        out.push(`<blockquote>${buf.map(inline).join('<br>')}</blockquote>`);
        continue;
      }
      if (/^\s*[-*]\s+/.test(line)) {
        const items = [];
        while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) items.push(lines[i++].replace(/^\s*[-*]\s+/, ''));
        out.push('<ul>' + items.map((it) => `<li>${inline(it)}</li>`).join('') + '</ul>');
        continue;
      }
      if (/^\s*\d+\.\s+/.test(line)) {
        const items = [];
        while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) items.push(lines[i++].replace(/^\s*\d+\.\s+/, ''));
        out.push('<ol>' + items.map((it) => `<li>${inline(it)}</li>`).join('') + '</ol>');
        continue;
      }
      if (/\|/.test(line) && i + 1 < lines.length && /^\s*\|?[\s:|-]+\|?\s*$/.test(lines[i + 1]) && /-/.test(lines[i + 1])) {
        const buf = [line];
        i++;
        while (i < lines.length && /\|/.test(lines[i]) && /\S/.test(lines[i])) buf.push(lines[i++]);
        const t = table(buf);
        if (t) { out.push(t); continue; }
      }
      // paragraph: gather until blank / block start
      const buf = [];
      while (i < lines.length && /\S/.test(lines[i]) &&
        !/^(#{1,6}\s|```|>|-{3,}\s*$|\s*[-*]\s|\s*\d+\.\s)/.test(lines[i])) {
        buf.push(lines[i++]);
      }
      if (buf.length) out.push(`<p>${buf.map(inline).join(' ')}</p>`);
    }
    return out.join('\n');
  };
})();
