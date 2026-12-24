/**
 * Enhanced Content Extraction Module
 *
 * Improvements over basic text extraction:
 * 1. Semantic HTML5 prioritisation (article, main, nav, aside)
 * 2. Better list and table structure preservation
 * 3. Link context preservation with [text](url) format
 * 4. Metadata extraction (Open Graph, JSON-LD, meta tags)
 * 5. Code block detection and preservation
 * 6. Image alt text and figure captions
 * 7. Readability scoring and main content detection
 */

/**
 * Main entry point - extracts enhanced page content
 * @returns {Promise<string>} Formatted page content with metadata
 */
async function getEnhancedPageContent() {
  const metadata = extractPageMetadata();

  const cleanedDOM = await getDocumentContentFiltered();
  const mainContent = detectMainContent(cleanedDOM);
  metadata.coverage = buildCoverage(describeContentScope(mainContent), mainContent || cleanedDOM);
  const structure = extractEnhancedTextStructure(mainContent || cleanedDOM);
  return formatEnhancedPageContent(structure, metadata);
}

/**
 * Extract page metadata (Open Graph, JSON-LD, meta tags)
 */
function extractPageMetadata() {
  const metadata = {
    title: document.title || '',
    url: document.location.href,
    description: '',
    author: '',
    publishedDate: '',
    keywords: [],
    type: '',
    siteName: '',
    language: document.documentElement.lang || 'en'
  };

  // Open Graph tags
  const ogTags = {
    'og:title': 'title',
    'og:description': 'description',
    'og:type': 'type',
    'og:site_name': 'siteName',
    'article:author': 'author',
    'article:published_time': 'publishedDate'
  };

  for (const [ogProperty, metaKey] of Object.entries(ogTags)) {
    const element = document.querySelector(`meta[property="${ogProperty}"]`);
    if (element?.content) {
      metadata[metaKey] = element.content;
    }
  }

  // Standard meta tags
  const metaDesc = document.querySelector('meta[name="description"]');
  if (metaDesc?.content && !metadata.description) {
    metadata.description = metaDesc.content;
  }

  const metaAuthor = document.querySelector('meta[name="author"]');
  if (metaAuthor?.content && !metadata.author) {
    metadata.author = metaAuthor.content;
  }

  const metaKeywords = document.querySelector('meta[name="keywords"]');
  if (metaKeywords?.content) {
    metadata.keywords = metaKeywords.content.split(',').map(k => k.trim());
  }

  // JSON-LD structured data
  try {
    const jsonLdScripts = document.querySelectorAll('script[type="application/ld+json"]');
    for (const script of jsonLdScripts) {
      const data = JSON.parse(script.textContent);
      if (data['@type'] === 'Article' || data['@type'] === 'NewsArticle') {
        metadata.author = metadata.author || data.author?.name || '';
        metadata.publishedDate = metadata.publishedDate || data.datePublished || '';
        metadata.description = metadata.description || data.description || '';
      }
    }
  } catch (err) {
    console.debug(`>>> ${manifest?.name ?? ''} - Failed to parse JSON-LD:`, err);
  }

  return metadata;
}

/**
 * Approximate text size by summing collapsed non-blank text nodes without
 * trimming their boundary spaces; blank nodes count zero and no joined copy
 * is built. Script, style, noscript and template text is excluded.
 */
function countTextCharacters(root) {
  if (!root) return 0;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let count = 0;
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (node.parentElement?.closest('script, style, noscript, template')) continue;
    const text = node.nodeValue.replace(/[ \t\n\r\f]+/g, ' ');
    if (text.trim()) count += text.length;
  }
  return count;
}

function getVisiblePageCharacters() {
  const text = document.body?.innerText;
  return text === undefined || text === null
    ? countTextCharacters(document.body)
    : text.replace(/[ \t\n\r\f]+/g, ' ').trim().length;
}

function describeContentScope(region) {
  if (!region) return 'whole page (no main content region detected)';
  const tag = region.tagName.toLowerCase();
  return `main content region (<${tag}${region.id ? `#${region.id}` : ''}>)`;
}

/**
 * Counts the filtered clone, so extracted characters reflect both region
 * selection and removal of hidden or user-filtered elements.
 */
function buildCoverage(scope, root) {
  return { scope, extractedChars: countTextCharacters(root), visibleChars: getVisiblePageCharacters() };
}

/**
 * Detect main content area using semantic HTML and common content selectors.
 * Returns null when no trusted region exists, so callers keep the whole
 * cleaned body instead of guessing a single block (e.g. one comment of a thread).
 * @param {HTMLElement} domClone - Cleaned DOM clone
 * @returns {HTMLElement|null} Main content element or null
 */
function detectMainContent(domClone) {
  const contentSelectors = [
    'main',
    '[role="main"]',
    'article',
    '#content',
    '#main-content',
    '.main-content',
    '.article-content',
    '.post-content',
    '.entry-content',
    '.page-content'
  ];

  for (const selector of contentSelectors) {
    const outermost = Array.from(domClone.querySelectorAll(selector))
      .filter(el => {
        const enclosing = el.parentElement?.closest(selector);
        return !enclosing || enclosing === domClone;
      });
    if (outermost.length > 0) {
      const region = lowestCommonAncestor(outermost);
      return region === domClone ? null : region;
    }
  }

  return null;
}

/**
 * Smallest element containing all given elements, so sibling regions
 * (several articles or comments) are kept together.
 */
function lowestCommonAncestor(elements) {
  let ancestor = elements[0];
  while (ancestor && !elements.every(el => ancestor.contains(el))) {
    ancestor = ancestor.parentElement;
  }
  return ancestor;
}

/**
 * True when a structured ancestor (list, table, code block, caption) has
 * already been extracted, so its descendants are not emitted a second time.
 */
function isInsideProcessedElement(node, processedElements, root) {
  let ancestor = node.parentElement;
  while (ancestor && ancestor !== root) {
    if (processedElements.has(ancestor)) return true;
    ancestor = ancestor.parentElement;
  }
  return false;
}

/**
 * Distinguishes data tables from layout tables (Readability-style rules), so
 * page layout built from tables is walked as text instead of being flattened.
 * Limitation: unheaded tables of 10 cells or fewer are read as text, and layout
 * tables that use header cells are rendered as Markdown tables.
 */
function isDataTable(table) {
  const role = table.getAttribute('role');
  if (role === 'presentation' || role === 'none') return false;
  if (table.querySelector('table')) return false;
  if (table.querySelector('caption, thead, th, colgroup, col, tfoot')) return true;

  const rows = table.rows.length;
  const columns = Math.max(0, ...Array.from(table.rows, row => row.cells.length));
  if (rows <= 1 || columns <= 1) return false;
  return rows >= 10 || columns > 4 || rows * columns > 10;
}

const INLINE_FALLBACK_TAGS = new Set([
  'A', 'ABBR', 'B', 'BDI', 'BDO', 'BIG', 'CITE', 'CODE', 'DATA', 'DEL', 'DFN',
  'EM', 'FONT', 'I', 'INS', 'KBD', 'LABEL', 'MARK', 'NOBR', 'Q', 'RP', 'RT',
  'RUBY', 'S', 'SAMP', 'SMALL', 'SPAN', 'STRIKE', 'STRONG', 'SUB', 'SUP',
  'TIME', 'TT', 'U', 'VAR', 'WBR', 'IMG', 'PICTURE', 'SVG', 'BUTTON', 'INPUT',
  'SELECT', 'TEXTAREA'
]);

function isInlineLevelElement(element) {
  const display = typeof getClonedElementDisplay === 'function' ? getClonedElementDisplay(element) : undefined;
  if (typeof display === 'string' && display) {
    return display.startsWith('inline') || display === 'contents' || display.startsWith('ruby');
  }
  const tag = element.tagName.toUpperCase();
  return INLINE_FALLBACK_TAGS.has(tag) || tag.includes('-');
}

function getBlockContainer(node, root) {
  let ancestor = node.parentElement;
  while (ancestor && ancestor !== root && isInlineLevelElement(ancestor)) {
    ancestor = ancestor.parentElement;
  }
  return ancestor || root;
}

const TRACKING_PARAMETER_NAMES = new Set([
  'gclid', 'gclsrc', 'dclid', 'gbraid', 'wbraid', 'fbclid', 'msclkid', 'yclid',
  'twclid', 'ttclid', 'igshid', 'mc_cid', 'mc_eid', '_hsenc', '_hsmi', 'mkt_tok',
  'vero_id', 'trk', 'trkInfo', 'lipi', 'eBP', 'at_medium', 'at_campaign',
  'at_campaign_type', 'at_objective', 'at_link_origin', 'at_ptr_name', 'at_ptr_type',
  'at_bbc_team', 'at_format'
]);
const SIGNATURE_PARAMETER_PATTERN = /^(x-amz-|x-goog-)?(signature|sig|hmac)$/i;
const OPAQUE_TRACKING_ID_PATTERN = /^[A-Za-z0-9+/_-]{22}==$/;

function isTrackingParameter(name, value) {
  if (name.startsWith('utm_') || TRACKING_PARAMETER_NAMES.has(name)) return true;
  if (name !== 'trackingId' && name !== 'refId') return false;
  let decoded;
  try {
    decoded = decodeURIComponent(value);
  } catch {
    return false;
  }
  return OPAQUE_TRACKING_ID_PATTERN.test(decoded);
}

function formatLinkAddress(href) {
  let url;
  try {
    url = new URL(href, document.location.href);
  } catch {
    return href;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return url.href;
  const rawHref = url.href;
  const queryIndex = rawHref.indexOf('?');
  const hashIndex = rawHref.indexOf('#');
  const search = queryIndex !== -1 && (hashIndex === -1 || queryIndex < hashIndex)
    ? rawHref.slice(queryIndex, hashIndex === -1 ? undefined : hashIndex)
    : '';
  const pairs = search.length > 1 ? search.slice(1).split('&') : [];
  const names = pairs.map(pair => {
    const equals = pair.indexOf('=');
    return equals === -1 ? pair : pair.slice(0, equals);
  });
  if (names.some(name => SIGNATURE_PARAMETER_PATTERN.test(name))) return rawHref;
  const kept = pairs.filter((pair, index) => {
    const equals = pair.indexOf('=');
    const value = equals === -1 ? '' : pair.slice(equals + 1);
    return !isTrackingParameter(names[index], value);
  });
  const queryChanged = kept.length !== pairs.length;
  let fragment = '';
  if (hashIndex !== -1) {
    const hash = rawHref.slice(hashIndex);
    const directive = hash.indexOf(':~:text=');
    if (directive === -1) fragment = hash;
    else if (directive > 1) fragment = hash.slice(0, directive);
  }
  const fragmentChanged = fragment !== (hashIndex === -1 ? '' : rawHref.slice(hashIndex));
  if (!queryChanged && !fragmentChanged) return rawHref;
  const query = queryChanged ? (kept.length ? `?${kept.join('&')}` : '') : search;
  const prefixEnd = queryIndex !== -1 ? queryIndex : (hashIndex === -1 ? rawHref.length : hashIndex);
  return rawHref.slice(0, prefixEnd) + query + fragment;
}

function renderInlineLine(segments) {
  const wrap = (text, render) => {
    const trimmed = text.trim();
    if (!trimmed) return text;
    return (text.startsWith(' ') ? ' ' : '') + render(trimmed) + (text.endsWith(' ') ? ' ' : '');
  };
  const pieces = [];
  for (let i = 0; i < segments.length; i++) {
    const { anchor, codeElement } = segments[i];
    let text = segments[i].text;
    if (codeElement) {
      while (i + 1 < segments.length && segments[i + 1].codeElement === codeElement) {
        text += segments[++i].text;
      }
      text = wrap(text, value => `\`${value}\``);
    }
    pieces.push({ text, anchor });
  }
  const rendered = [];
  for (let i = 0; i < pieces.length; i++) {
    const { anchor } = pieces[i];
    let text = pieces[i].text;
    if (anchor) {
      while (i + 1 < pieces.length && pieces[i + 1].anchor === anchor) {
        text += pieces[++i].text;
      }
      text = wrap(text, value => `[${value}](${formatLinkAddress(anchor.getAttribute('href'))})`);
    }
    rendered.push(text);
  }
  return rendered.join('').replace(/[ \t\n\r\f]+/g, ' ').trim();
}

/**
 * Enhanced text structure extraction with better formatting
 * @param {HTMLElement} domClone - Cleaned DOM
 * @returns {Array} Structure with sections, metadata, and formatted content
 */
function extractEnhancedTextStructure(domClone) {
  const structure = [];
  let currentSection = {
    level: 0,
    title: '',
    content: [],
    lists: [],
    tables: [],
    codeBlocks: [],
    images: [],
    blocks: []
  };

  const walker = document.createTreeWalker(
    domClone,
    NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT
  );

  const processedElements = new WeakSet();

  let lineSegments = [];
  let lineContainer = null;
  let lineHeading = null;
  let currentHeadingElement = null;

  function flushLine() {
    const text = renderInlineLine(lineSegments);
    const heading = lineHeading;
    lineSegments = [];
    lineContainer = null;
    lineHeading = null;
    if (!text) return;
    if (heading) {
      if (heading === currentHeadingElement) {
        currentSection.title += ` ${text}`;
      } else {
        if (currentSection.title || currentSection.content.length > 0 || currentSection.lists.length > 0 ||
            currentSection.tables.length > 0 || currentSection.codeBlocks.length > 0 ||
            currentSection.images.length > 0) {
          structure.push(currentSection);
        }
        const level = parseInt(heading.tagName.charAt(1));
        currentSection = {
          level,
          title: text,
          content: [],
          lists: [],
          tables: [],
          codeBlocks: [],
          images: [],
          blocks: []
        };
        currentHeadingElement = heading;
      }
    } else {
      currentSection.content.push(text);
      currentSection.blocks.push({ type: 'text', text });
    }
  }

  while (walker.nextNode()) {
    const node = walker.currentNode;

    if (node.nodeType === Node.ELEMENT_NODE) {
      const tag = node.tagName;

      if (isInsideProcessedElement(node, processedElements, domClone)) continue;

      if (!isInlineLevelElement(node) || tag === 'BR') flushLine();

      // Handle lists
      if (tag === 'UL' || tag === 'OL') {
        flushLine();
        const currentList = extractList(node);
        const list = { type: tag, items: currentList };
        currentSection.lists.push(list);
        currentSection.blocks.push({ type: 'list', list });
        processedElements.add(node);
        continue;
      }

      // Handle tables
      if (tag === 'TABLE' && isDataTable(node)) {
        flushLine();
        const currentTable = extractTable(node);
        currentSection.tables.push(currentTable);
        currentSection.blocks.push({ type: 'table', table: currentTable });
        processedElements.add(node);
        continue;
      }

      // Handle code blocks
      if (tag === 'PRE' || tag === 'CODE') {
        if (tag === 'CODE' && isInlineLevelElement(node)) continue;
        flushLine();
        const code = node.textContent?.trim();
        if (code) {
          const block = {
            language: node.className?.replace('language-', '') || 'plaintext',
            code: code
          };
          currentSection.codeBlocks.push(block);
          currentSection.blocks.push({ type: 'code', block });
          processedElements.add(node);
        }
        continue;
      }

      // Handle images with alt text
      if (tag === 'IMG') {
        const alt = node.getAttribute('alt');
        const src = node.getAttribute('src');
        if (alt) flushLine();
        if (alt || src) {
          const image = { alt: alt || '', src: src || '' };
          currentSection.images.push(image);
          currentSection.blocks.push({ type: 'image', image });
        }
        continue;
      }

      // Handle figure captions
      if (tag === 'FIGCAPTION') {
        flushLine();
        const caption = node.textContent?.trim();
        if (caption) {
          const text = `[Figure: ${caption}]`;
          currentSection.content.push(text);
          currentSection.blocks.push({ type: 'text', text });
          processedElements.add(node);
        }
        continue;
      }

      continue;
    }

    // Text nodes
    if (node.nodeType === Node.TEXT_NODE) {
      if (isInsideProcessedElement(node, processedElements, domClone)) continue;

      const parent = node.parentElement;
      let text = node.nodeValue.replace(/<!\[CDATA\[|\]\]>/g, '').replace(/[ \t\n\r\f]+/g, ' ');
      const container = getBlockContainer(node, domClone);
      const blank = !text || text === ' ';
      if (blank) {
        if (!lineSegments.length || container !== lineContainer) continue;
        text = ' ';
      } else {
        if (!hasVisibleText(node)) continue;
        const ariaContext = getARIAContext(parent, domClone);
        if (ariaContext === null) continue;
        if (ariaContext) text = ariaContext + text;
        if (lineSegments.length > 0 && container !== lineContainer) flushLine();
        lineContainer = container;
        if (!lineSegments.length) {
          const heading = parent.closest('h1,h2,h3,h4,h5,h6');
          lineHeading = heading && domClone.contains(heading) ? heading : null;
        }
      }

      let anchor = parent.closest('a[href]');
      const href = anchor?.getAttribute('href');
      if (!anchor || !domClone.contains(anchor) || !href || href.startsWith('javascript:') || href.startsWith('#')) {
        anchor = null;
      }
      let codeElement = parent.closest('code');
      if (codeElement && !domClone.contains(codeElement)) codeElement = null;
      lineSegments.push({ text, anchor, codeElement });
    }
  }

  flushLine();
  if (currentSection.title || currentSection.content.length > 0 || currentSection.lists.length > 0 ||
      currentSection.tables.length > 0 || currentSection.codeBlocks.length > 0 ||
      currentSection.images.length > 0) {
    structure.push(currentSection);
  }

  return structure;
}

/**
 * Extract list items with hierarchy.
 * Limitation: structured content inside a list item (code blocks, tables) is
 * flattened into the item text; the text is retained but not formatted.
 */
function extractList(listElement) {
  const items = [];
  const listItems = Array.from(listElement.children).filter(child => child.tagName === 'LI');

  listItems.forEach(li => {
    const clone = li.cloneNode(true);
    const nestedLists = clone.querySelectorAll('ul, ol');
    nestedLists.forEach(nl => nl.remove());

    const text = clone.textContent?.trim() || '';

    // Descendants of an extracted list are not walked again, so every list owned
    // by this item (sibling or wrapped) must be extracted here.
    const ownedLists = Array.from(li.querySelectorAll('ul, ol'))
      .filter(nl => nl.parentElement?.closest('li') === li);
    const nested = ownedLists.flatMap(nl => extractList(nl));
    const item = { text };

    if (nested.length > 0) {
      item.nested = nested;
    }

    if (text || item.nested) {
      items.push(item);
    }
  });

  return items;
}

/**
 * Extract table data in markdown-friendly format
 */
function extractTable(tableElement) {
  const rows = [];

  const headerRows = tableElement.querySelectorAll('thead tr');
  const bodyRows = tableElement.querySelectorAll('tbody tr');
  const hasTbody = tableElement.querySelector('tbody') !== null;
  const orphanRows = hasTbody ? [] : tableElement.querySelectorAll(':scope > tr');

  const allRows = [...headerRows, ...bodyRows, ...orphanRows];

  allRows.forEach(tr => {
    const cells = tr.querySelectorAll('th, td');
    const row = Array.from(cells).map(cell => cell.textContent?.trim() || '');
    if (row.some(cell => cell)) {
      rows.push(row);
    }
  });

  return {
    hasHeader: headerRows.length > 0,
    rows
  };
}

/**
 * Format lists in readable text format
 */
function formatList(items, indent = 0, ordered = false) {
  const prefix = '  '.repeat(indent);
  const lines = [];

  items.forEach((item, index) => {
    const bullet = ordered ? `${index + 1}.` : '-';
    lines.push(`${prefix}${bullet} ${item.text}`);

    if (item.nested?.length > 0) {
      lines.push(...formatList(item.nested, indent + 1, ordered));
    }
  });

  return lines;
}

/**
 * Format table in markdown-style format
 */
function formatTable(table) {
  if (table.rows.length === 0) return '';

  const lines = [];
  const colCount = Math.max(...table.rows.map(row => row.length));

  // Ensure all rows have the same number of columns
  const normalised = table.rows.map(row => {
    const padded = [...row];
    while (padded.length < colCount) padded.push('');
    return padded;
  });

  // Add header separator if table has header
  if (table.hasHeader && normalised.length > 0) {
    lines.push('| ' + normalised[0].join(' | ') + ' |');
    lines.push('| ' + Array(colCount).fill('---').join(' | ') + ' |');

    normalised.slice(1).forEach(row => {
      lines.push('| ' + row.join(' | ') + ' |');
    });
  } else {
    normalised.forEach(row => {
      lines.push('| ' + row.join(' | ') + ' |');
    });
  }

  return lines.join('\n');
}

function getSectionBlocks(section) {
  if (Array.isArray(section.blocks)) return section.blocks;

  return [
    ...(section.images ?? []).map(image => ({ type: 'image', image })),
    ...(section.content ?? []).map(text => ({ type: 'text', text })),
    ...(section.lists ?? []).map(list => ({ type: 'list', list })),
    ...(section.tables ?? []).map(table => ({ type: 'table', table })),
    ...(section.codeBlocks ?? []).map(block => ({ type: 'code', block }))
  ];
}

/**
 * Format the complete page content with metadata and structure
 */
function formatEnhancedPageContent(structure, metadata) {
  const parts = [];

  // Metadata header
  parts.push('=== PAGE METADATA ===');
  parts.push(`URL: ${metadata.url}`);
  parts.push(`Title: ${metadata.title}`);

  if (metadata.description) {
    parts.push(`Description: ${metadata.description}`);
  }

  if (metadata.author) {
    parts.push(`Author: ${metadata.author}`);
  }

  if (metadata.publishedDate) {
    parts.push(`Published: ${metadata.publishedDate}`);
  }

  if (metadata.keywords.length > 0) {
    parts.push(`Keywords: ${metadata.keywords.join(', ')}`);
  }

  if (metadata.type) {
    parts.push(`Type: ${metadata.type}`);
  }

  if (metadata.coverage) {
    const { scope, extractedChars, visibleChars } = metadata.coverage;
    parts.push(`Content scope: ${scope}`);
    if (Number.isFinite(extractedChars) && Number.isFinite(visibleChars) && visibleChars > 0) {
      const pct = Math.min(100, Math.round(extractedChars / visibleChars * 100));
      parts.push(`Coverage: ${extractedChars} of ${visibleChars} visible page characters (${pct}%)`);
      if (pct < 50) {
        parts.push('Coverage note: most of the visible page is not included in this extract.');
      }
    }
  }

  parts.push('');
  parts.push('=== PAGE CONTENT ===');
  parts.push('');

  // Format sections
  structure.forEach(section => {
    if (section.title) {
      const hashes = '#'.repeat(section.level || 2);
      parts.push(`${hashes} ${section.title}`);
      parts.push('');
    }

    const lineBuffer = [];
    const flush = () => {
      if (lineBuffer.length === 0) return;
      parts.push(lineBuffer.join('\n'));
      parts.push('');
      lineBuffer.length = 0;
    };

    getSectionBlocks(section).forEach(block => {
      if (block.type === 'text') {
        lineBuffer.push(block.text);
      } else if (block.type === 'image') {
        if (block.image.alt) lineBuffer.push(`[Image: ${block.image.alt}]`);
      } else if (block.type === 'list') {
        flush();
        parts.push(formatList(block.list.items, 0, block.list.type === 'OL').join('\n'));
        parts.push('');
      } else if (block.type === 'table') {
        flush();
        parts.push(formatTable(block.table));
        parts.push('');
      } else if (block.type === 'code') {
        flush();
        parts.push('```' + block.block.language);
        parts.push(block.block.code);
        parts.push('```');
        parts.push('');
      }
    });
    flush();
  });

  parts.push('=== END OF PAGE CONTENT ===');

  return parts.join('\n');
}

/**
 * Extract special elements (used for planning/preview)
 */
function extractSpecialElements(domClone) {
  return {
    lists: domClone.querySelectorAll('ul, ol').length,
    tables: domClone.querySelectorAll('table').length,
    codeBlocks: domClone.querySelectorAll('pre, code').length,
    images: domClone.querySelectorAll('img[alt]').length,
    links: domClone.querySelectorAll('a[href]').length
  };
}

// ============================================================================
// SELECTIVE EXTRACTION FUNCTIONS FOR INTERNAL TOOLS
// ============================================================================

/**
 * Get page structure summary with metadata and element counts
 * Used by internal tool: get_page_structure
 * @returns {Promise<Object>} Structure summary with metadata and counts
 */
async function getPageStructureSummary() {
  const metadata = extractPageMetadata();
  const cleanedDOM = await getDocumentContentFiltered();
  const specialElements = extractSpecialElements(cleanedDOM);
  const structure = extractEnhancedTextStructure(cleanedDOM);

  const mainContent = detectMainContent(cleanedDOM);
  const hasMainContent = !!mainContent;

  return {
    metadata: {
      url: metadata.url,
      title: metadata.title,
      description: metadata.description,
      author: metadata.author,
      publishedDate: metadata.publishedDate,
      type: metadata.type,
      language: metadata.language
    },
    structure: {
      sections: structure.length,
      lists: specialElements.lists,
      tables: specialElements.tables,
      codeBlocks: specialElements.codeBlocks,
      images: specialElements.images,
      links: specialElements.links,
      hasMainContent: hasMainContent
    },
    summary: `Page has ${structure.length} sections, ${specialElements.lists} lists, ${specialElements.tables} tables, ${specialElements.codeBlocks} code blocks, ${specialElements.images} images with alt text, and ${specialElements.links} links.`
  };
}

/**
 * Get all or specific tables from the page
 * Used by internal tool: get_page_tables
 * @param {number|null} tableIndex - Optional specific table index (0-based)
 * @returns {Promise<string>} Formatted tables in markdown
 */
async function getPageTables(tableIndex = null) {
  const tables = document.querySelectorAll('table');

  if (tables.length === 0) {
    return 'No tables found on this page.';
  }

  if (tableIndex !== null && tableIndex !== undefined) {
    if (tableIndex < 0 || tableIndex >= tables.length) {
      return `Invalid table index ${tableIndex}. Page has ${tables.length} table(s). Use index 0 to ${tables.length - 1}.`;
    }

    const table = tables[tableIndex];
    const extracted = extractTable(table);
    const formatted = formatTable(extracted);
    return `Table ${tableIndex + 1} of ${tables.length}:\n\n${formatted}`;
  }

  // Return all tables
  const results = [];
  tables.forEach((table, i) => {
    const extracted = extractTable(table);
    const formatted = formatTable(extracted);
    results.push(`Table ${i + 1} of ${tables.length}:\n${formatted}`);
  });

  return results.join('\n\n');
}

/**
 * Get all or specific lists from the page
 * Used by internal tool: get_page_lists
 * @param {number|null} listIndex - Optional specific list index (0-based)
 * @returns {Promise<string>} Formatted lists
 */
async function getPageLists(listIndex = null) {
  const lists = document.querySelectorAll('ul, ol');

  if (lists.length === 0) {
    return 'No lists found on this page.';
  }

  if (listIndex !== null && listIndex !== undefined) {
    if (listIndex < 0 || listIndex >= lists.length) {
      return `Invalid list index ${listIndex}. Page has ${lists.length} list(s). Use index 0 to ${lists.length - 1}.`;
    }

    const list = lists[listIndex];
    const extracted = extractList(list);
    const formatted = formatList(extracted, 0, list.tagName === 'OL');
    const type = list.tagName === 'OL' ? 'Ordered' : 'Unordered';
    return `${type} List ${listIndex + 1} of ${lists.length}:\n\n${formatted.join('\n')}`;
  }

  // Return all lists
  const results = [];
  lists.forEach((list, i) => {
    const extracted = extractList(list);
    const formatted = formatList(extracted, 0, list.tagName === 'OL');
    const type = list.tagName === 'OL' ? 'Ordered' : 'Unordered';
    results.push(`${type} List ${i + 1} of ${lists.length}:\n${formatted.join('\n')}`);
  });

  return results.join('\n\n');
}

/**
 * Get all or specific code blocks from the page
 * Used by internal tool: get_page_code_blocks
 * @param {number|null} blockIndex - Optional specific code block index (0-based)
 * @returns {Promise<string>} Formatted code blocks
 */
async function getPageCodeBlocks(blockIndex = null) {
  const codeBlocks = document.querySelectorAll('pre, code');

  if (codeBlocks.length === 0) {
    return 'No code blocks found on this page.';
  }

  if (blockIndex !== null && blockIndex !== undefined) {
    if (blockIndex < 0 || blockIndex >= codeBlocks.length) {
      return `Invalid code block index ${blockIndex}. Page has ${codeBlocks.length} code block(s). Use index 0 to ${codeBlocks.length - 1}.`;
    }

    const block = codeBlocks[blockIndex];
    const language = block.className?.replace('language-', '') || 'plaintext';
    const code = block.textContent?.trim() || '';
    return `Code Block ${blockIndex + 1} of ${codeBlocks.length} (${language}):\n\`\`\`${language}\n${code}\n\`\`\``;
  }

  // Return all code blocks
  const results = [];
  codeBlocks.forEach((block, i) => {
    const language = block.className?.replace('language-', '') || 'plaintext';
    const code = block.textContent?.trim() || '';
    results.push(`Code Block ${i + 1} of ${codeBlocks.length} (${language}):\n\`\`\`${language}\n${code}\n\`\`\``);
  });

  return results.join('\n\n');
}

/**
 * Get page metadata only
 * Used by internal tool: get_page_metadata
 * @returns {string} Formatted metadata
 */
function getPageMetadataFormatted() {
  const metadata = extractPageMetadata();

  const parts = [];
  parts.push('=== PAGE METADATA ===');
  parts.push(`URL: ${metadata.url}`);
  parts.push(`Title: ${metadata.title}`);

  if (metadata.description) parts.push(`Description: ${metadata.description}`);
  if (metadata.author) parts.push(`Author: ${metadata.author}`);
  if (metadata.publishedDate) parts.push(`Published: ${metadata.publishedDate}`);
  if (metadata.type) parts.push(`Type: ${metadata.type}`);
  if (metadata.siteName) parts.push(`Site: ${metadata.siteName}`);
  if (metadata.language) parts.push(`Language: ${metadata.language}`);
  if (metadata.keywords.length > 0) parts.push(`Keywords: ${metadata.keywords.join(', ')}`);

  return parts.join('\n');
}

/**
 * Get main content area only (article/blog post without navigation/sidebar)
 * Used by internal tool: get_main_content
 * @returns {Promise<string>} Main content text
 */
async function getMainContentOnly() {
  const cleanedDOM = await getDocumentContentFiltered();
  const mainContent = detectMainContent(cleanedDOM);

  const structure = extractEnhancedTextStructure(mainContent || cleanedDOM);
  const metadata = extractPageMetadata();
  metadata.coverage = buildCoverage(describeContentScope(mainContent), mainContent || cleanedDOM);
  const formatted = formatEnhancedPageContent(structure, metadata);

  if (mainContent) return formatted;
  return `CONTENT SCOPE: whole page (no main content region detected)\n${formatted}`;
}

// Global debug helpers for console testing
globalThis.contentExtractorHelpers = {
  /**
   * Test basic extraction (now uses enhanced extractor)
   * Usage: await contentExtractorHelpers.testBasic()
   */
  async testBasic() {
    if (typeof getEnhancedPageContent !== 'function') {
      return 'Error: getEnhancedPageContent() not available. Are you on a valid page?';
    }
    const result = await getEnhancedPageContent();
    console.log('=== BASIC EXTRACTION (using enhanced) ===');
    console.log(result);
    return result;
  },

  /**
   * Test enhanced extraction (new method)
   * Usage: await contentExtractorHelpers.testEnhanced()
   */
  async testEnhanced() {
    const result = await getEnhancedPageContent();
    console.log('=== ENHANCED EXTRACTION ===');
    console.log(result);
    return result;
  },

  /**
   * Compare both methods side by side (Note: both now use enhanced extractor)
   * Usage: await contentExtractorHelpers.compare()
   */
  async compare() {
    console.log('\n🔍 Note: Both methods now use enhanced extractor\n');

    const basic = typeof getEnhancedPageContent === 'function'
      ? await getEnhancedPageContent()
      : 'Basic extraction not available';
    const enhanced = await getEnhancedPageContent();

    console.log('📊 COMPARISON RESULTS:');
    console.log(`Via getEnhancedPageContent(): ${basic.length} chars`);
    console.log(`Via getEnhancedPageContent(): ${enhanced.length} chars`);
    console.log(`Note: Both should be identical as they use the same extractor`);

    console.group('=== OUTPUT VIA getEnhancedPageContent() ===');
    console.log(basic.substring(0, 2000) + (basic.length > 2000 ? '\n... (truncated)' : ''));
    console.groupEnd();

    console.group('=== OUTPUT VIA getEnhancedPageContent() ===');
    console.log(enhanced.substring(0, 2000) + (enhanced.length > 2000 ? '\n... (truncated)' : ''));
    console.groupEnd();

    return { basic, enhanced };
  },

  /**
   * Extract and show only metadata
   * Usage: contentExtractorHelpers.metadata()
   */
  metadata() {
    const metadata = extractPageMetadata();
    console.log('=== PAGE METADATA ===');
    console.table(metadata);
    return metadata;
  },

  /**
   * Detect and show main content area
   * Usage: await contentExtractorHelpers.mainContent()
   */
  async mainContent() {
    const cleanedDOM = await getDocumentContentFiltered();
    const main = detectMainContent(cleanedDOM);

    console.log('=== MAIN CONTENT DETECTION ===');
    if (main) {
      console.log('✅ Main content found:', main.tagName, main.className || main.id || '(no class/id)');
      console.log('Text length:', main.textContent?.length || 0, 'chars');
      console.log('Paragraphs:', main.querySelectorAll('p').length);
      console.log('Headings:', main.querySelectorAll('h1,h2,h3,h4,h5,h6').length);

      // Highlight it on the page temporarily
      const original = main.style.outline;
      main.style.outline = '3px solid red';
      setTimeout(() => { main.style.outline = original; }, 3000);
      console.log('🔴 Main content highlighted in red for 3 seconds');
    } else {
      console.log('❌ No main content detected, will use full body');
    }

    return main;
  },

  /**
   * Show statistics about page structure
   * Usage: await contentExtractorHelpers.stats()
   */
  async stats() {
    const cleanedDOM = await getDocumentContentFiltered();
    const specialElements = extractSpecialElements(cleanedDOM);
    const structure = extractEnhancedTextStructure(cleanedDOM);

    const stats = {
      elements: specialElements,
      sections: structure.length,
      totalLists: structure.reduce((sum, s) => sum + s.lists.length, 0),
      totalTables: structure.reduce((sum, s) => sum + s.tables.length, 0),
      totalCodeBlocks: structure.reduce((sum, s) => sum + s.codeBlocks.length, 0),
      totalImages: structure.reduce((sum, s) => sum + s.images.length, 0),
      totalContent: structure.reduce((sum, s) => sum + s.content.length, 0)
    };

    console.log('=== PAGE STRUCTURE STATISTICS ===');
    console.table(stats);
    return stats;
  },

  /**
   * Test list extraction
   * Usage: contentExtractorHelpers.testLists()
   */
  testLists() {
    const lists = document.querySelectorAll('ul, ol');
    console.log(`=== FOUND ${lists.length} LISTS ===`);

    lists.forEach((list, i) => {
      console.group(`List ${i + 1} (${list.tagName})`);
      const extracted = extractList(list);
      const formatted = formatList(extracted, 0, list.tagName === 'OL');
      console.log(formatted.join('\n'));
      console.groupEnd();
    });

    return lists.length;
  },

  /**
   * Test table extraction
   * Usage: contentExtractorHelpers.testTables()
   */
  testTables() {
    const tables = document.querySelectorAll('table');
    console.log(`=== FOUND ${tables.length} TABLES ===`);

    tables.forEach((table, i) => {
      console.group(`Table ${i + 1}`);
      const extracted = extractTable(table);
      const formatted = formatTable(extracted);
      console.log(formatted);
      console.groupEnd();
    });

    return tables.length;
  },

  /**
   * Test code block extraction
   * Usage: contentExtractorHelpers.testCodeBlocks()
   */
  testCodeBlocks() {
    const codeBlocks = document.querySelectorAll('pre, code');
    console.log(`=== FOUND ${codeBlocks.length} CODE BLOCKS ===`);

    codeBlocks.forEach((block, i) => {
      console.group(`Code Block ${i + 1} (${block.tagName})`);
      console.log('Language:', block.className?.replace('language-', '') || 'plaintext');
      console.log('Content:', block.textContent?.substring(0, 200) + (block.textContent?.length > 200 ? '...' : ''));
      console.groupEnd();
    });

    return codeBlocks.length;
  },

  /**
   * Test image extraction
   * Usage: contentExtractorHelpers.testImages()
   */
  testImages() {
    const images = document.querySelectorAll('img');
    console.log(`=== FOUND ${images.length} IMAGES ===`);

    const withAlt = Array.from(images).filter(img => img.alt);
    console.log(`Images with alt text: ${withAlt.length}`);

    withAlt.forEach((img, i) => {
      console.log(`${i + 1}. [${img.alt}] - ${img.src}`);
    });

    return { total: images.length, withAlt: withAlt.length };
  },

  /**
   * Show filtering configuration and test selectors
   * Usage: await contentExtractorHelpers.testFilters()
   */
  async testFilters() {
    console.log('=== CONTENT FILTERING DEBUG ===');

    const filterConfig = await loadFilteringConfig();
    console.log('Filter config:', filterConfig);
    console.log('Enabled:', filterConfig?.enabled);
    console.log('Selectors:', filterConfig?.selectors);

    if (!filterConfig?.selectors || filterConfig.selectors.length === 0) {
      console.warn('⚠️ No selectors configured!');
      return filterConfig;
    }

    // Test each selector individually
    console.log('\n=== TESTING EACH SELECTOR ===');
    filterConfig.selectors.forEach((selector, i) => {
      try {
        const matches = document.querySelectorAll(selector);
        console.log(`${i + 1}. "${selector}" → ${matches.length} matches`);
        if (matches.length > 0) {
          console.log('   First match:', matches[0]);
        }
      } catch (err) {
        console.error(`${i + 1}. "${selector}" → ERROR:`, err.message);
      }
    });

    // Test combined selector
    console.log('\n=== TESTING COMBINED SELECTOR ===');
    try {
      const combined = filterConfig.selectors.join(',');
      const matches = document.querySelectorAll(combined);
      console.log(`Combined selector: ${matches.length} matches`);
      console.log('Combined string:', combined);
    } catch (err) {
      console.error('Combined selector ERROR:', err);
    }

    // Test on cloned DOM
    console.log('\n=== TESTING ON CLONED DOM ===');
    const domClone = document.body.cloneNode(true);
    try {
      const combined = filterConfig.selectors.join(',');
      const matchesInClone = domClone.querySelectorAll(combined);
      console.log(`Matches in clone before removal: ${matchesInClone.length}`);
      matchesInClone.forEach(e => e.remove());
      const matchesAfter = domClone.querySelectorAll(combined);
      console.log(`Matches in clone after removal: ${matchesAfter.length}`);
    } catch (err) {
      console.error('Clone test ERROR:', err);
    }

    return filterConfig;
  },

  /**
   * Show help/available commands
   * Usage: contentExtractorHelpers.help()
   */
  help() {
    console.log(`
╔════════════════════════════════════════════════════════════╗
║         ENHANCED CONTENT EXTRACTOR - DEBUG HELPERS         ║
╠════════════════════════════════════════════════════════════╣
║                                                            ║
║  Quick Testing:                                            ║
║  • await contentExtractorHelpers.testBasic()               ║
║    → Test current extraction method                        ║
║                                                            ║
║  • await contentExtractorHelpers.testEnhanced()            ║
║    → Test new enhanced extraction                          ║
║                                                            ║
║  • await contentExtractorHelpers.compare()                 ║
║    → Compare both methods side-by-side                     ║
║                                                            ║
║  Page Analysis:                                            ║
║  • contentExtractorHelpers.metadata()                      ║
║    → Show page metadata (Open Graph, meta tags, etc.)      ║
║                                                            ║
║  • await contentExtractorHelpers.mainContent()             ║
║    → Detect main content area (highlighted for 3s)         ║
║                                                            ║
║  • await contentExtractorHelpers.stats()                   ║
║    → Show page structure statistics                        ║
║                                                            ║
║  • await contentExtractorHelpers.testFilters()             ║
║    → Test content filtering selectors (DEBUG)              ║
║                                                            ║
║  Element Testing:                                          ║
║  • contentExtractorHelpers.testLists()                     ║
║    → Test list extraction (ul, ol)                         ║
║                                                            ║
║  • contentExtractorHelpers.testTables()                    ║
║    → Test table extraction                                 ║
║                                                            ║
║  • contentExtractorHelpers.testCodeBlocks()                ║
║    → Test code block extraction (pre, code)                ║
║                                                            ║
║  • contentExtractorHelpers.testImages()                    ║
║    → Test image alt text extraction                        ║
║                                                            ║
╚════════════════════════════════════════════════════════════╝
    `);

    return 'See commands above ☝️';
  }
};

console.log('✅ Enhanced Content Extractor loaded. Type contentExtractorHelpers.help() for commands.');
