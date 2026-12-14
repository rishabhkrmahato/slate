(() => {
  'use strict';

  const ORDERED_PREFIX_RE = /^(\d{1,3})\.([ \u00a0])/;
  let lastListEnterAt = 0;
  let ctx = null;

  function init(appCtx) {
    ctx = appCtx;
  }

  function createChecklistRow(trailingNodes = []) {
    const row = document.createElement('div');
    row.className = 'slate-check';
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.setAttribute('contenteditable', 'false');
    row.appendChild(cb);

    if (trailingNodes.length) {
      trailingNodes.forEach((n) => row.appendChild(n));
    } else {
      row.appendChild(document.createElement('br'));
    }
    return row;
  }

  function setCaretInChecklist(row, offset = 0) {
    const sel = window.getSelection();
    const r = document.createRange();
    const textNode = Array.from(row.childNodes).find((n) => n.nodeType === Node.TEXT_NODE);
    if (textNode) {
      r.setStart(textNode, Math.min(offset, textNode.nodeValue.length));
    } else {
      const cb = row.querySelector('input[type="checkbox"]');
      r.setStartAfter(cb);
    }
    r.collapse(true);
    sel.removeAllRanges();
    sel.addRange(r);
    ctx.state.savedRange = r.cloneRange();
  }

  function getChecklistTextLength(row) {
    let text = '';
    row.childNodes.forEach((n) => {
      if (n.nodeType === Node.TEXT_NODE) text += n.nodeValue;
      else if (n.nodeType === Node.ELEMENT_NODE && n.tagName !== 'INPUT' && n.tagName !== 'BR') {
        text += n.textContent;
      }
    });
    return text.replace(/\u200B/g, '').trim().length;
  }

  function tryInlineMarkdownTrigger() {
    const editor = ctx.els.editor;
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount || !sel.isCollapsed) return;

    const range = sel.getRangeAt(0);
    if (!ctx.editor.isRangeInsideEditor(range)) return;
    if (range.startContainer.nodeType !== Node.TEXT_NODE) return;

    const textNode = range.startContainer;
    if (textNode.parentElement?.closest('.slate-check, .media-card')) return;

    const block = ctx.editor.topLevelBlockForNode(textNode);
    const beforeRange = document.createRange();
    if (block) {
      beforeRange.setStart(block, 0);
    } else if (
      !textNode.previousSibling ||
      textNode.previousSibling.tagName === 'BR' ||
      (textNode.previousSibling.nodeType === Node.ELEMENT_NODE &&
        ['DIV', 'P'].includes(textNode.previousSibling.tagName))
    ) {
      beforeRange.setStart(textNode, 0);
    } else {
      beforeRange.setStart(editor, 0);
    }
    beforeRange.setEnd(textNode, range.startOffset);

    const beforeText = beforeRange.toString().replace(/\u00a0/g, ' ');
    const lineStartText = beforeText.includes('\n')
      ? beforeText.slice(beforeText.lastIndexOf('\n') + 1)
      : beforeText;

    const normText = textNode.nodeValue.replace(/\u00a0/g, ' ');

    if (lineStartText.startsWith('[] ') && normText.startsWith('[] ') && !beforeText.includes('\n')) {
      ctx.editor.pushHistorySnapshot({ immediate: true });
      const rest = textNode.nodeValue.slice(3);
      const caretOffset = Math.max(0, range.startOffset - 3);
      if (block && (block.tagName === 'DIV' || block.tagName === 'P') && textNode === block.firstChild) {
        const trailing = [];
        let node = textNode.nextSibling;
        while (node) {
          const next = node.nextSibling;
          trailing.push(node);
          node = next;
        }
        if (rest) trailing.unshift(document.createTextNode(rest));
        const row = createChecklistRow(trailing);
        block.replaceWith(row);
        setCaretInChecklist(row, caretOffset);
      } else if (!block) {
        const row = createChecklistRow(rest ? [document.createTextNode(rest)] : []);
        textNode.replaceWith(row);
        setCaretInChecklist(row, caretOffset);
      }
      ctx.editor.pushHistorySnapshot({ immediate: true });
    } else if (lineStartText.startsWith('- ') && normText.startsWith('- ') && !beforeText.includes('\n')) {
      if (!block || textNode === block.firstChild) {
        ctx.editor.pushHistorySnapshot({ immediate: true });
        const caretOffset = range.startOffset;
        textNode.nodeValue = '• ' + textNode.nodeValue.slice(2);
        const r = document.createRange();
        r.setStart(textNode, Math.min(caretOffset, textNode.nodeValue.length));
        r.collapse(true);
        sel.removeAllRanges();
        sel.addRange(r);
        ctx.state.savedRange = r.cloneRange();
        ctx.editor.pushHistorySnapshot({ immediate: true });
      }
    }
  }

  function handleChecklistEnter(e, range, checkRow) {
    e.preventDefault();
    lastListEnterAt = performance.now();
    ctx.editor.pushHistorySnapshot({ immediate: true });

    if (getChecklistTextLength(checkRow) === 0) {
      const plainLine = ctx.editor.makeEmptyLine();
      checkRow.replaceWith(plainLine);
      ctx.editor.setCaretInside(plainLine, false);
    } else {
      const tailRange = document.createRange();
      tailRange.setStart(range.endContainer, range.endOffset);
      tailRange.setEnd(checkRow, checkRow.childNodes.length);
      const tailFrag = tailRange.extractContents();
      const cleanNodes = Array.from(tailFrag.childNodes).filter((n) => {
        if (n.nodeType === Node.ELEMENT_NODE && n.tagName === 'INPUT') return false;
        if (n.nodeType === Node.ELEMENT_NODE && n.tagName === 'BR') return false;
        if (n.nodeType === Node.TEXT_NODE && n.nodeValue === '') return false;
        return true;
      });
      if (getChecklistTextLength(checkRow) === 0) {
        checkRow.appendChild(document.createElement('br'));
      }
      const nextRow = createChecklistRow(cleanNodes);
      checkRow.parentNode.insertBefore(nextRow, checkRow.nextSibling);
      setCaretInChecklist(nextRow, 0);
    }
    ctx.updateStats();
    ctx.scheduleSave();
    syncQuickFormatState();
    ctx.editor.pushHistorySnapshot({ immediate: true });
  }

  function handleChecklistBackspace(e, range, checkRow) {
    const cb = checkRow.querySelector('input[type="checkbox"]');
    let atStart = false;
    if (range.startContainer === checkRow && range.startOffset <= 1) {
      atStart = true;
    } else if (cb) {
      const before = document.createRange();
      before.setStartAfter(cb);
      before.setEnd(range.startContainer, range.startOffset);
      atStart = before.toString().length === 0;
    }
    if (atStart) {
      e.preventDefault();
      ctx.editor.pushHistorySnapshot({ immediate: true });
      const div = document.createElement('div');
      Array.from(checkRow.childNodes).forEach((n) => {
        if (n !== cb) div.appendChild(n);
      });
      if (!div.firstChild) div.appendChild(document.createElement('br'));
      checkRow.replaceWith(div);
      ctx.editor.setCaretInside(div, false);
      ctx.updateStats();
      ctx.scheduleSave();
      syncQuickFormatState();
      ctx.editor.pushHistorySnapshot({ immediate: true });
    }
  }

  function getActiveCheckRow(range) {
    if (!range || !ctx.editor.isRangeInsideEditor(range)) return null;
    const node = range.startContainer.nodeType === Node.ELEMENT_NODE
      ? range.startContainer
      : range.startContainer.parentElement;
    return node?.closest('.slate-check') || null;
  }

  function isInlineEditorNode(n) {
    return Boolean(n && !(
      n.nodeType === Node.ELEMENT_NODE &&
      (n.tagName === 'DIV' || n.tagName === 'P' || n.tagName === 'BR' || n.classList.contains('media-card'))
    ));
  }

  function peekLeadingTextNode(firstNode) {
    let cur = firstNode;
    while (cur && cur.nodeType === Node.TEXT_NODE && cur.nodeValue === '') {
      cur = cur.nextSibling;
    }
    return cur && cur.nodeType === Node.TEXT_NODE ? cur : null;
  }

  function findLeadingLineInfo(range) {
    const editor = ctx.els.editor;
    if (!range || !ctx.editor.isRangeInsideEditor(range)) return null;
    const block = ctx.editor.topLevelBlockForNode(range.startContainer);
    if (block) {
      if (block.classList.contains('slate-check') || block.classList.contains('media-card')) {
        return null;
      }
      const lead = peekLeadingTextNode(block.firstChild);
      return lead ? { kind: 'block', block, textNode: lead } : null;
    }

    let anchor = range.startContainer;
    if (anchor === editor) {
      const idx = range.startOffset;
      const atIdx = editor.childNodes[idx] || null;
      const beforeIdx = idx > 0 ? editor.childNodes[idx - 1] : null;
      anchor = isInlineEditorNode(atIdx) ? atIdx : (isInlineEditorNode(beforeIdx) ? beforeIdx : null);
    } else {
      while (anchor && anchor.parentNode !== editor) {
        anchor = anchor.parentNode;
      }
    }
    if (!isInlineEditorNode(anchor)) return null;

    let firstInline = anchor;
    while (firstInline.previousSibling && isInlineEditorNode(firstInline.previousSibling)) {
      firstInline = firstInline.previousSibling;
    }
    const lead = peekLeadingTextNode(firstInline);
    return lead ? { kind: 'inline', block: null, textNode: lead } : null;
  }

  function getActiveBulletLine(range) {
    const info = findLeadingLineInfo(range);
    if (!info || !/^•[ \u00a0]/.test(info.textNode.nodeValue)) return null;
    return info;
  }

  function getActiveNumberedLine(range) {
    const info = findLeadingLineInfo(range);
    if (!info) return null;
    const m = info.textNode.nodeValue.match(ORDERED_PREFIX_RE);
    if (!m) return null;
    return {
      kind: info.kind,
      block: info.block,
      textNode: info.textNode,
      num: parseInt(m[1], 10),
      prefixLen: m[0].length
    };
  }

  function getSyncRange() {
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0) {
      const r = sel.getRangeAt(0);
      if (ctx.editor.isRangeInsideEditor(r)) return r;
    }
    if (ctx.state.savedRange && ctx.editor.isRangeInsideEditor(ctx.state.savedRange)) {
      return ctx.state.savedRange;
    }
    return null;
  }

  function syncQuickFormatState() {
    const range = getSyncRange();
    const isCheck = Boolean(range && getActiveCheckRow(range));
    const isBullet = Boolean(range && !isCheck && getActiveBulletLine(range));
    if (ctx.els.btnChecklist) {
      ctx.els.btnChecklist.classList.toggle('is-active', isCheck);
      ctx.els.btnChecklist.setAttribute('aria-pressed', isCheck ? 'true' : 'false');
    }
    if (ctx.els.btnBullet) {
      ctx.els.btnBullet.classList.toggle('is-active', isBullet);
      ctx.els.btnBullet.setAttribute('aria-pressed', isBullet ? 'true' : 'false');
    }
  }

  function setCaretAtEndOfLine(el) {
    const children = Array.from(el.childNodes).filter(
      (n) => !(n.nodeType === Node.ELEMENT_NODE && (n.tagName === 'BR' || n.tagName === 'INPUT'))
    );
    if (!children.length) {
      const cb = el.querySelector(':scope > input[type="checkbox"]');
      if (cb) {
        ctx.editor.setCaretAfter(cb);
      } else {
        ctx.editor.setCaretInside(el, false);
      }
      return;
    }
    const last = children[children.length - 1];
    if (last.nodeType === Node.TEXT_NODE) {
      ctx.editor.setCaretInside(last, true);
    } else {
      ctx.editor.setCaretAfter(last);
    }
  }

  function ensureActiveLineTarget(range) {
    const editor = ctx.els.editor;
    if (ctx.editor.isEffectivelyEmptyEditor()) {
      return { emptyEditor: true };
    }

    const directBlock = ctx.editor.topLevelBlockForNode(range.startContainer);
    if (directBlock) {
      if (directBlock.classList.contains('media-card')) {
        return { card: directBlock };
      }
      return { block: directBlock };
    }

    let anchor = range.startContainer;
    if (anchor === editor) {
      const idx = range.startOffset;
      const atIdx = editor.childNodes[idx] || null;
      const beforeIdx = idx > 0 ? editor.childNodes[idx - 1] : null;
      if (isInlineEditorNode(atIdx)) {
        anchor = atIdx;
      } else if (isInlineEditorNode(beforeIdx)) {
        anchor = beforeIdx;
      } else {
        const line = ctx.editor.makeEmptyLine();
        const ref = atIdx && atIdx.tagName === 'BR' ? atIdx.nextSibling : atIdx;
        editor.insertBefore(line, ref);
        if (atIdx && atIdx.tagName === 'BR') {
          atIdx.remove();
        } else if (beforeIdx && beforeIdx.tagName === 'BR' && !beforeIdx.previousSibling) {
          beforeIdx.remove();
        }
        return { block: line };
      }
    } else {
      while (anchor && anchor.parentNode !== editor) {
        anchor = anchor.parentNode;
      }
    }

    if (!anchor || !isInlineEditorNode(anchor)) {
      const line = ctx.editor.makeEmptyLine();
      editor.appendChild(line);
      return { block: line };
    }

    let firstInline = anchor;
    while (firstInline.previousSibling && isInlineEditorNode(firstInline.previousSibling)) {
      firstInline = firstInline.previousSibling;
    }

    const wrap = document.createElement('div');
    editor.insertBefore(wrap, firstInline);
    let cur = firstInline;
    while (cur && isInlineEditorNode(cur)) {
      const next = cur.nextSibling;
      wrap.appendChild(cur);
      cur = next;
    }
    if (cur && cur.nodeType === Node.ELEMENT_NODE && cur.tagName === 'BR') {
      cur.remove();
    }
    if (!wrap.firstChild) {
      wrap.appendChild(document.createElement('br'));
    }
    return { block: wrap };
  }

  function unwrapChecklistRow(checkRow) {
    const cb = checkRow.querySelector(':scope > input[type="checkbox"]');
    const div = document.createElement('div');
    Array.from(checkRow.childNodes).forEach((n) => {
      if (n !== cb) div.appendChild(n);
    });
    if (!div.firstChild) div.appendChild(document.createElement('br'));
    checkRow.replaceWith(div);
    return div;
  }

  function getLeadingTextNode(block) {
    let cur = block.firstChild;
    while (cur && cur.nodeType === Node.TEXT_NODE && cur.nodeValue === '') {
      const next = cur.nextSibling;
      cur.remove();
      cur = next;
    }
    return cur && cur.nodeType === Node.TEXT_NODE ? cur : null;
  }

  function stripLeadingPrefix(block, prefixLen) {
    const lead = getLeadingTextNode(block);
    if (!lead) return false;
    lead.nodeValue = lead.nodeValue.slice(prefixLen);
    if (lead.nodeValue === '') {
      lead.remove();
    }
    if (!block.firstChild) {
      block.appendChild(document.createElement('br'));
    }
    return true;
  }

  function stripLeadingBullet(block) {
    const lead = getLeadingTextNode(block);
    if (!lead) return false;
    const norm = lead.nodeValue.replace(/\u00a0/g, ' ');
    if (!norm.startsWith('• ')) return false;
    return stripLeadingPrefix(block, 2);
  }

  function stripLeadingNumbered(block) {
    const lead = getLeadingTextNode(block);
    if (!lead) return false;
    const m = lead.nodeValue.match(ORDERED_PREFIX_RE);
    if (!m) return false;
    return stripLeadingPrefix(block, m[0].length);
  }

  function renumberFollowingOrderedLines(startEl, baseNum) {
    let cur = startEl?.nextElementSibling;
    let nextNum = baseNum + 1;
    while (cur) {
      if (
        (cur.tagName !== 'DIV' && cur.tagName !== 'P') ||
        cur.classList.contains('slate-check') ||
        cur.classList.contains('media-card')
      ) {
        break;
      }
      const lead = peekLeadingTextNode(cur.firstChild);
      const m = lead ? lead.nodeValue.match(ORDERED_PREFIX_RE) : null;
      if (!m) break;
      const nextPrefix = `${nextNum}. `;
      if (m[0] !== nextPrefix) {
        lead.nodeValue = nextPrefix + lead.nodeValue.slice(m[0].length);
      }
      nextNum++;
      cur = cur.nextElementSibling;
    }
  }

  function handleBulletEnter(e, range, bulletInfo) {
    const editor = ctx.els.editor;
    e.preventDefault();
    lastListEnterAt = performance.now();
    ctx.editor.pushHistorySnapshot({ immediate: true });

    let block = bulletInfo.block;
    let leadText = bulletInfo.textNode;
    if (!block) {
      const wasOnEditor = range.startContainer === editor;
      const wrapped = ensureActiveLineTarget(range);
      block = wrapped.block;
      if (!block) return;
      leadText = getLeadingTextNode(block);
      if (wasOnEditor) {
        setCaretAtEndOfLine(block);
        const sel = window.getSelection();
        if (sel && sel.rangeCount) {
          range = sel.getRangeAt(0);
        }
      }
    }

    const tailAfterPrefix = leadText ? leadText.nodeValue.slice(2).replace(/\u200B/g, '') : '';
    const hasExtraNodes = Array.from(block.childNodes).some((n) => {
      if (n === leadText) return false;
      if (n.nodeType === Node.ELEMENT_NODE && n.tagName === 'BR') return false;
      if (n.nodeType === Node.TEXT_NODE && n.nodeValue.replace(/\u200B/g, '') === '') return false;
      return true;
    });

    if (!tailAfterPrefix.trim() && !hasExtraNodes) {
      const plainLine = ctx.editor.makeEmptyLine();
      block.replaceWith(plainLine);
      ctx.editor.setCaretInside(plainLine, false);
    } else {
      const tailRange = document.createRange();
      tailRange.setStart(range.endContainer, range.endOffset);
      tailRange.setEnd(block, block.childNodes.length);
      const tailFrag = tailRange.extractContents();

      const cleanTailNodes = Array.from(tailFrag.childNodes).filter((n) => {
        if (n.nodeType === Node.ELEMENT_NODE && n.tagName === 'BR') return false;
        if (n.nodeType === Node.TEXT_NODE && n.nodeValue === '') return false;
        return true;
      });

      const curLead = getLeadingTextNode(block);
      if (!curLead || !/^•[ \u00a0]/.test(curLead.nodeValue)) {
        if (cleanTailNodes.length && cleanTailNodes[0].nodeType === Node.TEXT_NODE) {
          cleanTailNodes[0].nodeValue = cleanTailNodes[0].nodeValue.replace(/^•?[ \u00a0]?/, '');
          if (!cleanTailNodes[0].nodeValue) cleanTailNodes.shift();
        }
        if (!block.textContent.replace(/\u200B/g, '')) {
          block.innerHTML = '';
          block.appendChild(document.createTextNode('• '));
        }
      }

      const nextLine = document.createElement('div');
      const prefixText = document.createTextNode('• ');
      nextLine.appendChild(prefixText);

      if (cleanTailNodes.length > 0) {
        if (cleanTailNodes[0].nodeType === Node.TEXT_NODE) {
          prefixText.nodeValue = '• ' + cleanTailNodes[0].nodeValue;
          for (let i = 1; i < cleanTailNodes.length; i++) {
            nextLine.appendChild(cleanTailNodes[i]);
          }
        } else {
          cleanTailNodes.forEach((n) => nextLine.appendChild(n));
        }
      }

      block.parentNode.insertBefore(nextLine, block.nextSibling);

      const sel = window.getSelection();
      const r = document.createRange();
      r.setStart(prefixText, 2);
      r.collapse(true);
      sel.removeAllRanges();
      sel.addRange(r);
      ctx.state.savedRange = r.cloneRange();
    }

    ctx.updateStats();
    ctx.scheduleSave();
    syncQuickFormatState();
    ctx.editor.pushHistorySnapshot({ immediate: true });
  }

  function isCaretRightAfterPrefix(range, lead, prefixLen) {
    if (!range.collapsed) return false;
    if (range.startContainer === lead) {
      return range.startOffset === prefixLen;
    }
    try {
      const before = document.createRange();
      before.setStart(lead, 0);
      before.setEnd(range.startContainer, range.startOffset);
      return before.toString().length === prefixLen;
    } catch {
      return false;
    }
  }

  function isCaretRightAfterBullet(range, bulletInfo) {
    return isCaretRightAfterPrefix(range, bulletInfo.textNode, 2);
  }

  function isCaretRightAfterNumbered(range, numInfo) {
    return isCaretRightAfterPrefix(range, numInfo.textNode, numInfo.prefixLen);
  }

  function handleBulletBackspace(e, range, bulletInfo) {
    if (!isCaretRightAfterBullet(range, bulletInfo)) return;
    e.preventDefault();
    ctx.editor.pushHistorySnapshot({ immediate: true });

    let block = bulletInfo.block;
    let lead = bulletInfo.textNode;
    if (!block) {
      const wrapped = ensureActiveLineTarget(range);
      block = wrapped.block;
      if (!block) return;
      lead = getLeadingTextNode(block);
    }
    if (!lead) return;

    lead.nodeValue = lead.nodeValue.slice(2);
    if (lead.nodeValue === '') {
      lead.remove();
      if (!block.firstChild) {
        block.appendChild(document.createElement('br'));
      }
      ctx.editor.setCaretInside(block, false);
    } else {
      ctx.editor.setCaretInside(lead, false);
    }

    ctx.updateStats();
    ctx.scheduleSave();
    syncQuickFormatState();
    ctx.editor.pushHistorySnapshot({ immediate: true });
  }

  function handleNumberedEnter(e, range, numInfo) {
    const editor = ctx.els.editor;
    e.preventDefault();
    lastListEnterAt = performance.now();
    ctx.editor.pushHistorySnapshot({ immediate: true });

    let block = numInfo.block;
    let leadText = numInfo.textNode;
    if (!block) {
      const wasOnEditor = range.startContainer === editor;
      const wrapped = ensureActiveLineTarget(range);
      block = wrapped.block;
      if (!block) return;
      leadText = getLeadingTextNode(block);
      if (wasOnEditor) {
        setCaretAtEndOfLine(block);
        const sel = window.getSelection();
        if (sel && sel.rangeCount) {
          range = sel.getRangeAt(0);
        }
      }
    }

    const atLineStart = Boolean(
      leadText &&
      ((range.startContainer === leadText && range.startOffset === 0) ||
        (range.startContainer === block && range.startOffset === 0))
    );
    if (atLineStart) {
      block.parentNode.insertBefore(ctx.editor.makeEmptyLine(), block);
      ctx.updateStats();
      ctx.scheduleSave();
      syncQuickFormatState();
      ctx.editor.pushHistorySnapshot({ immediate: true });
      return;
    }

    const tailAfterPrefix = leadText ? leadText.nodeValue.slice(numInfo.prefixLen).replace(/\u200B/g, '') : '';
    const hasExtraNodes = Array.from(block.childNodes).some((n) => {
      if (n === leadText) return false;
      if (n.nodeType === Node.ELEMENT_NODE && n.tagName === 'BR') return false;
      if (n.nodeType === Node.TEXT_NODE && n.nodeValue.replace(/\u200B/g, '') === '') return false;
      return true;
    });

    if (!tailAfterPrefix.trim() && !hasExtraNodes) {
      const plainLine = ctx.editor.makeEmptyLine();
      block.replaceWith(plainLine);
      ctx.editor.setCaretInside(plainLine, false);
      renumberFollowingOrderedLines(plainLine, 0);
    } else {
      let splitContainer = range.endContainer;
      let splitOffset = range.endOffset;
      if (leadText && range.startContainer === leadText && range.startOffset < numInfo.prefixLen) {
        splitContainer = leadText;
        splitOffset = numInfo.prefixLen;
      }
      const tailRange = document.createRange();
      tailRange.setStart(splitContainer, splitOffset);
      tailRange.setEnd(block, block.childNodes.length);
      const tailFrag = tailRange.extractContents();

      const cleanTailNodes = Array.from(tailFrag.childNodes).filter((n) => {
        if (n.nodeType === Node.ELEMENT_NODE && n.tagName === 'BR') return false;
        if (n.nodeType === Node.TEXT_NODE && n.nodeValue === '') return false;
        return true;
      });

      const nextPrefix = `${numInfo.num + 1}. `;
      const nextLine = document.createElement('div');
      const prefixText = document.createTextNode(nextPrefix);
      nextLine.appendChild(prefixText);

      if (cleanTailNodes.length > 0) {
        if (cleanTailNodes[0].nodeType === Node.TEXT_NODE) {
          prefixText.nodeValue = nextPrefix + cleanTailNodes[0].nodeValue;
          for (let i = 1; i < cleanTailNodes.length; i++) {
            nextLine.appendChild(cleanTailNodes[i]);
          }
        } else {
          cleanTailNodes.forEach((n) => nextLine.appendChild(n));
        }
      }

      block.parentNode.insertBefore(nextLine, block.nextSibling);

      const sel = window.getSelection();
      const r = document.createRange();
      r.setStart(prefixText, nextPrefix.length);
      r.collapse(true);
      sel.removeAllRanges();
      sel.addRange(r);
      ctx.state.savedRange = r.cloneRange();

      renumberFollowingOrderedLines(nextLine, numInfo.num + 1);
    }

    ctx.updateStats();
    ctx.scheduleSave();
    syncQuickFormatState();
    ctx.editor.pushHistorySnapshot({ immediate: true });
  }

  function handleNumberedBackspace(e, range, numInfo) {
    if (!isCaretRightAfterNumbered(range, numInfo)) return;
    e.preventDefault();
    ctx.editor.pushHistorySnapshot({ immediate: true });

    let block = numInfo.block;
    let lead = numInfo.textNode;
    if (!block) {
      const wrapped = ensureActiveLineTarget(range);
      block = wrapped.block;
      if (!block) return;
      lead = getLeadingTextNode(block);
    }
    if (!lead) return;

    lead.nodeValue = lead.nodeValue.slice(numInfo.prefixLen);
    if (lead.nodeValue === '') {
      lead.remove();
      if (!block.firstChild) {
        block.appendChild(document.createElement('br'));
      }
      ctx.editor.setCaretInside(block, false);
    } else {
      ctx.editor.setCaretInside(lead, false);
    }
    renumberFollowingOrderedLines(block, 0);

    ctx.updateStats();
    ctx.scheduleSave();
    syncQuickFormatState();
    ctx.editor.pushHistorySnapshot({ immediate: true });
  }

  function toggleChecklistOnActiveLine() {
    const editor = ctx.els.editor;
    ctx.state.toastUndoFresh = false;
    ctx.editor.pushHistorySnapshot({ immediate: true });
    editor.focus({ preventScroll: true });
    const range = ctx.editor.getTargetRange();
    const target = ensureActiveLineTarget(range);

    if (target.emptyEditor) {
      editor.innerHTML = '';
      const row = createChecklistRow();
      editor.appendChild(row);
      setCaretInChecklist(row, 0);
    } else if (target.card) {
      const row = createChecklistRow();
      editor.insertBefore(row, target.card.nextSibling);
      setCaretInChecklist(row, 0);
    } else if (target.block.classList.contains('slate-check')) {
      const div = unwrapChecklistRow(target.block);
      setCaretAtEndOfLine(div);
    } else {
      const block = target.block;
      stripLeadingBullet(block);
      const hadNum = stripLeadingNumbered(block);
      const trailing = Array.from(block.childNodes).filter(
        (n) => !(n.nodeType === Node.ELEMENT_NODE && n.tagName === 'BR')
      );
      const row = createChecklistRow(trailing);
      block.replaceWith(row);
      if (hadNum) renumberFollowingOrderedLines(row, 0);
      setCaretAtEndOfLine(row);
    }

    ctx.updateStats();
    ctx.scheduleSave();
    syncQuickFormatState();
    ctx.editor.pushHistorySnapshot({ immediate: true });
  }

  function toggleBulletOnActiveLine() {
    const editor = ctx.els.editor;
    ctx.state.toastUndoFresh = false;
    ctx.editor.pushHistorySnapshot({ immediate: true });
    editor.focus({ preventScroll: true });
    const range = ctx.editor.getTargetRange();
    const target = ensureActiveLineTarget(range);

    if (target.emptyEditor) {
      editor.innerHTML = '';
      const line = document.createElement('div');
      const bulletNode = document.createTextNode('• ');
      line.appendChild(bulletNode);
      editor.appendChild(line);
      ctx.editor.setCaretInside(bulletNode, true);
    } else if (target.card) {
      const line = document.createElement('div');
      const bulletNode = document.createTextNode('• ');
      line.appendChild(bulletNode);
      editor.insertBefore(line, target.card.nextSibling);
      ctx.editor.setCaretInside(bulletNode, true);
    } else {
      const wasCheck = target.block.classList.contains('slate-check');
      const block = wasCheck ? unwrapChecklistRow(target.block) : target.block;

      if (!wasCheck && stripLeadingBullet(block)) {
        setCaretAtEndOfLine(block);
      } else {
        const hadNum = !wasCheck && stripLeadingNumbered(block);
        const isEmptyBlock = block.textContent.replace(/\u200B/g, '') === '' &&
          block.querySelectorAll('.media-card').length === 0 &&
          Array.from(block.childNodes).every((n) => n.nodeType === Node.TEXT_NODE || n.tagName === 'BR');
        if (isEmptyBlock) {
          block.innerHTML = '';
          const bulletNode = document.createTextNode('• ');
          block.appendChild(bulletNode);
          ctx.editor.setCaretInside(bulletNode, true);
        } else {
          const lead = getLeadingTextNode(block);
          if (lead) {
            lead.nodeValue = '• ' + lead.nodeValue;
          } else {
            block.insertBefore(document.createTextNode('• '), block.firstChild);
          }
          setCaretAtEndOfLine(block);
        }
        if (hadNum) renumberFollowingOrderedLines(block, 0);
      }
    }

    ctx.updateStats();
    ctx.scheduleSave();
    syncQuickFormatState();
    ctx.editor.pushHistorySnapshot({ immediate: true });
  }

  function handleEditorKeydown(e) {
    const sel = window.getSelection();
    const range = sel && sel.rangeCount ? sel.getRangeAt(0) : null;

    if (e.key === 'Tab' && !e.ctrlKey && !e.altKey && !e.metaKey) {
      e.preventDefault();
      if (range && ctx.editor.isRangeInsideEditor(range)) {
        ctx.editor.pushHistorySnapshot({ immediate: true });
        range.deleteContents();
        const spaces = document.createTextNode('    ');
        range.insertNode(spaces);
        ctx.editor.setCaretAfter(spaces);
        ctx.updateStats();
        ctx.scheduleSave();
        ctx.editor.pushHistorySnapshot({ immediate: true });
      }
      return;
    }

    const checkRow = getActiveCheckRow(range);
    if (checkRow) {
      if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey) {
        handleChecklistEnter(e, range, checkRow);
        return;
      }
      if (e.key === 'Backspace' && range.collapsed && !e.ctrlKey && !e.altKey && !e.metaKey) {
        handleChecklistBackspace(e, range, checkRow);
      }
      return;
    }

    const bulletInfo = getActiveBulletLine(range);
    if (bulletInfo) {
      if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey) {
        handleBulletEnter(e, range, bulletInfo);
        return;
      }
      if (e.key === 'Backspace' && range.collapsed && !e.ctrlKey && !e.altKey && !e.metaKey) {
        handleBulletBackspace(e, range, bulletInfo);
      }
      return;
    }

    const numInfo = getActiveNumberedLine(range);
    if (!numInfo) return;

    if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey) {
      handleNumberedEnter(e, range, numInfo);
      return;
    }

    if (e.key === 'Backspace' && range.collapsed && !e.ctrlKey && !e.altKey && !e.metaKey) {
      handleNumberedBackspace(e, range, numInfo);
    }
  }

  function handleEditorBeforeInput(e) {
    const isBreak =
      e.inputType === 'insertParagraph' ||
      e.inputType === 'insertLineBreak' ||
      (e.inputType === 'insertText' && (e.data === '\n' || e.data === '\r'));
    if (!isBreak) return;
    if (performance.now() - lastListEnterAt < 50) {
      e.preventDefault();
      return;
    }
    const sel = window.getSelection();
    const range = sel && sel.rangeCount ? sel.getRangeAt(0) : null;
    const checkRow = getActiveCheckRow(range);
    if (checkRow) {
      handleChecklistEnter(e, range, checkRow);
      return;
    }
    const bulletInfo = getActiveBulletLine(range);
    if (bulletInfo) {
      handleBulletEnter(e, range, bulletInfo);
      return;
    }
    const numInfo = getActiveNumberedLine(range);
    if (numInfo) {
      handleNumberedEnter(e, range, numInfo);
    }
  }

  window.SlateLists = {
    init,
    createChecklistRow,
    setCaretInChecklist,
    tryInlineMarkdownTrigger,
    getSyncRange,
    syncQuickFormatState,
    toggleChecklistOnActiveLine,
    toggleBulletOnActiveLine,
    handleEditorKeydown,
    handleEditorBeforeInput
  };
})();
