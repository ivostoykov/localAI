function stripTranscriptReasoning(markdown) {
    return markdown.replace(/<think>[\s\S]*?(?:<\/think>|$)/gi, '');
}

async function buildSessionTranscript(session, { format, modelMarkdownToText }) {
    const markdown = format === 'markdown';
    const turns = [];
    for (const message of session?.messages ?? []) {
        const role = message?.role;
        if ((role !== 'user' && role !== 'assistant') || message.tool_calls) { continue; }
        const content = message.content;
        if (typeof content !== 'string' || !content.trim()) { continue; }
        if (role === 'user' && /^\[(?:REFERENCE MATERIAL\]|PAGE CONTENT\]:|ATTACHMENT |ATTACHMENTS\]:)/.test(content)) {
            continue;
        }

        let text = content;
        if (role === 'assistant') {
            text = stripTranscriptReasoning(content).trim();
            if (!text) { continue; }
            if (!markdown) {
                text = await modelMarkdownToText(text);
                if (!text.trim()) { continue; }
            }
        }

        const label = role === 'user' ? 'User:' : 'Model:';
        const lines = [markdown ? `**${label}**` : label, text];
        if (role === 'user' && Array.isArray(message.attachmentNames)) {
            const attachmentLabel = markdown ? '*Attachment:*' : 'Attachment:';
            for (const name of message.attachmentNames) {
                if (typeof name === 'string' && name.trim()) {
                    lines.push(`${attachmentLabel} ${name.replace(/[\r\n\u2028\u2029]+/g, ' ')}`);
                }
            }
        }
        turns.push(lines.join('\n'));
    }
    return turns.join('\n\n');
}

function getSessionTranscriptFilename(title, format, date = new Date()) {
    const safeTitle = Array.from((typeof title === 'string' ? title : '')
        .replace(/[\\/:*?"<>|\p{Cc}]/gu, '')
        .trim()
        .replace(/\s+/g, '_')).slice(0, 60).join('');
    const year = String(date.getFullYear()).padStart(4, '0');
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${safeTitle || 'session'}_${year}${month}${day}.${format === 'markdown' ? 'md' : 'txt'}`;
}
