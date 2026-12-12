// The image of a question matters: on a laptop screen it gets all the room between the question and the
// answers, and a wide one the whole width, under the countdown and the answer count.
const {test, expect} = require('@playwright/test');
const zlib = require('node:zlib');
const {openScreen, createGame, unsized} = require('../helpers');

/** A plain PNG of the given size. */
const png = (width, height) => {
    const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(width * 3, 0x80)]);
    const chunk = (type, data) => {
        const length = Buffer.alloc(4);
        length.writeUInt32BE(data.length);
        const crc = Buffer.alloc(4);
        crc.writeUInt32BE(zlib.crc32(Buffer.concat([Buffer.from(type), data])) >>> 0);
        return Buffer.concat([length, Buffer.from(type), data, crc]);
    };
    const header = Buffer.alloc(13);
    header.writeUInt32BE(width, 0);
    header.writeUInt32BE(height, 4);
    header.set([8, 2, 0, 0, 0], 8);
    return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header),
        chunk('IDAT', zlib.deflateSync(Buffer.concat(Array(height).fill(row)))), chunk('IEND', Buffer.alloc(0))]);
};

const QUIZ = {id: 'g1', name: 'Nerd quiz', questions: [
    {question: 'Which of these famous landmarks can be seen in the picture above?', red: 'The Eiffel Tower in Paris',
     blue: 'The Leaning Tower of Pisa', green: 'Big Ben and the Houses of Parliament', yellow: 'The Statue of Liberty', answer: 'blue', image: 'img1'},
    {question: 'And without a picture?', red: 'Yes', blue: 'No', answer: 'red'}
]};

test('on a 16-inch screen a wide image gets the room, the answers a third', async ({browser}) => {
    const [width, height] = [1728, 1117];
    const context = await browser.newContext({viewport: {width, height}});
    await context.route('**/sample/image.png', (route) => route.fulfill({body: png(1920, 640), contentType: 'image/png'}));
    await context.route('**/media?*', (route) => route.fulfill({json: {url: '/sample/image.png', width: 1920, height: 640}}));
    const screen = await openScreen(context);
    const quiz = createGame(screen, {quiz: QUIZ, nicks: ['alice']});
    await quiz.start();
    const image = screen.locator('#questionImage');
    await expect(image).toBeVisible();
    // its shape is known before it has loaded: no shift when it comes
    await expect(image).toHaveAttribute('width', '1920');
    await expect(image).toHaveAttribute('height', '640');
    expect(await unsized(screen), 'every image shown has its size').toEqual([]);
    await expect.poll(() => image.evaluate((el) => el.naturalWidth)).toBe(1920);

    const drawn = await image.evaluate((el) => {
        const box = el.getBoundingClientRect();
        const scale = Math.min(box.width / el.naturalWidth, box.height / el.naturalHeight);
        return {width: el.naturalWidth * scale, height: el.naturalHeight * scale};
    });
    expect(drawn.height, 'half the screen\'s height at least').toBeGreaterThan(height * 0.45);
    expect(drawn.width, 'nearly the whole width, under the discs').toBeGreaterThan(width * 0.9);
    const answers = await screen.locator('.answer-grid-wrapper').boundingBox();
    expect(answers.height, 'the answers take a third').toBeLessThan(height * 0.34);
    const imageBox = await image.boundingBox();
    expect(imageBox.y + imageBox.height, 'the image ends above the answers').toBeLessThanOrEqual(answers.y);
    // the discs float over the image: on top, solid, readable
    const countdown = await screen.locator('#countdown').boundingBox();
    expect(countdown.x).toBeLessThan(imageBox.x + (imageBox.width - drawn.width) / 2 + 50);
    expect(await screen.evaluate(() => document.elementFromPoint(...(() => {
        const box = document.querySelector('#countdown').getBoundingClientRect();
        return [box.x + box.width / 2, box.y + box.height / 2];
    })()).closest('#countdown') !== null), 'the countdown is on top of the image').toBe(true);
    // every answer whole in its cell
    for (const cell of await screen.locator('#answer-grid > div:visible').all()) {
        const text = await cell.locator('.answerText').boundingBox();
        const box = await cell.boundingBox();
        expect(text.y + text.height).toBeLessThanOrEqual(box.y + box.height);
    }

    // a question without an image: the answers have half the screen again
    for (let i = 0; i < 4; i++) {
        await quiz.next();
    }
    await expect(screen.locator('#questionText')).toHaveText('And without a picture?');
    await expect(image).toBeHidden();
    expect((await screen.locator('.answer-grid-wrapper').boundingBox()).height).toBeCloseTo(height / 2, 0);
    expect(screen.errors).toEqual([]);
});

for (const [width, height] of [[1728, 1117], [1280, 720], [700, 434]]) {
    for (const image of [true, false]) {
        test(`the answer chart fits between a long question and the answers at ${width}×${height}${image ? ', after an image' : ''}`, async ({browser}) => {
            const screen = await openScreen(await browser.newContext({viewport: {width, height}}));
            const question = {...QUIZ.questions[0], question: `${QUIZ.questions[0].question} And in which year was it built?`};
            if (!image) {
                delete question.image;
            }
            const quiz = createGame(screen, {quiz: {...QUIZ, questions: [question]}, nicks: ['alice', 'bob']});
            await quiz.start();
            await quiz.answer('alice', 'blue');
            await quiz.answer('bob', 'blue');
            await quiz.next();
            await expect(screen.locator('#answerChart figcaption')).toHaveText('Everyone answered');
            const text = await screen.locator('#questionText').boundingBox();
            const chart = await screen.locator('#answerChart').boundingBox();
            const caption = await screen.locator('#answerChart figcaption').boundingBox();
            const answers = await screen.locator('.answer-grid-wrapper').boundingBox();
            expect(chart.y, 'below the question').toBeGreaterThanOrEqual(text.y + text.height);
            expect(caption.y + caption.height, 'the caption above the answers').toBeLessThanOrEqual(answers.y);
            for (const bar of await screen.locator('#answerChart li').all()) {
                expect((await bar.boundingBox()).y, 'every bar below the question').toBeGreaterThanOrEqual(text.y + text.height);
            }
            expect(screen.errors).toEqual([]);
        });
    }
}
