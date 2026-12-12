// Nicknames are the one thing players type that everyone sees, on the big screen and in saved
// results, so they are cleaned up on the server before anyone else gets them.

const MAX_LENGTH = 20; // characters (code points), not UTF-16 units: an emoji counts once

const ZWJ = '\u200D';

/**
 * A nickname as it is shown, or '' when nothing is left of it:
 * - one normalized form (NFC), so the same letters are the same nickname;
 * - no control or invisible formatting characters, e.g. right-to-left overrides that turn the
 *   scoreboard around, or zero-width spaces that make "alice" and "al​ice" look alike. Only the
 *   zero-width joiner stays, inside emoji such as 👩‍🚀;
 * - at most two combining marks on a letter, so it cannot smear over the lines around it;
 * - spaces of any kind as single spaces, none at the ends;
 * - at most 20 characters.
 */
const normalize = (raw) => {
    const text = String(raw ?? '')
        .normalize('NFC')
        .replace(/[\p{Zl}\p{Zp}\t\n\r\v\f]/gu, ' ')
        .replace(/[\p{Cc}\p{Cf}\p{Co}\p{Cn}]/gu, (char) => (char === ZWJ ? char : ''))
        .replace(/(\p{M}{2})\p{M}+/gu, '$1')
        .replace(/[\s\p{Zs}]+/gu, ' ')
        .trim();
    return Array.from(text).slice(0, MAX_LENGTH).join('').trim()
        // a joiner left at either end joins nothing
        .replace(/^\u200D+|\u200D+$/g, '');
};

/** What makes two nicknames the same in a game: compatibility form, case ignored (Alice = alice = Ａｌｉｃｅ). */
const key = (nick) => String(nick).normalize('NFKC').toLowerCase();

exports.MAX_LENGTH = MAX_LENGTH;
exports.normalize = normalize;
exports.key = key;
