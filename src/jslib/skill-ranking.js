const SKILL_RANKING_FULL_CATALOGUE_MAX = 10;
const SKILL_RANKING_LIMIT = 6;
const SKILL_RANKING_MIN_SCORE = 1.25;
const SKILL_RANKING_CONTEXT_MAX_BYTES = 60_000;
const SKILL_RANKING_RECENT_TURNS = 3;
const SKILL_RANKING_MAX_QUESTIONS = 64;
const SKILL_RANKING_CRITERIA = [
    'Irrelevant to the current request.',
    'Related to the topic, with little practical benefit for the task.',
    'Directly relevant and useful for completing the task.'
];

function buildSkillRankingState(userInput, recentMessages, questions) {
    const encoder = new TextEncoder();
    const bytes = value => encoder.encode(JSON.stringify(value)).length;
    const state = {
        currentRequest: userInput,
        recentConversation: recentMessages.slice(-SKILL_RANKING_RECENT_TURNS * 2)
            .map(({ role, content }) => ({ role, content }))
    };
    const requestBytes = () => bytes({ state, questions });
    while (state.recentConversation.length > 0 && requestBytes() > SKILL_RANKING_CONTEXT_MAX_BYTES) {
        state.recentConversation.shift();
    }
    if (requestBytes() <= SKILL_RANKING_CONTEXT_MAX_BYTES) { return state; }

    state.currentRequest = '';
    const budget = SKILL_RANKING_CONTEXT_MAX_BYTES - requestBytes();
    if (budget <= 0) { return null; }

    // Budget the JSON string, including escaped characters, before cutting the input.
    let low = 0;
    let high = Math.min(userInput.length, budget);
    while (low < high) {
        const middle = Math.ceil((low + high) / 2);
        if (bytes(userInput.slice(0, middle)) - 2 <= budget) { low = middle; }
        else { high = middle - 1; }
    }
    state.currentRequest = userInput.slice(0, low).replace(/[\uD800-\uDBFF]$/, '');
    return state;
}

function throwIfSkillRankingAborted(signal) {
    if (signal?.aborted) {
        const reason = typeof signal.reason === 'string' ? signal.reason : signal.reason?.message;
        throw new DOMException(reason || 'The operation was aborted.', 'AbortError');
    }
}

async function rankSkills(skills, userInput, recentMessages, signal, { enabled, selectedNames }) {
    throwIfSkillRankingAborted(signal);
    const fullCatalogue = (status, reason, scores = []) => ({ shortlist: skills, status, reason, scores });
    if (skills.length <= SKILL_RANKING_FULL_CATALOGUE_MAX) {
        return fullCatalogue('skipped', `catalogue has at most ${SKILL_RANKING_FULL_CATALOGUE_MAX} skills`);
    }
    if (!enabled) { return fullCatalogue('skipped', 'decision model disabled'); }

    const selected = [];
    const candidates = [];
    for (const skill of skills) {
        (selectedNames.has(skill.name.toLowerCase()) ? selected : candidates).push(skill);
    }
    if (candidates.length === 0) { return fullCatalogue('skipped', 'all skills explicitly selected'); }
    if (candidates.length > SKILL_RANKING_MAX_QUESTIONS) {
        return fullCatalogue('skipped', `catalogue exceeds the ${SKILL_RANKING_MAX_QUESTIONS}-question limit`);
    }

    const questions = Object.fromEntries(candidates.map(({ name, description }, index) => [
        `skill_${index}`,
        {
            type: 'score',
            instructions: `How useful is the skill "${name}" for the current request, given the recent conversation? Skill description: ${description.replace(/\s+/g, ' ').trim()}`,
            criteria: SKILL_RANKING_CRITERIA
        }
    ]));
    const state = buildSkillRankingState(userInput, recentMessages, questions);
    if (!state) { return fullCatalogue('skipped', 'questions exceed the request byte budget'); }

    let answers;
    try {
        answers = await askDecision(state, questions, signal);
    } catch (error) {
        throwIfSkillRankingAborted(signal);
        return fullCatalogue('fallback', `decision model error: ${error?.message ?? String(error)}`);
    }
    throwIfSkillRankingAborted(signal);
    if (answers == null) {
        return fullCatalogue('fallback', 'decision model unconfigured, unavailable or returned no usable answers');
    }

    const scored = candidates.flatMap((skill, index) => {
        const answer = answers[`skill_${index}`];
        const score = answer?.score;
        return answer?.type === 'score' && Number.isFinite(score) && score >= 0 && score <= SKILL_RANKING_CRITERIA.length - 1
            ? [{ skill, score }]
            : [];
    }).sort((a, b) => b.score - a.score);
    const scores = scored.map(({ skill, score }) => ({ name: skill.name, score }));
    if (scored.length !== candidates.length) {
        return fullCatalogue('fallback', 'decision model returned missing or malformed scores', scores);
    }

    const ranked = scored.filter(({ score }) => score >= SKILL_RANKING_MIN_SCORE)
        .slice(0, Math.max(0, SKILL_RANKING_LIMIT - selected.length))
        .map(({ skill }) => skill);
    return { shortlist: [...selected, ...ranked], status: 'ranked', scores };
}
