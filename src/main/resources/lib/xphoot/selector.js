/** Helpers for Content Studio custom selectors. */

/** Selected ids come as a JSON array, a single id, or repeated parameters. */
exports.parseIds = (ids) => {
    if (!ids) {
        return [];
    }
    if (Array.isArray(ids)) {
        return ids.map(String);
    }
    const value = String(ids).trim();
    if (value.startsWith('[')) {
        try {
            return JSON.parse(value).map(String);
        } catch (e) {
            return [];
        }
    }
    return value.split(',').map((id) => id.trim()).filter(Boolean);
};

exports.toInt = (value, fallback) => {
    const number = parseInt(value, 10);
    return Number.isNaN(number) ? fallback : number;
};
