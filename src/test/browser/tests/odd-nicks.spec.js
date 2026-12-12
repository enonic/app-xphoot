// Nicks are any text a player types: names of object properties must show and score like any other.
const {test, expect} = require('@playwright/test');
const {openScreen, createGame} = require('../helpers');

test('players called "__proto__" and "constructor" are shown with their scores', async ({browser}) => {
    const context = await browser.newContext({viewport: {width: 1280, height: 800}});
    const screen = await openScreen(context);
    const quiz = createGame(screen);
    await quiz.join('__proto__', 'constructor', 'toString');
    await expect(screen.locator('#joinPlayersTitle')).toHaveText('3 players joined');
    await expect(screen.locator('#players li')).toHaveText(['__proto__', 'constructor', 'toString']);
    await quiz.start();

    quiz.wait(3000);
    await quiz.answer('__proto__', 'blue');
    await expect(screen.locator('.answerCountValue')).toHaveText('1');
    await quiz.answer('constructor', 'red');
    await expect(screen.locator('.answerCountValue')).toHaveText('2');
    quiz.wait(2000);
    await quiz.answer('toString', 'blue');
    await quiz.next();
    await quiz.next();
    await expect(screen.locator('#scoresPlayers li')).toHaveText(['__proto__925', 'toString875', 'constructor0']);
    expect(screen.errors).toEqual([]);
});
