// The pages' text in the reader's language: English, or Norwegian for browsers that ask for it
// (nb, nn or no). Phrases are in i18n/phrases*.properties; pages fill in {0}, {1} themselves.

import type {Request} from '@enonic-types/core';
import {getPhrases} from '/lib/xp/i18n';

/** Phrases nested by key; the texts are strings. */
export interface Phrases {
    [key: string]: string | Phrases;
}

const BUNDLES = ['i18n/phrases'];
const NORWEGIAN = ['nb', 'nn', 'no'];

/** 'no' or 'en': the first of the browser's languages that the app has. */
const language = (req: Request | null | undefined): 'no' | 'en' => {
    const header = Object.entries(req?.headers ?? {})
        .find(([name]) => name.toLowerCase() === 'accept-language')?.[1] ?? '';
    const preferred = String(header).split(',')
        .map((part) => {
            const [tag, ...params] = part.trim().split(';');
            const q = params.map((p) => p.trim()).find((p) => p.startsWith('q='));
            return {base: tag.trim().toLowerCase().split('-')[0], q: q ? Number(q.substring(2)) : 1};
        })
        .filter(({base, q}) => base && q > 0)
        .sort((a, b) => b.q - a.q); // stable: equal weights keep the browser's order
    for (const {base} of preferred) {
        if (NORWEGIAN.includes(base)) {
            return 'no';
        }
        if (base === 'en') {
            return 'en';
        }
    }
    return 'en';
};

/**
 * The phrases of the given sections, nested by key: {player: {join: 'Join', score: {one, other}}}.
 * The same object goes to the template and, as part of the page config, to the page's script.
 */
const phrases = (lang: string, sections: string[]): Phrases => {
    const flat = getPhrases(lang, BUNDLES) ?? {};
    const nested: Phrases = {};
    for (const [key, value] of Object.entries(flat)) {
        const path = key.split('.');
        if (!sections.includes(path[0])) {
            continue;
        }
        let node = nested;
        for (const part of path.slice(0, -1)) {
            // a key is either a phrase or a section
            node = (node[part] ??= {}) as Phrases;
        }
        node[path[path.length - 1]] = value;
    }
    return nested;
};

/** Fills {0}, {1}… in a phrase. */
const format = (phrase: unknown, ...values: unknown[]) => String(phrase ?? '')
    .replace(/\{(\d+)\}/g, (match, i: string) => (Number(i) < values.length ? String(values[Number(i)]) : match));

export {language, phrases, format};
