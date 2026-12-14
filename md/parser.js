(() => {
  'use strict';

  const SAFE_URL_RE = /^(?:https?:|mailto:|#|\.{0,2}\/|\/)/i;
  const SAFE_DATA_IMG_RE = /^data:image\/(?:png|jpeg|jpg|gif|webp|avif|bmp);base64,[a-z0-9+/=\s]+$/i;
  const CALLOUT_LABELS = {
    note: 'Note',
    tip: 'Tip',
    important: 'Important',
    warning: 'Warning',
    caution: 'Caution'
  };
  const CALLOUT_ICONS = {
    note: '<circle cx="8" cy="8" r="6"/><path d="M8 7v4M8 5h.01"/>',
    tip: '<path d="M6 12h4M6.5 14h3M5.5 9.8A4.2 4.2 0 1 1 10.5 9.8c-.4.4-.7 1-.7 1.6H6.2c0-.6-.3-1.2-.7-1.6Z"/>',
    important: '<path d="M8 2.2l6 10.8H2L8 2.2Z"/><path d="M8 6.5v3.2M8 11.4h.01"/>',
    warning: '<path d="M8 2.2l6 10.8H2L8 2.2Z"/><path d="M8 6.5v3.2M8 11.4h.01"/>',
    caution: '<polygon points="5.5,2 10.5,2 14,5.5 14,10.5 10.5,14 5.5,14 2,10.5 2,5.5"/><path d="M8 5.2v3.6M8 10.9h.01"/>'
  };

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function isSafeMdUrl(raw, allowDataImage = false) {
    const trimmed = String(raw || '').trim();
    if (!trimmed || /[\u0000-\u001F]/.test(trimmed)) return false;
    if (allowDataImage && SAFE_DATA_IMG_RE.test(trimmed)) return true;
    if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) {
      return /^(?:https?:|mailto:)/i.test(trimmed);
    }
    return SAFE_URL_RE.test(trimmed) || !trimmed.includes(':');
  }

  function highlightCode(code, lang = '') {
    const l = String(lang || '').trim().toLowerCase();
    if (!l) return escapeHtml(code);
    const isMarkup = /^(?:html?|xml|svg)$/.test(l);
    const isHashComment = /^(?:py|python|sh|bash|zsh|shell|ps1|powershell|pwsh|yml|yaml|toml|rb|ruby|r|dockerfile|makefile)$/.test(l);
    const isCLike = /^(?:js|javascript|mjs|cjs|jsx|ts|typescript|tsx|jsonc?|css|scss|less|[ch]|cpp|cc|cxx|hpp|cs|csharp|java|kt|kotlin|go|golang|rs|rust|swift|php|sql|dart|zig)$/.test(l);
    if (!isMarkup && !isHashComment && !isCLike) return escapeHtml(code);
    const pattern = isMarkup
      ? /(<!--[\s\S]*?-->|<\/?[a-zA-Z][\w:-]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\b\d+(?:\.\d+)?\b)/g
      : isHashComment
        ? /(#.*$|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\b(?:0x[\da-fA-F]+|\d+(?:\.\d+)?)\b|\b(?:def|class|if|elif|else|for|while|in|not|and|or|is|return|import|from|as|with|try|except|finally|raise|pass|break|continue|yield|lambda|async|await|True|False|None|true|false|null|function|local|export|echo|fi|then|do|done)\b)/gm
        : /(\/\/.*$|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"(?=\s*:)|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\b(?:0x[\da-fA-F]+|\d+(?:\.\d+)?)\b|\b(?:const|let|var|function|return|if|else|for|while|switch|case|break|continue|class|extends|import|from|export|default|async|await|try|catch|finally|throw|new|typeof|instanceof|in|of|true|false|null|undefined|void|pub|fn|struct|enum|impl|match|mut|type|interface|SELECT|FROM|WHERE|INSERT|INTO|VALUES|UPDATE|SET|DELETE|CREATE|TABLE|JOIN|ON|AND|OR|NOT|NULL)\b)/gm;

    let out = '';
    let last = 0;
    let m;
    while ((m = pattern.exec(code)) !== null) {
      if (m.index > last) out += escapeHtml(code.slice(last, m.index));
      const tok = m[0];
      let cls = 'tok-kw';
      if (tok.startsWith('//') || tok.startsWith('/*') || tok.startsWith('<!--') || (isHashComment && tok.startsWith('#'))) {
        cls = 'tok-com';
      } else if (tok.startsWith('<')) {
        cls = 'tok-tag';
      } else if (tok.startsWith('"') || tok.startsWith("'") || tok.startsWith('`')) {
        const rest = code.slice(m.index + tok.length);
        cls = (!isMarkup && !isHashComment && tok.startsWith('"') && /^\s*:/.test(rest)) ? 'tok-key' : 'tok-str';
      } else if (/^\d/.test(tok)) {
        cls = 'tok-num';
      }
      out += `<span class="${cls}">${escapeHtml(tok)}</span>`;
      last = m.index + tok.length;
    }
    if (last < code.length) out += escapeHtml(code.slice(last));
    return out;
  }

  function renderInline(raw) {
    let text = String(raw || '').replace(/\x00/g, '');
    const tokens = [];
    const stash = (html) => {
      const idx = tokens.length;
      tokens.push(html);
      return `\x00T${idx}\x00`;
    };

    // 1. Inline code spans (supports `...` and ``...``)
    text = text.replace(/(`+)([^`]+?)\1/g, (_, _ticks, code) => stash(`<code>${escapeHtml(code.trim())}</code>`));

    // 2. Backslash escapes
    text = text.replace(/\\([\\`*_{}[\]()#+\-.!~=|<>])/g, (_, ch) => stash(escapeHtml(ch)));

    // 3. Safe inline HTML tags (<kbd>, <br>)
    text = text.replace(/<kbd>([\s\S]*?)<\/kbd>/gi, (_, inner) => stash(`<kbd>${escapeHtml(inner)}</kbd>`));
    text = text.replace(/<br\s*\/?>/gi, () => stash('<br>'));

    // 4. Images ![alt](url) and Links [label](url)
    text = text.replace(/!\[([^\]]*)\]\(([^)\s]+(?:\s+"[^"]*")?)\)/g, (full, alt, dest) => {
      const url = dest.replace(/\s+"[^"]*"$/, '').trim();
      if (!isSafeMdUrl(url, true)) return full;
      return stash(`<img class="md-img" src="${escapeHtml(url)}" alt="${escapeHtml(alt)}" loading="lazy">`);
    });

    text = text.replace(/\[([^\]]+)\]\(([^)\s]+(?:\s+"[^"]*")?)\)/g, (full, label, dest) => {
      const url = dest.replace(/\s+"[^"]*"$/, '').trim();
      if (!isSafeMdUrl(url, false)) return escapeHtml(label);
      const ext = /^(?:https?:|mailto:)/i.test(url) ? ' target="_blank" rel="noopener noreferrer"' : '';
      return stash(`<a href="${escapeHtml(url)}"${ext}>${formatInlineText(label, stash)}</a>`);
    });

    // 5. Bare autolinks
    text = text.replace(/(^|[\s(>])(https?:\/\/[^\s<>"'`\x00]+)/g, (full, lead, rawUrl) => {
      let url = rawUrl;
      let trail = '';
      while (/[.,;:!?)]$/.test(url)) {
        if (url.endsWith(')') && (url.match(/\(/g) || []).length >= (url.match(/\)/g) || []).length) break;
        trail = url.slice(-1) + trail;
        url = url.slice(0, -1);
      }
      if (!isSafeMdUrl(url, false)) return full;
      return `${lead}${stash(`<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(url)}</a>`)}${trail}`;
    });

    text = formatInlineText(text, stash);
    for (let pass = 0; pass < 5 && /\x00T\d+\x00/.test(text); pass++) {
      text = text.replace(/\x00T(\d+)\x00/g, (_, idx) => tokens[Number(idx)] ?? '');
    }
    return text;
  }

  function formatInlineText(str, stash) {
    let out = escapeHtml(str);
    out = out.replace(/(^|[^=])==([^=\n]+?)==(?!=)/g, '$1<mark class="md-hi">$2</mark>');
    out = out.replace(/~~([^~\n]+?)~~/g, '<del>$1</del>');
    out = out.replace(/\*\*([^*\n]+?)\*\*/g, '<strong>$1</strong>');
    out = out.replace(/(^|[^\w])__([^_\n]+?)__(?=[^\w]|$)/g, '$1<strong>$2</strong>');
    out = out.replace(/\*([^*\n]+?)\*/g, '<em>$1</em>');
    out = out.replace(/(^|[^\w])_([^_\n]+?)_(?=[^\w]|$)/g, '$1<em>$2</em>');
    return out;
  }

  function stripInlineForText(raw) {
    return String(raw || '')
      .replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .replace(/`([^`]+)`/g, '$1')
      .replace(/[*_~=<>\\]/g, '')
      .trim();
  }

  function slugify(text, counts) {
    const base = stripInlineForText(text)
      .toLowerCase()
      .replace(/[^\w\s-]/g, '')
      .trim()
      .replace(/\s+/g, '-') || 'section';
    const seen = counts.get(base) || 0;
    counts.set(base, seen + 1);
    return seen === 0 ? base : `${base}-${seen + 1}`;
  }

  function parseTableCells(line) {
    let s = line.trim();
    if (s.startsWith('|')) s = s.slice(1);
    if (s.endsWith('|')) s = s.slice(0, -1);
    const cells = [];
    let cur = '';
    let inCode = false;
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (ch === '\\' && s[i + 1] === '|') {
        cur += '|';
        i++;
      } else if (ch === '`') {
        inCode = !inCode;
        cur += ch;
      } else if (ch === '|' && !inCode) {
        cells.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    cells.push(cur.trim());
    return cells;
  }

  function isTableDivider(line) {
    return /^\s*\|?(?:\s*:?-+:?\s*\|)+\s*(?::?-+:?\s*)?\|?\s*$/.test(line) && line.includes('-');
  }

  function isFenceStart(line) {
    const m = line.match(/^\s*(`{3,}|~{3,})(.*)$/);
    if (!m) return null;
    const fence = m[1];
    const info = m[2].trim();
    if (fence[0] === '`' && info.includes('`')) return null;
    return { char: fence[0], len: fence.length, lang: info.split(/\s+/)[0] || '' };
  }

  function matchListLine(line) {
    const task = line.match(/^(\s*)(?:([-*+])|(\d+)\.)\s+\[([ xX\/~-])\](?:\s+(.*)|$)/);
    if (task) {
      return {
        indent: task[1].replace(/\t/g, '  ').length,
        ordered: Boolean(task[3]),
        isTask: true,
        mark: task[4],
        body: task[5] || ''
      };
    }
    const bare = line.match(/^(\s*)\[([ xX\/])\](?:\s+(.*)|$)/);
    if (bare) {
      return {
        indent: bare[1].replace(/\t/g, '  ').length,
        ordered: false,
        isTask: true,
        bare: true,
        mark: bare[2],
        body: bare[3] || ''
      };
    }
    const bullet = line.match(/^(\s*)(?:([-*+])|(\d+)\.)\s+(.*)$/);
    if (bullet) {
      return {
        indent: bullet[1].replace(/\t/g, '  ').length,
        ordered: Boolean(bullet[3]),
        isTask: false,
        body: bullet[4] || ''
      };
    }
    return null;
  }

  function isBlockBoundary(line, nextLine) {
    if (!line.trim()) return true;
    if (/^\s*#{1,6}\s+/.test(line)) return true;
    if (isFenceStart(line)) return true;
    if (/^\s*>\s?/.test(line)) return true;
    if (/^\s*(?:[-*_])(?:\s*[-*_]){2,}\s*$/.test(line)) return true;
    if (matchListLine(line)) return true;
    if (/^\s*<\/?(?:details|summary)(?:\s+open)?\s*>.*$/i.test(line)) return true;
    if (line.includes('|') && nextLine !== undefined && isTableDivider(nextLine)) return true;
    return false;
  }

  function parseFrontmatter(lines) {
    if (!lines.length || lines[0].trim() !== '---') return { entries: null, startIndex: 0 };
    let endIdx = -1;
    for (let i = 1; i < lines.length; i++) {
      if (lines[i].trim() === '---' || lines[i].trim() === '...') {
        endIdx = i;
        break;
      }
      if (/^#{1,6}\s+/.test(lines[i])) return { entries: null, startIndex: 0 };
    }
    if (endIdx <= 1) return { entries: null, startIndex: 0 };
    const entries = [];
    for (let i = 1; i < endIdx; i++) {
      const trimmed = lines[i].trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const kv = trimmed.match(/^([A-Za-z0-9_.-]+)\s*:\s*(.*)$/);
      if (kv) {
        entries.push({ key: kv[1], value: kv[2].replace(/^["']|["']$/g, '') });
      } else if (trimmed.startsWith('- ') && entries.length) {
        const last = entries[entries.length - 1];
        last.value = last.value ? `${last.value}, ${trimmed.slice(2)}` : trimmed.slice(2);
      } else {
        return { entries: null, startIndex: 0 };
      }
    }
    if (!entries.length) return { entries: null, startIndex: 0 };
    return { entries, startIndex: endIdx + 1 };
  }

  function parse(rawText) {
    const rawLines = String(rawText ?? '').split(/\r\n|\n|\r/);
    const { entries: frontmatterEntries, startIndex } = parseFrontmatter(rawLines);
    const lineObjs = rawLines.slice(startIndex).map((text, idx) => ({ text, line: startIndex + idx }));

    const headings = [];
    const tasks = [];
    const slugCounts = new Map();
    const ctx = {
      headings,
      tasks,
      slugCounts,
      currentSectionId: ''
    };

    let html = '';
    if (frontmatterEntries) {
      const chips = frontmatterEntries
        .map((e) => `<div class="md-fm-item"><span class="md-fm-k">${escapeHtml(e.key)}</span><span class="md-fm-v">${escapeHtml(e.value)}</span></div>`)
        .join('');
      html += `<details class="md-frontmatter"><summary>Frontmatter · ${frontmatterEntries.length}</summary><div class="md-fm-grid">${chips}</div></details>`;
    }

    html += renderBlockList(lineObjs, ctx);
    return {
      html,
      headings,
      tasks,
      frontmatter: frontmatterEntries || []
    };
  }

  function renderBlockList(lineObjs, ctx) {
    const parts = [];
    let i = 0;

    while (i < lineObjs.length) {
      const { text: line, line: lineIdx } = lineObjs[i];

      if (!line.trim()) {
        i++;
        continue;
      }

      // Safe <details> / <summary> blocks
      const detOpen = line.match(/^\s*<details(\s+open)?\s*>\s*$/i);
      if (detOpen) {
        parts.push(`<details class="md-details"${detOpen[1] ? ' open' : ''} data-md-line="${lineIdx}">`);
        i++;
        continue;
      }
      if (/^\s*<\/details>\s*$/i.test(line)) {
        parts.push('</details>');
        i++;
        continue;
      }
      const sumMatch = line.match(/^\s*<summary>([\s\S]*?)<\/summary>\s*$/i);
      if (sumMatch) {
        parts.push(`<summary>${renderInline(sumMatch[1])}</summary>`);
        i++;
        continue;
      }

      // Fenced code blocks
      const fence = isFenceStart(line);
      if (fence) {
        const codeLines = [];
        let j = i + 1;
        while (j < lineObjs.length) {
          const closeRe = new RegExp(`^\\s*${fence.char}{${fence.len},}\\s*$`);
          if (closeRe.test(lineObjs[j].text)) {
            j++;
            break;
          }
          codeLines.push(lineObjs[j].text);
          j++;
        }
        const rawCode = codeLines.join('\n');
        const langLabel = fence.lang ? escapeHtml(fence.lang) : 'code';
        parts.push(
          `<div class="md-code-wrap" data-md-line="${lineIdx}">` +
            `<div class="md-code-head"><span class="md-code-lang">${langLabel}</span>` +
            `<button type="button" class="md-code-copy" data-md-copy-code aria-label="Copy code">Copy</button></div>` +
            `<pre><code>${highlightCode(rawCode, fence.lang)}</code></pre></div>`
        );
        i = j;
        continue;
      }

      // Headings
      const hMatch = line.match(/^\s*(#{1,6})\s+(.+?)(?:\s+#+)?\s*$/);
      if (hMatch) {
        const level = hMatch[1].length;
        const rawHeading = hMatch[2];
        const id = slugify(rawHeading, ctx.slugCounts);
        const plainText = stripInlineForText(rawHeading);
        ctx.currentSectionId = id;
        ctx.headings.push({ level, text: plainText, id, line: lineIdx });
        parts.push(
          `<h${level} id="${id}" class="md-h md-h${level}" data-md-line="${lineIdx}">` +
            `<a class="md-anchor" href="#${id}" aria-hidden="true">#</a>` +
            `<span class="md-h-text">${renderInline(rawHeading)}</span>` +
          `</h${level}>`
        );
        i++;
        continue;
      }

      // Horizontal rule
      if (/^\s*(?:[-*_])(?:\s*[-*_]){2,}\s*$/.test(line)) {
        parts.push(`<hr data-md-line="${lineIdx}">`);
        i++;
        continue;
      }

      // Blockquotes & GitHub Callouts
      if (/^\s*>\s?/.test(line)) {
        const quoteLines = [];
        let j = i;
        while (j < lineObjs.length && (/^\s*>\s?/.test(lineObjs[j].text) || (lineObjs[j].text.trim() && !isBlockBoundary(lineObjs[j].text, lineObjs[j + 1]?.text)))) {
          if (!/^\s*>\s?/.test(lineObjs[j].text)) break;
          quoteLines.push({
            text: lineObjs[j].text.replace(/^\s*>\s?/, ''),
            line: lineObjs[j].line
          });
          j++;
        }
        const calloutMatch = quoteLines[0]?.text.match(/^\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*(.*)$/i);
        if (calloutMatch) {
          const type = calloutMatch[1].toLowerCase();
          const restFirst = calloutMatch[2] ? [{ text: calloutMatch[2], line: quoteLines[0].line }] : [];
          const innerHtml = renderBlockList([...restFirst, ...quoteLines.slice(1)], ctx);
          parts.push(
            `<div class="md-callout md-callout-${type}" data-md-line="${lineIdx}">` +
              `<div class="md-callout-title"><svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${CALLOUT_ICONS[type]}</svg>` +
              `<span>${CALLOUT_LABELS[type]}</span></div>` +
              `<div class="md-callout-body">${innerHtml}</div>` +
            `</div>`
          );
        } else {
          parts.push(`<blockquote data-md-line="${lineIdx}">${renderBlockList(quoteLines, ctx)}</blockquote>`);
        }
        i = j;
        continue;
      }

      // GFM Table
      if (line.includes('|') && i + 1 < lineObjs.length && isTableDivider(lineObjs[i + 1].text)) {
        const headers = parseTableCells(line);
        const aligns = parseTableCells(lineObjs[i + 1].text).map((c) => {
          const left = c.startsWith(':');
          const right = c.endsWith(':');
          if (left && right) return 'center';
          if (right) return 'right';
          if (left) return 'left';
          return '';
        });
        let j = i + 2;
        const rows = [];
        while (j < lineObjs.length && lineObjs[j].text.trim() && lineObjs[j].text.includes('|') && !isFenceStart(lineObjs[j].text)) {
          rows.push(parseTableCells(lineObjs[j].text));
          j++;
        }
        const ths = headers
          .map((h, idx) => `<th${aligns[idx] ? ` style="text-align:${aligns[idx]}"` : ''}>${renderInline(h)}</th>`)
          .join('');
        const trs = rows
          .map((r) => {
            const tds = headers
              .map((_, idx) => `<td${aligns[idx] ? ` style="text-align:${aligns[idx]}"` : ''}>${renderInline(r[idx] || '')}</td>`)
              .join('');
            return `<tr>${tds}</tr>`;
          })
          .join('');
        parts.push(`<div class="md-table-wrap" data-md-line="${lineIdx}"><table class="md-table"><thead><tr>${ths}</tr></thead><tbody>${trs}</tbody></table></div>`);
        i = j;
        continue;
      }

      // Lists & Interactive Checklists
      const listFirst = matchListLine(line);
      if (listFirst) {
        const items = [];
        let j = i;
        while (j < lineObjs.length) {
          const item = matchListLine(lineObjs[j].text);
          if (!item) break;
          items.push({ ...item, line: lineObjs[j].line });
          j++;
        }
        parts.push(renderNestedList(items, ctx));
        i = j;
        continue;
      }

      // Paragraph
      const pLines = [];
      let j = i;
      while (j < lineObjs.length && lineObjs[j].text.trim() && !isBlockBoundary(lineObjs[j].text, lineObjs[j + 1]?.text)) {
        pLines.push(renderInline(lineObjs[j].text.replace(/\s{2,}$/, '')));
        j++;
      }
      if (pLines.length) {
        parts.push(`<p data-md-line="${lineIdx}">${pLines.join('<br>')}</p>`);
      }
      i = Math.max(j, i + 1);
    }

    return parts.join('');
  }

  function renderNestedList(items, ctx) {
    const stack = [];
    const out = [];

    const openList = (item) => {
      const tag = item.ordered ? 'ol' : 'ul';
      const cls = `md-list${item.isTask ? ' md-task-list' : ''}${item.bare ? ' is-bare' : ''}`;
      out.push(`<${tag} class="${cls}">`);
      stack.push({ tag, indent: item.indent, hasOpenLi: false });
    };

    const closeTop = () => {
      const top = stack.pop();
      if (!top) return;
      if (top.hasOpenLi) out.push('</li>');
      out.push(`</${top.tag}>`);
    };

    items.forEach((item) => {
      if (!stack.length) {
        openList(item);
      } else {
        while (stack.length > 1 && item.indent < stack[stack.length - 1].indent) {
          closeTop();
        }
        const top = stack[stack.length - 1];
        if (item.indent > top.indent) {
          openList(item);
        } else {
          if (top.hasOpenLi) {
            out.push('</li>');
            top.hasOpenLi = false;
          }
          if (item.ordered !== (top.tag === 'ol')) {
            closeTop();
            openList(item);
          }
        }
      }

      const cur = stack[stack.length - 1];
      if (item.isTask) {
        const state = (item.mark === 'x' || item.mark === 'X') ? 'done' : item.mark === '/' ? 'doing' : 'todo';
        ctx.tasks.push({ line: item.line, state, sectionId: ctx.currentSectionId });
        out.push(
          `<li class="md-task is-${state}" data-md-line="${item.line}" data-md-state="${state}">` +
            `<input class="md-task-cb" type="checkbox"${state === 'done' ? ' checked' : ''} aria-label="Toggle task">` +
            `<span class="md-task-body">${renderInline(item.body)}</span>` +
            `<button type="button" class="md-doing-btn${state === 'doing' ? ' is-on' : ''}" data-md-doing aria-pressed="${state === 'doing' ? 'true' : 'false'}" title="Toggle Doing ([/])">Doing</button>`
        );
      } else {
        out.push(`<li data-md-line="${item.line}">${renderInline(item.body)}`);
      }
      cur.hasOpenLi = true;
    });

    while (stack.length) closeTop();
    return out.join('');
  }

  function patchTaskLine(rawText, lineIndex, nextState) {
    const parts = String(rawText ?? '').split(/(\r\n|\n|\r)/);
    const tokenIdx = lineIndex * 2;
    if (tokenIdx < 0 || tokenIdx >= parts.length) return rawText;
    const mark = nextState === 'done' ? 'x' : nextState === 'doing' ? '/' : ' ';
    parts[tokenIdx] = parts[tokenIdx].replace(
      /^((?:\s*>\s*)*\s*(?:(?:[-*+]|\d+\.)\s+)?)\[[ xX\/~-]\]/,
      `$1[${mark}]`
    );
    return parts.join('');
  }

  function normalizeBareChecklistsForMd(text) {
    return String(text ?? '')
      .split(/(\r\n|\n|\r)/)
      .map((part, idx) => (idx % 2 === 0 ? part.replace(/^(\s*)(\[[ xX\/]\](?:\s+|$))/, '$1- $2') : part))
      .join('');
  }

  window.SlateMarkdown = {
    parse,
    patchTaskLine,
    normalizeBareChecklistsForMd,
    escapeHtml
  };
})();
