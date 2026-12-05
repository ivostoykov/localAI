import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';

const source = readFileSync('src/jslib/session-transcript.js', 'utf8');
const { buildSessionTranscript, getSessionTranscriptFilename } = new Function(
    source + '\nreturn { buildSessionTranscript, getSessionTranscriptFilename };'
)();

const session = {
    attachments: [{ filename: 'unsent.txt', content: 'Pending file body' }],
    lastPage: { title: 'Private page' },
    messages: [
        { role: 'system', content: 'Instructions' },
        { role: 'user', content: '  **My prompt**\nSecond line  ', attachmentNames: ['notes.txt', 'photo.png'] },
        { role: 'reference', content: 'Reference body' },
        { role: 'user', content: '[REFERENCE MATERIAL] notice\n[SKILLS]: skill and recipe material' },
        { role: 'user', content: '[PAGE CONTENT]:\nPrivate page text' },
        { role: 'user', content: '[ATTACHMENT FILE] (legacy.txt):\nPrivate file body' },
        { role: 'user', content: '[ATTACHMENTS]:\nLegacy summaries' },
        { role: 'assistant', content: 'Calling a tool', tool_calls: [{}] },
        { role: 'tool', content: 'Tool result' },
        { role: 'assistant', content: '<think>Hidden in source</think>\n\n## Answer\n\n**Result**', thinking: 'Hidden field' },
        { role: 'user', content: 'Old prompt' },
        { role: 'assistant', content: '<think>Unfinished reasoning' }
    ]
};

describe('session transcript', () => {
    it('preserves prompt and answer source, order and attachment names in Markdown', async () => {
        const modelMarkdownToText = vi.fn();
        const text = await buildSessionTranscript(session, { format: 'markdown', modelMarkdownToText });

        expect(text).toBe('**User:**\n  **My prompt**\nSecond line  \n*Attachment:* notes.txt\n*Attachment:* photo.png\n\n**Model:**\n## Answer\n\n**Result**\n\n**User:**\nOld prompt');
        expect(modelMarkdownToText).not.toHaveBeenCalled();
    });

    it('converts only the answers for plain text and preserves their line breaks', async () => {
        const modelMarkdownToText = vi.fn(async () => 'Answer\n\nResult');
        const text = await buildSessionTranscript(session, { format: 'text', modelMarkdownToText });

        expect(text).toBe('User:\n  **My prompt**\nSecond line  \nAttachment: notes.txt\nAttachment: photo.png\n\nModel:\nAnswer\n\nResult\n\nUser:\nOld prompt');
        expect(modelMarkdownToText).toHaveBeenCalledExactlyOnceWith('## Answer\n\n**Result**');
    });

    it.each([null, {}, { messages: [], attachments: session.attachments }, {
        messages: [{ role: 'assistant', content: '<think>Only reasoning</think>' }, { role: 'tool', content: 'Tool result' }]
    }])('returns an empty result without shareable turns', async empty => {
        expect(await buildSessionTranscript(empty, { format: 'markdown' })).toBe('');
    });

    it('keeps filenames on separate lines', async () => {
        const input = { messages: [{ role: 'user', content: 'Prompt', attachmentNames: ['first\r\nline.txt', ''] }] };
        expect(await buildSessionTranscript(input, { format: 'markdown' })).toBe('**User:**\nPrompt\n*Attachment:* first line.txt');
    });
});

describe('session transcript filename', () => {
    const localDate = new Date(2026, 0, 3, 0, 15);

    it('removes unsafe characters and uses the local date and format', () => {
        expect(getSessionTranscriptFilename('  A \\/:*?"<>|\u0000  title  ', 'markdown', localDate)).toBe('A_title_20260103.md');
        expect(getSessionTranscriptFilename('/? ', 'text', localDate)).toBe('session_20260103.txt');
    });

    it('caps the title length without splitting surrogate pairs', () => {
        const title = 'a'.repeat(59) + '𐐀' + 'x';
        expect(getSessionTranscriptFilename(title, 'text', localDate)).toBe('a'.repeat(59) + '𐐀_20260103.txt');
    });
});
