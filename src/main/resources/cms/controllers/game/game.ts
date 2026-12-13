import type {Content, Request, Response} from '@enonic-types/core';
import {getContent, imageUrl} from '/lib/xp/portal';
import {get as getContentByKey} from '/lib/xp/content';
import {render as renderTemplate} from '/lib/thymeleaf';
import {render as renderRemote} from '/cms/controllers/remote/remote';
import {getSiteUrl} from '/lib/xphoot/urls';
import {assetUrls, logo} from '/lib/xphoot/assets';
import {christmas} from '/lib/xphoot/site';
import {PAGE} from '/lib/xphoot/http';
import {pageModel} from '/lib/xphoot/pwa';
import {format, language, phrases} from '/lib/xphoot/i18n';
import {page} from '/lib/xphoot/csp';
import {COLORS, questionTime, type Question} from '/lib/xphoot/play';
import {SERVICES, type SongField} from '/lib/xphoot/songs';

/** A game's fields (cms/content-types/game): one question comes as an object, more as a list. */
interface GameData {
    soundtrack?: string;
    soundtrackAuthor?: string;
    questions?: QuestionData | QuestionData[];
}

interface QuestionData extends Question {
    question?: string;
    image?: string;
    audio?: Partial<Record<SongField | 'audioId', string>>;
}

/** The phrases this page reads itself (i18n/phrases*.properties). */
type GamePhrases = {
    game: {
        questions: {one: string; other: string};
        seconds: string;
        music: string;
        song: string;
        audioFile: string;
        correct: string;
    };
};

const view = resolve('game.html');

// The width of the question images on the page, in pixels: twice the column, for sharp images
const IMAGE_WIDTH = 1280;

/**
 * A game's page. On the live site: the remote control with this game picked, ready to start.
 * In Content Studio (preview and the editor): the quiz itself, its questions with their answers,
 * images and sounds, and a link to host it. A preview never starts or takes over a game.
 */
export const GET = (req: Request): Response => {
    const game = getContent<Content<GameData>>();
    if (!req.mode || req.mode === 'live') {
        return renderRemote(game?._id, req);
    }
    return overview(game!, req); // this controller is mapped to game contents
};

const overview = (game: Content<GameData>, req: Request): Response => {
    const lang = language(req);
    const t = phrases(lang, ['game', 'shape', 'remote']) as GamePhrases & {shape: Record<string, string>};
    const questions = ([] as QuestionData[]).concat(game.data.questions ?? []).map((question, i) => ({
        number: String(i + 1),
        text: String(question.question ?? ''),
        image: questionImage(question.image),
        sound: questionSound(question, t),
        hasSound: !!questionSound(question, t), // an empty string counts as true in a template
        time: format(t.game.seconds, Math.round(questionTime(question) / 1000)),
        answers: COLORS.filter((colour) => question[colour]).map((colour) => ({
            colour,
            shape: t.shape[colour],
            text: String(question[colour]),
            correct: question.answer === colour
        }))
    }));
    const soundtrack = game.data.soundtrack ? getContentByKey({key: game.data.soundtrack}) : null;
    // the author field often says "Music: …" itself, so it goes in brackets
    const author = game.data.soundtrackAuthor?.trim();
    const music = soundtrack?.displayName ? (author ? `${soundtrack.displayName} (${author})` : soundtrack.displayName) : author ?? '';

    page(req);

    return {
        contentType: 'text/html',
        headers: PAGE,
        body: renderTemplate(view, {
            pwa: pageModel(),
            lang,
            t,
            title: game.displayName,
            count: format(questions.length === 1 ? t.game.questions.one : t.game.questions.other, questions.length),
            music: music ? format(t.game.music, music) : '',
            hasMusic: !!music, // an empty string counts as true in a template
            questions,
            // opens in a tab of its own: Content Studio shows this page in a frame
            hostUrl: `${getSiteUrl()}/host?game=${encodeURIComponent(game._id)}`,
            assets: assetUrls({
                css: 'css/xphoot-game.css',
                logo: logo(christmas())
            })
        })
    };
};

/** A question's image, scaled to the page, with its size for the shape before it loads; null without one. */
const questionImage = (id: string | undefined) => {
    const image = id ? getContentByKey({key: id}) : null;
    if (!image || !['media:image', 'media:vector'].includes(image.type)) {
        return null;
    }
    const info = image.x?.media?.imageInfo as {imageWidth?: unknown; imageHeight?: unknown} | undefined;
    const width = Number(info?.imageWidth) || 0;
    const height = Number(info?.imageHeight) || 0;
    const scaled = width > IMAGE_WIDTH;
    return {
        url: imageUrl({id: image._id, scale: image.type === 'media:vector' || !scaled ? 'full' : `width(${IMAGE_WIDTH})`}),
        // strings: numbers reach the template as Java doubles, e.g. 12.0. Null leaves the attribute out.
        width: width && height ? String(scaled ? IMAGE_WIDTH : width) : null,
        height: width && height ? String(Math.round(scaled ? (height * IMAGE_WIDTH) / width : height)) : null,
        alt: image.displayName ?? ''
    };
};

/** What a question plays, e.g. "Song from Apple Music"; empty when nothing. */
const questionSound = (question: QuestionData, t: GamePhrases) => {
    const audio = question.audio ?? {};
    const field = (Object.keys(SERVICES) as SongField[]).find((name) => audio[name]);
    if (field) {
        return format(t.game.song, SERVICES[field].name);
    }
    const file = audio.audioId ? getContentByKey({key: audio.audioId}) : null;
    return file?.displayName ? format(t.game.audioFile, file.displayName) : '';
};
