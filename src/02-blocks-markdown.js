  // ---------------------------------------------------------------------------
  // Notion block catalogue, inline Markdown, multi-block parser & HTML selection
  // ---------------------------------------------------------------------------

  const BLOCK_GROUPS = [
    { id: 'basic', label: '基础区块' },
    { id: 'advanced', label: '进阶区块' },
    { id: 'media', label: '媒体与链接' }
  ];

  const BLOCK_TYPES = [
    { id: 'paragraph', label: '文本', group: 'basic', icon: 'text', emoji: '📝', quick: true, input: true, placeholder: '写下一段文字…' },
    { id: 'heading_1', label: '标题 1', group: 'basic', icon: 'h1', emoji: '📌', input: true, placeholder: '一级标题' },
    { id: 'heading_2', label: '标题 2', group: 'basic', icon: 'h2', emoji: '📌', input: true, placeholder: '二级标题' },
    { id: 'heading_3', label: '标题 3', group: 'basic', icon: 'h3', emoji: '📌', input: true, placeholder: '三级标题' },
    { id: 'bulleted_list_item', label: '无序列表', short: '列表', group: 'basic', icon: 'list', emoji: '📋', input: true, placeholder: '列表项' },
    { id: 'numbered_list_item', label: '有序列表', group: 'basic', icon: 'orderedList', emoji: '🔢', input: true, placeholder: '列表项' },
    { id: 'to_do', label: '待办事项', short: '待办', group: 'basic', icon: 'todo', emoji: '✅', quick: true, input: true, placeholder: '要做的事' },
    { id: 'toggle', label: '折叠列表', group: 'basic', icon: 'toggle', emoji: '🔽', input: true, placeholder: '折叠标题' },
    { id: 'quote', label: '引用', group: 'basic', icon: 'quote', emoji: '💬', quick: true, input: true, placeholder: '引用一段话' },
    { id: 'callout', label: '标注', group: 'basic', icon: 'callout', emoji: '💡', input: true, placeholder: '需要被看见的提示' },
    { id: 'divider', label: '分隔线', group: 'basic', icon: 'divider', emoji: '➖', input: false, placeholder: '' },
    { id: 'code', label: '代码', group: 'advanced', icon: 'code', emoji: '💻', quick: true, input: true, code: true, placeholder: '粘贴一段代码…' },
    { id: 'equation', label: '公式', group: 'advanced', icon: 'sigma', emoji: '➗', input: true, placeholder: 'E = mc²' },
    { id: 'table', label: '表格', group: 'advanced', icon: 'table', emoji: '🧮', input: true, placeholder: '标题 1 | 标题 2\n内容 1 | 内容 2' },
    { id: 'table_of_contents', label: '目录', group: 'advanced', icon: 'toc', emoji: '🧭', input: false, placeholder: '' },
    { id: 'link_to_page', label: '链接到页面', group: 'advanced', icon: 'link', emoji: '🔗', input: true, placeholder: '粘贴 Notion 页面链接' },
    { id: 'image', label: '图片', group: 'media', icon: 'image', emoji: '📷', input: true, media: true, placeholder: '粘贴图片 URL' },
    { id: 'bookmark', label: '书签', group: 'media', icon: 'bookmark', emoji: '🔖', input: true, media: true, placeholder: '粘贴网页 URL' },
    { id: 'embed', label: '嵌入', group: 'media', icon: 'embed', emoji: '🧩', input: true, media: true, placeholder: '粘贴可嵌入 URL' },
    { id: 'video', label: '视频', group: 'media', icon: 'video', emoji: '🎬', input: true, media: true, placeholder: '粘贴视频 URL' },
    { id: 'audio', label: '音频', group: 'media', icon: 'music', emoji: '🎧', input: true, media: true, placeholder: '粘贴音频 URL' },
    { id: 'file', label: '文件', group: 'media', icon: 'file', emoji: '📎', input: true, media: true, placeholder: '粘贴文件 URL' },
    { id: 'pdf', label: 'PDF', group: 'media', icon: 'pdf', emoji: '📕', input: true, media: true, placeholder: '粘贴 PDF URL' }
  ];

  const TYPE_BY_ID = new Map(BLOCK_TYPES.map((type) => [type.id, type]));
  const TYPE_BY_LABEL = new Map(BLOCK_TYPES.map((type) => [type.label, type]));
  const QUICK_TYPES = BLOCK_TYPES.filter((type) => type.quick);

  const CODE_LANGUAGES = [
    ['plain text', 'Plain text'],
    ['javascript', 'JavaScript'],
    ['typescript', 'TypeScript'],
    ['python', 'Python'],
    ['json', 'JSON'],
    ['bash', 'Bash'],
    ['shell', 'Shell'],
    ['html', 'HTML'],
    ['css', 'CSS'],
    ['sql', 'SQL'],
    ['java', 'Java'],
    ['go', 'Go'],
    ['rust', 'Rust'],
    ['c', 'C'],
    ['c++', 'C++'],
    ['latex', 'LaTeX'],
    ['markdown', 'Markdown'],
    ['yaml', 'YAML']
  ];

  const LANGUAGE_ALIASES = Object.freeze({
    js: 'javascript',
    jsx: 'javascript',
    mjs: 'javascript',
    cjs: 'javascript',
    ts: 'typescript',
    tsx: 'typescript',
    py: 'python',
    sh: 'shell',
    zsh: 'shell',
    console: 'shell',
    yml: 'yaml',
    md: 'markdown',
    tex: 'latex',
    cpp: 'c++',
    cxx: 'c++',
    rs: 'rust',
    golang: 'go',
    htm: 'html'
  });

  const LANGUAGE_LABEL_BY_ID = new Map(CODE_LANGUAGES);
  const LANGUAGE_ID_BY_LABEL = new Map(CODE_LANGUAGES.map(([id, label]) => [label.toLowerCase(), id]));

  function normalizeLanguage(value) {
    if (!value) return 'plain text';
    const raw = String(value).trim();
    const lower = raw.toLowerCase();
    if (LANGUAGE_LABEL_BY_ID.has(lower)) return lower;
    if (LANGUAGE_ALIASES[lower]) return LANGUAGE_ALIASES[lower];
    if (LANGUAGE_ID_BY_LABEL.has(lower)) return LANGUAGE_ID_BY_LABEL.get(lower);
    return 'plain text';
  }

  const FILTERS = [
    { id: 'all', label: '全部' },
    { id: 'favorite', label: '收藏' },
    { id: 'text', label: '文字', types: ['paragraph', 'heading_1', 'heading_2', 'heading_3', 'quote', 'callout', 'toggle'] },
    { id: 'list', label: '清单', types: ['bulleted_list_item', 'numbered_list_item', 'to_do'] },
    { id: 'code', label: '代码', types: ['code', 'equation'] },
    { id: 'media', label: '媒体', types: ['image', 'bookmark', 'embed', 'video', 'audio', 'file', 'pdf', 'link_to_page'] },
    { id: 'more', label: '其他', types: ['divider', 'table', 'table_of_contents'] }
  ];

  function getType(id) {
    return TYPE_BY_ID.get(id) || TYPE_BY_ID.get('paragraph');
  }

  function getTypeByLabel(label) {
    return TYPE_BY_LABEL.get(label) || TYPE_BY_ID.get('paragraph');
  }

  // ---------------------------------------------------------------------------
  // Notion-compatible rich text & block builders
  // ---------------------------------------------------------------------------

  const MAX_RICH_TEXT = 1900;

  function emptyAnnotations(overrides) {
    return Object.assign({
      bold: false,
      italic: false,
      strikethrough: false,
      underline: false,
      code: false,
      color: 'default'
    }, overrides || {});
  }

  function plainRichText(text, maxChunks = 95) {
    const content = String(text == null ? '' : text);
    if (!content) return [];
    return chunkString(content, MAX_RICH_TEXT).slice(0, maxChunks).map((chunk) => ({
      type: 'text',
      text: { content: chunk }
    }));
  }

  function chunkString(value, size) {
    const text = String(value == null ? '' : value);
    const chunks = [];
    let cursor = 0;
    while (cursor < text.length) {
      let end = Math.min(cursor + size, text.length);
      if (end < text.length && end > cursor + 1) {
        const code = text.charCodeAt(end - 1);
        if (code >= 0xd800 && code <= 0xdbff) {
          end -= 1;
        }
      }
      chunks.push(text.slice(cursor, end));
      cursor = end;
    }
    return chunks;
  }

  function richTextToPlain(richText) {
    if (!Array.isArray(richText)) return '';
    return richText.map((item) => {
      if (!item) return '';
      if (item.type === 'text') return item.text?.content || item.plain_text || '';
      if (item.type === 'equation') return item.equation?.expression || '';
      return item.plain_text || '';
    }).join('');
  }

  function pushRichSegment(output, content, annotations, href) {
    if (!content) return;
    const chunks = chunkString(content, MAX_RICH_TEXT);
    for (const chunk of chunks) {
      const segment = {
        type: 'text',
        text: { content: chunk },
        annotations: emptyAnnotations(annotations)
      };
      if (href) {
        segment.text.link = { url: href };
      }
      output.push(segment);
    }
  }

  /**
   * Inline-markdown parser mapping **bold**, *italic*, _italic_, ~~strike~~,
   * `code`, and [label](url) to Notion rich-text annotations.
   */
  function parseInline(text, baseAnnotations) {
    const output = [];
    const source = String(text == null ? '' : text);
    let buffer = '';

    const annotations = emptyAnnotations(baseAnnotations);
    const flush = () => {
      if (buffer) {
        pushRichSegment(output, buffer, annotations, null);
        buffer = '';
      }
    };

    const findClosing = (needle, from) => {
      const index = source.indexOf(needle, from);
      return index === -1 ? null : index;
    };

    const findClosingEmphasis = (marker, from) => {
      let pos = from;
      while (pos < source.length) {
        if (source[pos] === '`') {
          const codeEnd = source.indexOf('`', pos + 1);
          if (codeEnd !== -1) {
            pos = codeEnd + 1;
            continue;
          }
        }
        if (source[pos] === marker && pos > from) {
          const prevCh = source[pos - 1];
          const nextCh = pos + 1 < source.length ? source[pos + 1] : '';
          if (!/\s/.test(prevCh) && prevCh !== marker && nextCh !== marker) {
            if (marker === '*') {
              return pos;
            }
            if (marker === '_' && !/[A-Za-z0-9_]/.test(nextCh)) {
              const insideUrlMidToken = nextCh && !/[\s.,;:!?)\]]/.test(nextCh) && /https?:\/\/[^\s<>()]*$/.test(source.slice(from, pos));
              if (!insideUrlMidToken) {
                return pos;
              }
            }
          }
        }
        pos += 1;
      }
      return null;
    };

    let index = 0;
    while (index < source.length) {
      const rest = source.slice(index);

      if (rest.startsWith('`')) {
        const end = findClosing('`', index + 1);
        if (end !== null) {
          flush();
          pushRichSegment(output, source.slice(index + 1, end), Object.assign({}, annotations, { code: true }), null);
          index = end + 1;
          continue;
        }
      }

      if (rest[0] === '[') {
        const linkMatch = /^\[([^\]]+)\]\((https?:\/\/(?:[^()\s]+|\([^()\s]*\))+)\)/.exec(rest);
        if (linkMatch) {
          flush();
          const href = safeUrl(linkMatch[2]);
          if (href) {
            const inner = parseInline(linkMatch[1], annotations);
            for (const item of inner) {
              item.text.link = { url: href };
              output.push(item);
            }
          } else {
            pushRichSegment(output, linkMatch[0], annotations, null);
          }
          index += linkMatch[0].length;
          continue;
        }
      }

      if (/^https?:\/\/[^\s<>\[\]]+/.test(rest)) {
        const rawUrlMatch = /^https?:\/\/[^\s<>\[\]]+/.exec(rest)[0];
        let urlCandidate = rawUrlMatch;
        while (urlCandidate.length > 8) {
          if (/[.,;:!?]$/.test(urlCandidate)) {
            urlCandidate = urlCandidate.slice(0, -1);
            continue;
          }
          if (urlCandidate.endsWith(')')) {
            const opens = (urlCandidate.match(/\(/g) || []).length;
            const closes = (urlCandidate.match(/\)/g) || []).length;
            if (closes > opens) {
              urlCandidate = urlCandidate.slice(0, -1);
              continue;
            }
          }
          break;
        }
        flush();
        const href = safeUrl(urlCandidate);
        pushRichSegment(output, urlCandidate, annotations, href || null);
        index += urlCandidate.length;
        continue;
      }

      if (rest.startsWith('**')) {
        const end = findClosing('**', index + 2);
        if (end !== null && end > index + 2) {
          flush();
          const inner = source.slice(index + 2, end);
          output.push(...parseInline(inner, Object.assign({}, annotations, { bold: true })));
          index = end + 2;
          continue;
        }
      }

      if (rest.startsWith('~~')) {
        const end = findClosing('~~', index + 2);
        if (end !== null && end > index + 2) {
          flush();
          const inner = source.slice(index + 2, end);
          output.push(...parseInline(inner, Object.assign({}, annotations, { strikethrough: true })));
          index = end + 2;
          continue;
        }
      }

      if (rest[0] === '*' || rest[0] === '_') {
        const marker = rest[0];
        const prevCh = index > 0 ? source[index - 1] : '';
        const nextCh = index + 1 < source.length ? source[index + 1] : '';
        const canOpen = marker === '*'
          ? Boolean(nextCh && !/\s/.test(nextCh) && nextCh !== '*' && prevCh !== '*')
          : Boolean(nextCh && !/\s/.test(nextCh) && nextCh !== '_' && !/[A-Za-z0-9_]/.test(prevCh));
        if (canOpen) {
          const end = findClosingEmphasis(marker, index + 1);
          if (end !== null && end > index + 1) {
            flush();
            const inner = source.slice(index + 1, end);
            output.push(...parseInline(inner, Object.assign({}, annotations, { italic: true })));
            index = end + 1;
            continue;
          }
        }
      }

      buffer += source[index];
      index += 1;
    }

    flush();
    const merged = mergeRichSegments(output);
    if (merged.length <= 95) return merged;
    let headCount = 94;
    let tailText = merged.slice(headCount).map((s) => s.text?.content || '').join('');
    if (headCount + Math.ceil(tailText.length / MAX_RICH_TEXT) > 100) {
      const totalLen = merged.reduce((sum, s) => sum + (s.text?.content?.length || 0), 0);
      headCount = Math.max(0, 100 - Math.ceil(totalLen / MAX_RICH_TEXT));
      tailText = merged.slice(headCount).map((s) => s.text?.content || '').join('');
    }
    const tailSegments = plainRichText(tailText, Math.max(1, 100 - headCount)).map((seg) => (
      baseAnnotations ? Object.assign({}, seg, { annotations: emptyAnnotations(baseAnnotations) }) : seg
    ));
    return merged.slice(0, headCount).concat(tailSegments);
  }

  function mergeRichSegments(segments) {
    const output = [];
    for (const segment of segments) {
      if (!segment || !segment.text?.content) continue;
      const previous = output[output.length - 1];
      if (
        previous &&
        previous.text.link?.url === segment.text.link?.url &&
        JSON.stringify(previous.annotations) === JSON.stringify(segment.annotations) &&
        previous.text.content.length + segment.text.content.length <= MAX_RICH_TEXT
      ) {
        previous.text.content += segment.text.content;
      } else {
        output.push(segment);
      }
    }
    return output;
  }

  function parseTable(text) {
    const rows = String(text || '')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .filter((line) => !/^\|?[\s:-]+(?:\|[\s:-]+)+\|?$/.test(line))
      .map((line) => line.replace(/^\||\|$/g, '').split('|').map((cell) => cell.trim()));
    if (!rows.length) rows.push(['']);
    const limited = rows.slice(0, 90);
    const width = Math.min(20, Math.max(1, ...limited.map((row) => row.length)));
    return limited.map((row) => {
      while (row.length < width) row.push('');
      return row.slice(0, width);
    });
  }

  function buildBlock(typeId, text, options = {}) {
    const type = getType(typeId);
    const content = String(text == null ? '' : text).trim();
    const rich = parseInline(content);
    const base = { object: 'block', type: type.id };

    if (type.id === 'divider') {
      return { object: 'block', type: 'divider', divider: {} };
    }

    if (type.id === 'table_of_contents') {
      return { object: 'block', type: 'table_of_contents', table_of_contents: {} };
    }

    if (type.id === 'equation') {
      if (content.length > 1000) {
        return {
          object: 'block',
          type: 'code',
          code: {
            rich_text: plainRichText(content),
            language: 'latex',
            caption: []
          }
        };
      }
      return { object: 'block', type: 'equation', equation: { expression: content } };
    }

    if (type.id === 'table') {
      const rows = parseTable(content);
      return {
        object: 'block',
        type: 'table',
        table: {
          table_width: rows[0].length,
          has_column_header: true,
          has_row_header: false,
          children: rows.map((row) => ({
            object: 'block',
            type: 'table_row',
            table_row: {
              cells: row.map((cell) => parseInline(cell))
            }
          }))
        }
      };
    }

    if (type.id === 'code') {
      const codeText = String(text ?? '').replace(/^(?:\r?\n)+|\s+$/g, '');
      return {
        object: 'block',
        type: 'code',
        code: {
          rich_text: plainRichText(codeText),
          language: normalizeLanguage(options.language || 'plain text'),
          caption: []
        }
      };
    }

    if (type.id === 'callout') {
      return {
        object: 'block',
        type: 'callout',
        callout: {
          rich_text: rich,
          icon: { type: 'emoji', emoji: options.emoji || '💡' },
          color: options.color || 'gray_background'
        }
      };
    }

    if (type.id === 'to_do') {
      return {
        object: 'block',
        type: 'to_do',
        to_do: {
          rich_text: rich,
          checked: Boolean(options.checked)
        }
      };
    }

    if (type.id === 'link_to_page') {
      const id = normalizeNotionId(content);
      if (!id) {
        throw new Error(L('请粘贴一个有效的 Notion 页面链接', 'Paste a valid Notion page link'));
      }
      return {
        object: 'block',
        type: 'link_to_page',
        link_to_page: { type: 'page_id', page_id: id }
      };
    }

    if (type.id === 'image' && options.fileUploadId) {
      const captionText = options.hasUploadedFileName ? '' : content;
      return {
        object: 'block',
        type: 'image',
        image: {
          type: 'file_upload',
          file_upload: { id: options.fileUploadId },
          caption: captionText ? parseInline(captionText) : []
        }
      };
    }

    if (type.media) {
      const lines = content.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
      const url = safeUrl(lines[0] || '');
      if (!url) throw new Error(L('请粘贴一个 http(s) 链接', 'Paste a valid http(s) URL'));
      const caption = lines.slice(1).join(' ');
      const captionRich = caption ? parseInline(caption) : [];

      if (type.id === 'bookmark') {
        return { object: 'block', type: 'bookmark', bookmark: { url, caption: captionRich } };
      }
      if (type.id === 'embed') {
        return { object: 'block', type: 'embed', embed: { url, caption: captionRich } };
      }

      return {
        object: 'block',
        type: type.id,
        [type.id]: {
          type: 'external',
          external: { url },
          caption: captionRich
        }
      };
    }

    if (type.id === 'toggle') {
      return { object: 'block', type: 'toggle', toggle: { rich_text: rich } };
    }

    return Object.assign({}, base, {
      [type.id]: { rich_text: rich }
    });
  }

  /**
   * Parses structured Markdown (headings, lists, todos, blockquotes, fenced
   * code blocks, dividers, pipe tables, and multiple paragraphs) into an array
   * of native Notion blocks when `typeId === 'paragraph'`. Other explicit block
   * types delegate directly to `buildBlock`.
   */
  function buildBlocks(typeId, text, options = {}) {
    const type = getType(typeId);
    if (type.id !== 'paragraph') {
      return [buildBlock(type.id, text, options)];
    }

    const raw = String(text == null ? '' : text).replace(/\r\n/g, '\n').trim();
    if (!raw) return [buildBlock('paragraph', '', options)];

    const hasStructuredMarkdown =
      /(?:^|\n)(?:```|#{1,6}\s|[-*+]\s+(?:\[[ xX]\]\s+)?|\d+\.\s+|>\s?|(?:-{3,}|\*{3,}|_{3,})\s*$)/.test(raw) ||
      /(?:^|\n)\s*\|.+\|\s*\n\s*\|/.test(raw) ||
      /\n\s*\n/.test(raw);

    if (!hasStructuredMarkdown) {
      return [buildBlock('paragraph', raw, options)];
    }

    const lines = raw.split('\n');
    const blocks = [];
    let paragraphLines = [];
    let quoteLines = [];
    let tableLines = [];

    const flushParagraph = () => {
      if (!paragraphLines.length) return;
      const content = paragraphLines.join('\n').trim();
      paragraphLines = [];
      if (content) blocks.push(buildBlock('paragraph', content));
    };

    const flushQuote = () => {
      if (!quoteLines.length) return;
      const content = quoteLines.join('\n').trim();
      quoteLines = [];
      if (content) blocks.push(buildBlock('quote', content));
    };

    const flushTable = () => {
      if (!tableLines.length) return;
      if (tableLines.length >= 2) {
        blocks.push(buildBlock('table', tableLines.join('\n')));
      } else {
        paragraphLines.push(...tableLines);
      }
      tableLines = [];
    };

    const flushAll = () => {
      flushTable();
      flushQuote();
      flushParagraph();
    };

    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      const trimmed = line.trim();

      // Fenced code block
      const fenceMatch = /^```([^\s`]*)\s*$/.exec(trimmed);
      if (fenceMatch) {
        flushAll();
        const lang = normalizeLanguage(fenceMatch[1] || '');
        const codeLines = [];
        i += 1;
        while (i < lines.length && !/^```\s*$/.test(lines[i].trim())) {
          codeLines.push(lines[i]);
          i += 1;
        }
        if (i < lines.length) i += 1;
        blocks.push(buildBlock('code', codeLines.join('\n'), { language: lang }));
        continue;
      }

      // Blank line separates paragraphs / quotes / tables
      if (!trimmed) {
        flushAll();
        i += 1;
        continue;
      }

      // Pipe table row
      if (trimmed.includes('|') && (tableLines.length > 0 || (i + 1 < lines.length && lines[i + 1].includes('|')))) {
        flushQuote();
        flushParagraph();
        tableLines.push(trimmed);
        i += 1;
        continue;
      }
      flushTable();

      // Horizontal rule
      if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
        flushAll();
        blocks.push(buildBlock('divider', ''));
        i += 1;
        continue;
      }

      // Headings (# to ######, mapped to H1..H3)
      const headingMatch = /^(#{1,6})\s+(.+)$/.exec(trimmed);
      if (headingMatch) {
        flushAll();
        const level = Math.min(3, headingMatch[1].length);
        blocks.push(buildBlock(`heading_${level}`, headingMatch[2].trim()));
        i += 1;
        continue;
      }

      // Blockquote
      const quoteMatch = /^>\s?(.*)$/.exec(trimmed);
      if (quoteMatch) {
        flushParagraph();
        quoteLines.push(quoteMatch[1]);
        i += 1;
        continue;
      }
      flushQuote();

      // Task list item: - [ ] / - [x]
      const todoMatch = /^[-*+]\s+\[([ xX])\]\s+(.+)$/.exec(trimmed);
      if (todoMatch) {
        flushParagraph();
        blocks.push(buildBlock('to_do', todoMatch[2].trim(), { checked: todoMatch[1].toLowerCase() === 'x' }));
        i += 1;
        continue;
      }

      // Unordered list item
      const ulMatch = /^[-*+]\s+(.+)$/.exec(trimmed);
      if (ulMatch) {
        flushParagraph();
        blocks.push(buildBlock('bulleted_list_item', ulMatch[1].trim()));
        i += 1;
        continue;
      }

      // Ordered list item
      const olMatch = /^\d+\.\s+(.+)$/.exec(trimmed);
      if (olMatch) {
        flushParagraph();
        blocks.push(buildBlock('numbered_list_item', olMatch[1].trim()));
        i += 1;
        continue;
      }

      paragraphLines.push(line);
      i += 1;
    }

    flushAll();
    return blocks.length ? blocks : [buildBlock('paragraph', raw, options)];
  }

  /**
   * Converts a live DOM Range selection into clean Markdown while preserving
   * hyperlinks, inline code, fenced code blocks, bold/italic/strikethrough,
   * headings, blockquotes, and list items.
   */
  function selectionFragmentToMarkdown(fragment, range = null) {
    if (!fragment) return '';
    try {
      const skipTags = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'SVG', 'CANVAS', 'IFRAME']);
      const blockTags = new Set(['P', 'DIV', 'SECTION', 'ARTICLE', 'HEADER', 'FOOTER', 'MAIN', 'ASIDE', 'FIGCAPTION']);

      const detectCodeLang = (element) => {
        const cls = `${element.className || ''} ${element.querySelector?.('code')?.className || ''}`;
        const match = /(?:language-|lang-)([a-z0-9+#-]+)/i.exec(cls);
        return match ? normalizeLanguage(match[1]) : '';
      };

      const wrapInline = (marker, inner) => {
        if (!inner || !inner.trim()) return inner || '';
        const lead = /^\s+/.exec(inner)?.[0] || '';
        const trail = /\s+$/.exec(inner)?.[0] || '';
        const core = inner.trim();
        return `${lead}${marker}${core}${marker}${trail}`;
      };

      const serializeChildren = (parent, ctx = {}) => {
        let out = '';
        for (const child of Array.from(parent.childNodes || [])) {
          out += serializeNode(child, ctx);
        }
        return out;
      };

      const serializeNode = (node, ctx = {}) => {
        if (!node) return '';
        if (node.nodeType === 3) {
          const val = node.nodeValue || '';
          return ctx.inPre ? val : val.replace(/[\t\r\n ]+/g, ' ');
        }
        if (node.nodeType !== 1) return '';
        const tag = node.tagName.toUpperCase();
        if (skipTags.has(tag)) return '';
        if (node.hasAttribute?.('hidden') || node.getAttribute?.('aria-hidden') === 'true') return '';

        if (tag === 'BR') return '\n';
        if (tag === 'HR') return '\n\n---\n\n';

        if (tag === 'PRE') {
          const lang = detectCodeLang(node);
          const rawCode = (node.textContent || '').replace(/\r\n/g, '\n').replace(/^\n+|\n+$/g, '');
          if (!rawCode.trim()) return '';
          const fenceTag = lang && lang !== 'plain text' ? lang : '';
          return `\n\n\`\`\`${fenceTag}\n${rawCode}\n\`\`\`\n\n`;
        }

        if (tag === 'CODE' && !ctx.inPre) {
          const codeText = (node.textContent || '').replace(/\s+/g, ' ').trim();
          if (!codeText) return '';
          return codeText.includes('`') ? codeText : `\`${codeText}\``;
        }

        if (tag === 'A') {
          const label = serializeChildren(node, ctx).trim();
          const rawHref = node.getAttribute('href') || '';
          if (!label) return '';
          let resolved = '';
          if (rawHref && !/^javascript:|^mailto:|^#/i.test(rawHref)) {
            try {
              resolved = safeUrl(new URL(rawHref, location.href).href);
            } catch (_) {
              resolved = '';
            }
          }
          if (!resolved || label === resolved) return label;
          return `[${label.replace(/[\[\]]/g, '')}](${resolved})`;
        }

        if (tag === 'STRONG' || tag === 'B') {
          return wrapInline('**', serializeChildren(node, ctx));
        }
        if (tag === 'EM' || tag === 'I') {
          return wrapInline('*', serializeChildren(node, ctx));
        }
        if (tag === 'DEL' || tag === 'S' || tag === 'STRIKE') {
          return wrapInline('~~', serializeChildren(node, ctx));
        }

        if (/^H[1-6]$/.test(tag)) {
          const level = Math.min(3, Number(tag[1]));
          const heading = serializeChildren(node, ctx).trim();
          return heading ? `\n\n${'#'.repeat(level)} ${heading}\n\n` : '';
        }

        if (tag === 'BLOCKQUOTE') {
          const inner = serializeChildren(node, ctx).trim();
          if (!inner) return '';
          const quoted = inner.split('\n').map((line) => `> ${line.trim()}`).join('\n');
          return `\n\n${quoted}\n\n`;
        }

        if (tag === 'UL' || tag === 'OL') {
          const items = Array.from(node.children).filter((el) => el.tagName?.toUpperCase() === 'LI');
          if (!items.length) return serializeChildren(node, ctx);
          const lines = items.map((li, idx) => {
            const checkbox = li.querySelector?.('input[type="checkbox"]');
            const text = serializeChildren(li, ctx).replace(/\n+/g, ' ').trim();
            if (!text) return '';
            if (checkbox) return `- [${checkbox.checked ? 'x' : ' '}] ${text}`;
            return tag === 'OL' ? `${idx + 1}. ${text}` : `- ${text}`;
          }).filter(Boolean);
          return lines.length ? `\n\n${lines.join('\n')}\n\n` : '';
        }

        if (tag === 'LI') {
          const text = serializeChildren(node, ctx).replace(/\n+/g, ' ').trim();
          return text ? `- ${text}\n` : '';
        }

        if (tag === 'TABLE') {
          const inner = serializeChildren(node, ctx).trim();
          return inner ? `\n\n${inner}\n\n` : '';
        }

        if (tag === 'TR') {
          const cells = Array.from(node.children || []).filter((el) => {
            const cellTag = el.tagName?.toUpperCase();
            return cellTag === 'TD' || cellTag === 'TH';
          });
          if (cells.length) {
            const values = cells.map((cell) => serializeChildren(cell, ctx).replace(/\s*\n+\s*/g, ' ').trim());
            if (values.every((val) => !val)) return '';
            return `| ${values.join(' | ')} |\n`;
          }
          const inner = serializeChildren(node, ctx).replace(/\s*\|\s*$/, '').trim();
          return inner ? `| ${inner} |\n` : '';
        }

        if (tag === 'TD' || tag === 'TH') {
          return `${serializeChildren(node, ctx).replace(/\s*\n+\s*/g, ' ').trim()} | `;
        }

        if (blockTags.has(tag)) {
          const inner = serializeChildren(node, ctx).trim();
          return inner ? `\n\n${inner.replace(/\s*\|\s*$/, '')}\n\n` : '\n';
        }

        return serializeChildren(node, ctx);
      };

      // If selection happened entirely inside a <pre>/<code>, preserve whitespace directly
      if (range) {
        const ancestor = range.commonAncestorContainer;
        const ancestorEl = ancestor?.nodeType === 1 ? ancestor : ancestor?.parentElement;
        if (ancestorEl?.closest?.('pre')) {
          const pre = ancestorEl.closest('pre');
          const lang = detectCodeLang(pre);
          const rawText = range.toString().replace(/\r\n/g, '\n').replace(/^(?:\r?\n)+|\s+$/g, '');
          if (!rawText.trim()) return '';
          if (rawText.includes('\n')) {
            const fenceTag = lang && lang !== 'plain text' ? lang : '';
            return `\`\`\`${fenceTag}\n${rawText}\n\`\`\``;
          }
          return `\`${rawText.trim()}\``;
        }
      }

      const rawMd = serializeChildren(fragment, {})
        .replace(/[ \t]+\n/g, '\n')
        .replace(/\n[ \t]+/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();

      return rawMd;
    } catch (_) {
      return '';
    }
  }

  function selectionToMarkdown(range) {
    if (!range) return '';
    try {
      return selectionFragmentToMarkdown(range.cloneContents(), range);
    } catch (_) {
      return '';
    }
  }

  function blockPlainText(block) {
    if (!block) return '';
    const payload = block[block.type] || {};
    if (typeof payload.rich_text !== 'undefined') return richTextToPlain(payload.rich_text);
    if (block.type === 'equation') return payload.expression || '';
    if (block.type === 'bookmark' || block.type === 'embed') return payload.url || '';
    if (['image', 'video', 'audio', 'file', 'pdf'].includes(block.type)) {
      return payload.external?.url || payload.file?.url || '';
    }
    if (block.type === 'table') {
      const rows = payload.children || [];
      return rows.map((row) => (row.table_row?.cells || []).map((cell) => richTextToPlain(cell)).join(' | ')).join('\n');
    }
    return '';
  }

  function normalizeNotionId(input) {
    const value = String(input || '').trim();
    const dashed = value.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
    if (dashed) return dashed[0].toLowerCase();
    const compact = value.match(/[0-9a-f]{32}/i);
    if (!compact) return '';
    return compact[0].toLowerCase().replace(
      /^(.{8})(.{4})(.{4})(.{4})(.{12})$/,
      '$1-$2-$3-$4-$5'
    );
  }
