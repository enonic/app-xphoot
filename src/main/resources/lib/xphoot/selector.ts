/** Helpers for Content Studio custom selectors. */

/** The parameters Content Studio sends a custom selector. */
export interface SelectorParams {
    // the edited content, for its site config
    contentId?: string;
    repository?: string;
    branch?: string;
    ids?: string | string[];
    query?: string;
    start?: string;
    count?: string;
}

/** An option of a custom selector. */
export interface SelectorOption {
    id: string;
    displayName: string;
    description: string;
    iconUrl: string;
}

/** The answer of a custom selector, before count is added. */
export interface SelectorResult {
    hits: SelectorOption[];
    total: number;
}

/** Selected ids come as a JSON array, a single id, or repeated parameters. */
export const parseIds = (ids: string | string[] | undefined): string[] => {
    if (!ids) {
        return [];
    }
    if (Array.isArray(ids)) {
        return ids.map(String);
    }
    const value = String(ids).trim();
    if (value.startsWith('[')) {
        try {
            return (JSON.parse(value) as unknown[]).map(String);
        } catch (e) {
            return [];
        }
    }
    return value.split(',').map((id) => id.trim()).filter(Boolean);
};

export const toInt = (value: string | string[] | undefined, fallback: number) => {
    const number = parseInt(String(value), 10);
    return Number.isNaN(number) ? fallback : number;
};
