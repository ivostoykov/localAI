async function parseAndRender(markdownText, rootEl, options = {}) {
    if (!rootEl) {
        console.error('[solomd2html] parseAndRender: missing rootEl');
        return;
    }
    const defaults = { codeCopy: true, streamReply: true, abortSignal: null, onAbort: null, onRenderStarted: null, onRendering: null, onRenderComplete: null };
    const config = Object.assign({}, defaults, options);
    const { abortSignal } = config;

    if (abortSignal?.aborted) {
        cleanup();
        config.onAbort?.();
        return;
    }

    if (abortSignal) {
        abortSignal.addEventListener('abort', handleAbort, { once: true });
    }

    rootEl.dataset.status = 'parsing';
    rootEl.dispatchEvent(new CustomEvent('renderStarted', { bubbles: true }));
    config.onRenderStarted?.();

    const lines = normaliseMd(markdownText.replace(/\r\n/g, '\n')).split('\n');
    let blocks = processLines(lines);
    blocks = mergeConsecutiveHtmlBlocks(blocks);

    rootEl.dataset.status = 'rendering';
    for (const bl of blocks) {
        if (abortSignal?.aborted) {
            cleanup();
            config.onAbort?.();
            return;
        }

        const el = renderBlock(bl);
        if (!el) { continue; }
        const nodes = Array.isArray(el) ? el : (el instanceof DocumentFragment ? Array.from(el.childNodes) : [el]);
        for (const node of nodes) {
            if (node.tagName.toLowerCase() === 'details') {
                node.open = true;
            } else {
                const openDetail = rootEl.querySelector('details[open]');
                if (openDetail) openDetail.open = false;
            }

            if (config.streamReply) {
                await streamNode(node, rootEl);
            } else {
                rootEl.appendChild(node);
                rootEl.dispatchEvent(new CustomEvent('rendering', { detail: { newElement: node }, bubbles: true }));
                config.onRendering?.(bl);
            }
        }
    }
    rootEl.dataset.status = 'renderCompleted';
    rootEl.dispatchEvent(new CustomEvent('renderComplete', { bubbles: true }));
    config.onRenderComplete?.();
    cleanup();

    function cleanup() {
        delete rootEl.dataset.status;
        abortSignal?.removeEventListener('abort', handleAbort);
    }

    function handleAbort() {
        rootEl.dispatchEvent(new CustomEvent('renderAborted', { bubbles: true }));
        cleanup();
        config.onAbort?.();
    }

    function processLines(lines) {
        const result = [];
        let currentBlock = null;

        for (const line of lines) {
            const trimmed = line.trim();
            const blockType = ['fence', 'think'].includes(currentBlock?.type ) ? currentBlock?.type : detectBlockType(trimmed);

            if (!currentBlock) { currentBlock = { type: blockType, content: [] }; }

            if (shouldSwitchBlock(currentBlock, blockType, trimmed)) {
                if (['fence', 'think'].includes(currentBlock?.type)) { currentBlock.content.push(line); }
                result.push({ ...currentBlock, content: currentBlock.content.join('\n') });
                currentBlock = ['fence', 'think'].includes(currentBlock?.type ) ? null : (trimmed ? { type: blockType, content: [line] } : null);
            } else {
                currentBlock.content.push(line);
            }
        }

        if (currentBlock) {
            result.push({ ...currentBlock, content: currentBlock.content.join('\n') });
        }

        return result;
    }

    function mergeConsecutiveHtmlBlocks(blocks) {
        if (!blocks || blocks.length < 1) { return blocks; }

        const result = [];
        let htmlContent = [];

        blocks.forEach(block => {
            if (block.type === 'html') {
                htmlContent.push(`${block.content}\n`);
            } else {
                if (htmlContent.length > 0) {
                    result.push({ type: 'html', content: htmlContent.join('') });
                    htmlContent = [];
                }
                result.push(block);
            }
        });

        if (htmlContent.length > 0) {
            result.push({ type: 'html', content: htmlContent.join('') });
        }

        return result;
    }

    function renderBlock(block) {
        let tag = getElementTagName(block);
        if (!tag) { return null; }
        let el = document.createElement(tag);
        if (block.type === 'html') { tag = 'html'; }

        switch (tag) {
            case 'hr':
                break;
            case 'heading':
                el = renderHeading(block.content);
                break;
            case 'pre':
                el = renderCodeBlock(block.content, el);
                break;
            case 'ul':
            case 'ol':
                return renderListContent(block.content);
            case 'blockquote':
                const bq = renderBlockquoteContent(block.content);
                el.appendChild(bq);
                break;
            case 'html':
                el.textContent = block.content;
                break;
            case 'table':
                return renderTable(block.content);
            case 'details':
                const det = document.createElement('details');
                det.className = 'think-block';
                const sum = document.createElement('summary');
                sum.textContent = '🤔 Thought';
                det.appendChild(sum);

                const inner = renderMultilineContent(block.content.replace(/<\/?think>/g, '').trim());
                inner.forEach(el => det.appendChild(el));
                return det;
            default:
                const res = renderMultilineContent(block.content);
                if (Array.isArray(res)) return res;
                return res;
        }

        return el;
    }

    async function streamNode(srcNode, targetParent) {
        if (srcNode.nodeType === Node.TEXT_NODE) {
            const text = srcNode.textContent;
            let i = 0;
            const span = document.createTextNode('');
            targetParent.appendChild(span);
            await new Promise(resolve => {
                async function typeChar() {
                    if (i < text.length) {
                        span.textContent += text[i++];
                        if (i % 10 === 0 || text[i - 1] === '\n' || i >= text.length) {
                            rootEl.dispatchEvent(new CustomEvent('rendering', { detail: { newElement: srcNode }, bubbles: true }));
                            config.onRendering?.(bl);
                        }
                        await new Promise(resolve => setTimeout(resolve));
                        requestAnimationFrame(typeChar);
                    } else {
                        resolve();
                    }
                }
                typeChar();
            });
        } else if (srcNode.nodeType === Node.ELEMENT_NODE) {
            const clone = document.createElement(srcNode.tagName);
            for (const attr of srcNode.attributes) {
                try {  clone.setAttribute(attr.name, attr.value);  }
                catch (err) {  console.error(`[${_getLineNumber()}] - ${err.message}`, err);  }
            }
            attachCopyHandler(clone);
            targetParent.appendChild(clone);
            for (const child of Array.from(srcNode.childNodes)) {
                await streamNode(child, clone);
            }
        }
    }

    function renderCodeBlock(content, el) {
        const lines = content.split('\n');
        const firstLine = lines[0];
        const lastLine = lines[lines.length - 1];

        const fenceMatch = firstLine.match(/^([`']{3,})(\s*\w+)?/);
        const isFenced = fenceMatch !== null;
        const language = fenceMatch?.[2]?.trim() || 'code';

        if (isFenced) {
            lines.shift();
            const closingFence = lastLine.trim().match(/^([`']{3,})\s*$/);
            if (closingFence && closingFence[1][0] === fenceMatch[1][0] && closingFence[1].length >= fenceMatch[1].length) {
                lines.pop();
            }
        }

        const wrapper = document.createElement('div');
        wrapper.className = 'code-block';

        const ribbon = document.createElement('div');
        ribbon.className = 'code-ribbon';
        ribbon.textContent = language;

        const code = document.createElement('code');
        code.textContent = lines.join('\n');

        el.textContent = '';
        el.appendChild(code);

        // 👇 Add copy button if enabled
        if (typeof config !== 'undefined' && config.codeCopy) {
            const btn = document.createElement('button');
            btn.className = 'code-copy-btn';
            btn.textContent = '📋';
            btn.title = 'Copy';
            if (!config.streamReply) attachCopyHandler(btn);

            ribbon.appendChild(btn);
        }

        wrapper.appendChild(ribbon);
        wrapper.appendChild(el);
        return wrapper;
    }


    function renderListContent(content) {
        const lines = content.split('\n');
        const firstType = /^\d+\./.test(lines[0].trim()) ? 'ol' : 'ul';
        const root = document.createElement(firstType);
        const stack = [{ indent: 0, el: root }];

        lines.forEach(line => {
            const match = line.match(/^(\s*)([-+*]|\d+\.)\s+(.*)/);
            if (!match) return;

            const indent = match[1].length;
            const marker = match[2];
            const text = match[3];
            const isOrdered = /^\d+\./.test(marker);

            while (stack.length && indent < stack[stack.length - 1].indent) {
                stack.pop();
            }

            let parent = stack[stack.length - 1];

            if (indent > parent.indent) {
                const lastItem = parent.el.lastElementChild;
                if (!lastItem) return;

                const newList = document.createElement(isOrdered ? 'ol' : 'ul');
                lastItem.appendChild(newList);
                parent = { indent, el: newList };
                stack.push(parent);
            }

            const li = document.createElement('li');
            if (isOrdered) {
                const num = parseInt(marker.replace('.', ''), 10);
                if (!isNaN(num) && parent.el.children.length === 0) {
                    parent.el.setAttribute('start', num);
                }
            }
            li.appendChild(renderInline(text));
            parent.el.appendChild(li);
        });

        return root;
    }


    function renderMultilineContent(content) {
        const lines = content.split('\n');
        const elements = [];

        lines.forEach(line => {
            const p = document.createElement('p');
            p.appendChild(renderInline(line));
            elements.push(p);
        });

        return elements;
    }

    function renderHeading(content) {
        const fragment = document.createDocumentFragment();
        content.split(/\s*\n{1,}/g).forEach(line => {
            const match = line.match(/^#{1,6}/);
            const tag = match ? `h${line.match(/^#{1,6}/)[0].length}` : 'p';
            const h = document.createElement(tag);
            h.appendChild(renderInline(line.replace(/^#{1,6}\s+/, '')));
            fragment.appendChild(h);
        });
        return fragment;
    }

    function renderGridTable(lines) {
        const table = document.createElement('table');
        const tbody = document.createElement('tbody');
        table.appendChild(tbody);

        const contentLines = lines.filter(line => !/^\s*\+[-+=+]+\+\s*$/.test(line));

        contentLines.forEach(line => {
            const row = document.createElement('tr');
            const cells = line.split('|').map(c => c.trim()).filter(Boolean);
            cells.forEach(cellText => {
                const td = document.createElement('td');
                td.textContent = cellText;
                row.appendChild(td);
            });
            tbody.appendChild(row);
        });

        return table;
    }

    function renderTable(content) {
        const lines = content.trim().split('\n');

        if (lines.some(line => /^\s*\+[-+]+\+\s*$/.test(line))) {
            return renderGridTable(lines);
        }

        if (lines.length < 2) return null;

        const table = document.createElement('table');
        const thead = document.createElement('thead');
        const tbody = document.createElement('tbody');

        const headerCells = lines[0].split('|').map(c => c.trim()).filter(Boolean);
        const alignInfo = lines[1].split('|').map(c => c.trim()).filter(Boolean);

        const headerRow = document.createElement('tr');
        headerCells.forEach((cell, i) => {
            const th = document.createElement('th');
            th.appendChild(renderInline(cell));
            if (alignInfo[i]?.startsWith(':') && alignInfo[i]?.endsWith(':')) th.style.textAlign = 'center';
            else if (alignInfo[i]?.endsWith(':')) th.style.textAlign = 'right';
            else if (alignInfo[i]?.startsWith(':')) th.style.textAlign = 'left';
            headerRow.appendChild(th);
        });
        thead.appendChild(headerRow);
        table.appendChild(thead);

        lines.slice(2).forEach(rowLine => {
            const row = document.createElement('tr');
            rowLine.split('|').map(c => c.trim()).filter(Boolean).forEach(cellText => {
                const td = document.createElement('td');
                td.appendChild(renderInline(cellText));
                row.appendChild(td);
            });
            tbody.appendChild(row);
        });

        table.appendChild(tbody);
        return table;
    }


    function renderBlockquoteContent(content) {
        const lines = content.split('\n');
        let root = document.createElement('blockquote');

        lines.forEach(line => {
            const match = line.match(/^\s{0,3}((?:>\s*)+)(.*)/);
            if (!match) { return; }

            const depth = (match[1].match(/>/g) || []).length;
            const text = match[2];

            let target = root;
            for (let i = 1; i < depth; i++) {
                if (!target.lastElementChild || target.lastElementChild.tagName !== 'BLOCKQUOTE') {
                    const inner = document.createElement('blockquote');
                    target.appendChild(inner);
                }
                target = target.lastElementChild;
            }

            const p = document.createElement('p');
            p.appendChild(renderInline(text));
            target.appendChild(p);
        });

        return root;
    }

    function renderInline(content) {
        const span = document.createElement('span');
        const escaped = content
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');

        // HTML generated below is held in placeholders until the end, so later
        // rules cannot rewrite it. In particular the bare-URL rule used to
        // match the href of an anchor built moments earlier.
        const held = [];
        const token = `\u0000${Date.now().toString(36)}${Math.random().toString(36).slice(2)}\u0000`;
        const hold = (html) => `${token}${held.push(html) - 1}${token}`;
        const anchor = (href, label) =>
            `<a href="${href}" target="_blank" rel="noopener noreferrer">${label}</a>`;
        // Model output is untrusted: only explicit http, https and mailto destinations become anchors.
        // The check runs on the value the browser will see after decoding the attribute.
        const unescapeAttribute = (value) => value
            .replace(/&#39;/g, "'")
            .replace(/&quot;/g, '"')
            .replace(/&gt;/g, '>')
            .replace(/&lt;/g, '<')
            .replace(/&amp;/g, '&');
        const allowedProtocols = new Set(['http:', 'https:', 'mailto:']);
        const isAllowedHref = (href) => {
            if (href.includes(token)) { return false; }
            const value = unescapeAttribute(href);
            if (!/^(?:https?:\/\/|mailto:)\S/i.test(value) || !URL.canParse(value)) { return false; }
            return allowedProtocols.has(new URL(value).protocol);
        };
        const link = (source, url, label) => {
            const href = url.trim();
            return isAllowedHref(href) ? hold(anchor(href, label)) : hold(source);
        };
        const emphasise = (text) => text
            .replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>')
            .replace(/__(.*?)__/g, '<strong>$1</strong>')
            .replace(/(^|\s)\*([^*]+)\*(?=\s|$)/g, '$1<em>$2</em>')
            .replace(/(^|\s)_([^_]+)_(?=\s|$)/g, '$1<em>$2</em>')
            .replace(/~~(.*?)~~/g, '<del>$1</del>');

        let text = escaped.replace(/`([^`]+)`/g, (_, code) => hold(`<code>${code}</code>`));

        text = text
            // Angle and bracketed tokens with any scheme are consumed whole, so a URL nested in an unsupported one stays text.
            .replace(/&lt;([a-z][a-z0-9+.\-]*:(?:(?!&lt;|&gt;)[^\s\u0000])+)&gt;/gi, (source, url) => link(source, url, url))
            .replace(/\[([^\]]+?)\]\(([^)]+?)\)/g, (source, label, url) => link(source, url, emphasise(label)))
            .replace(/\[([a-z][a-z0-9+.\-]*:[^\]\s\u0000]+)\]/gi, (source, url) => link(source, url, url))
            .replace(/(?<=^|[\s(*_~\u0000]|&quot;|&#39;)(https?:\/\/(?:[^\s&\u0000]|&amp;)+)/gi, (url) => link(url, url, url));

        text = emphasise(text);

        while (text.includes(token)) {
            text = text.replace(new RegExp(`${token}(\\d+)${token}`, 'g'), (_, index) => held[Number(index)]);
        }

        span.innerHTML = text;
        return span;
    }

    function getElementTagName(block) {
        let type = block?.type || '';
        if (!type) { return ''; }

        if ((/^(_{3,}|\-{3,}|\*{3,})/).test(block.content)) { type = 'hr'; }
        const el = {
            "general": "p",
            "blockquote": "blockquote",
            "list": "ul",
            "indented": "pre",
            "fence": "pre",
            "html": "pre",
            "hr": "hr",
            "heading": "heading",
            "table": "table",
            "think": "details"
        }

        return el[type];
    }

    function detectBlockType(line) {
        if (/^\s*([`']{3,})\s{0,}(\w+)?\s*$/.test(line)) return 'fence';
        if (/^\s{0,3}>/.test(line)) return 'blockquote';
        if (/^\s*([-+*]|\d+\.)\s/.test(line)) return 'list';
        if (/^(\s{4,}|\t)/.test(line)) return 'indented';
        if (/^#{1,6}\s+/.test(line)) return 'heading';
        if (line === '') return 'empty';
        if (/^\s*(\||\+).+(\||\+)\s*$/.test(line)) return 'table';
        if (/^\s*<\/?think>\s*$/.test(line)) return 'think';
        if (/^\s*<.+?>/.test(line)) return 'html';
        return 'general';
    }

    function shouldSwitchBlock(currentBlock, newType, trimmed) {
        const currentType = currentBlock.type;
        if (currentType === 'indented') return !(trimmed.startsWith('    ') || trimmed.startsWith('\t'));
        if (currentType === 'blockquote') return !/^\s{0,3}>/.test(trimmed);
        if (currentType === 'html') return /<\/.+?>/.test(trimmed);
        if (currentType === 'general') return trimmed === '' || newType === 'fence';
        if (currentType === 'fence') {
            const openingFence = currentBlock.content?.[0]?.match(/^\s*([`']{3,})/)?.[1];
            const isFenceOpened = currentBlock.content.length > 1 && Boolean(openingFence);
            const isSameBlockType = currentType === newType;
            const closingFence = trimmed.match(/^([`']{3,})\s*$/);
            const isFenceTerminator = isFenceOpened && Boolean(closingFence) && closingFence[1][0] === openingFence[0] && closingFence[1].length >= openingFence.length;
            return isFenceOpened && isSameBlockType && isFenceTerminator;
        }
        if (currentType === 'think') {  return /^\s*<\/think>\s*$/.test(trimmed) || newType !== 'think';  }

        return currentType !== newType;
    }

    function attachCopyHandler(button) {
        if (!button.classList.contains('code-copy-btn')) return;

        let resetTimer;
        button.addEventListener('click', async () => {
            const code = button.closest('.code-block')?.querySelector('code');
            if (!code) return;

            try {
                await navigator.clipboard.writeText(code.textContent);
                button.textContent = '✅';
                button.title = 'Copied';
            } catch (error) {
                console.error('[solomd2html] Failed to copy code', error);
                button.textContent = '❌';
                button.title = 'Copy failed';
                if (typeof showMessage === 'function') {
                    showMessage(`Copy failed: ${error.message}`, 'error');
                }
            }
            clearTimeout(resetTimer);
            resetTimer = setTimeout(() => {
                button.textContent = '📋';
                button.title = 'Copy';
            }, 1500);
        });
    }

    function _getLineNumber() {
        const e = new Error();
        const lines = e.stack.split('\n').map(l => l.trim());
        const frame = lines[2] || lines[1] || lines[0] || '';
        return frame.replace(/^at\s+/, '');
    }

    function normaliseMd(text) {
        return separateTablesFromText(text
            .replace(/([^\n])\n(#{1,6}\s)/g, '$1\n\n$2')
            .replace(/([^\n])\n(>)/g, '$1\n\n$2')
            .replace(/([^\n])\n(<[a-zA-Z])/g, '$1\n\n$2'));
    }

    function separateTablesFromText(text) {
        return text.split('\n').reduce((lines, line) => {
            const previous = lines[lines.length - 1] ?? '';
            if (isPipeTableLine(line) && previous.trim() && !isPipeTableLine(previous)) {
                lines.push('');
            }
            lines.push(line);
            return lines;
        }, []).join('\n');
    }

    function isPipeTableLine(line) {
        return /^\s*\|.*\|\s*$/.test(line);
    }
}

if (typeof module !== 'undefined' && typeof module.exports !== 'undefined') {
    module.exports = { parse: parseAndRender };
}
