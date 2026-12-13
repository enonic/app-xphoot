# xpHoot

![xpHoot Logo](./src/main/resources/assets/img/logo.svg)

A quiz game for [Enonic XP](https://enonic.com): the quiz runs on a big screen, and everyone plays on their phone.

## The Quest

Once upon a time, three backend-developers that were awed by the enjoyment of [Kahoot!](https://kahoot.it) asked themselves how difficult it would be to create a (suspiciously) similar app using Enonic XP. They wondered if the powers of [lib/xp/websocket](https://developer.enonic.com/docs/xp/stable/api/lib-websocket), a single sprint, their bare hands and meagre front-end skills would be enough to conquer this quest?

## The Journey

Filled with fear of the dreaded beast of the css, but equally encouraged by the apparent mightyness of the spiked club of websocket-lib they left their safe haven of backendtown, and started designing the application flow. And it was beautiful. The pieces clicked together like they had been practicing all their life for this particular task, and the websocket-lib swashed away all the foes of complexity. 

After only two days of travel, the beast of css stood before them, the last obstacle before they could be successful. And it was indeed a mighty opponent, but with guidance by the wise masters of frontend and the secret, ancient algorithm of "changing stuff and seeing what happens", they were able to slay the beast and capture the...eh..artifact of xpHoot. 


## Features

* Quizzes are made and kept in Content Studio: questions with two to four answers, an image, a song or an
  audio file, and their own time to answer.
* Players join by scanning the QR code on the big screen, so only a nickname is left to enter. They may add
  a photo too, which the big screen shows next to their nickname in the lobby and on the scoreboard;
  players without one get the first letter of their nickname in a coloured circle, which their phone shows
  as they type it, in the same colour. The lobby shows every
  nickname whole, bigger the fewer players there are.
* Players can change their answer while the question is open; a bar on their phone shows the time left. After
  each question their phone shows how it goes for them, while the big screen shows the leaders: the points
  they got, their place and how it moved, how far they are behind the next player (or ahead, when leading),
  and how many right in a row. Under that, a short board: the top three, then, if places are left out, a gap,
  and the player between the nearest rivals. At the end: their place and score, how many they got right, their
  best streak, the margin of their win or to the next place up, and the same board of the final scores.
* A question's image gets most of the big screen: the answers take a third of it instead of half, and a
  wide image the whole width, under the countdown and the answer count.
* The big screen shows how many picked each answer, then the scoreboard: first the points each player gained
  (+0 too) next to their total, then the points go into the totals and the players move to their new places.
  The final scoreboard gives the top three gold, silver and bronze, and each phone turns the colour of its
  player's place.
* The host runs the game from a phone or laptop: remove a player from the lobby, start, pause and skip ahead.
* Any number of big screens can show a game, e.g. in more rooms.
* Phones that go to sleep or lose the connection catch up where the game is when they come back: a
  connection that died without a word is noticed within seconds, and at once when the phone is unlocked.
* Results are saved, and each result has its own page.
* English and Norwegian, following the browser's language.
* Works well on phones, with a screen reader and with a keyboard; installable as an app.
* Background music for the quiz, and a Christmas theme in the site config: a Santa hat on the logo, snow on the front page,
  the big screen and the phones, and sleigh bells.

## Requirements

Enonic XP 8.1 or later, on one node or a cluster (see [Clusters](#clusters)).

## Getting started

Install the app. The first time it starts, it creates the **xpHoot** project with a site and some sample
quizzes, and publishes them. In a local XP, the site is at http://localhost:8080/site/xphoot/master/xphoot.

* The front page lets players join and hosts start a game.
* **`<site>/remote`** is the remote control, where a host starts and runs a game, on a laptop or phone
  (**Host a game** on the front page): pick a quiz and a **host PIN** (4 to 32 letters and digits; upper and
  lower case are the same), then **Open the big screen**: the lobby opens in a new tab, for the projector.
  The big screen link is short, `<site>/host/<code>` with the game's 8-letter **screen code**, so it is easy
  to type on the computer at the projector.
* **`<site>/host`** is a big screen (**Show a game** on the front page): it asks for the screen code, which the
  remote control shows, and then shows that game. Any number of big screens can show one game, and players
  join with the game PIN or the QR code on any of them.
* **`<site>/player`** is where players join on their phones.

In Content Studio, the preview of a quiz is the remote control with that quiz picked: pick a host PIN and
press **Start** to try it out, also before it is published.

To host a given quiz, select it in Content Studio and open the **Host** panel on the right: it has the link
that opens the remote control with the quiz picked (`<site>/remote?game=<id>`).

### How a game runs

The server runs the game: it keeps the players, their answers and scores, and moves the game on when a
step's time is up. The big screens only show the game, and the remote control drives it. So a big screen can
be reloaded, closed or opened later at any point, and shows the game where it is; a game also goes on with
no big screen at all.

The remote control has the buttons:

| Button | What it does |
|--------|--------------|
| Go!    | Starts the first question, once someone has joined. |
| Pause  | Stops the clock, the music and answering on phones. Press again to go on. |
| Next   | Ends the question now, or moves on from the answers or scores. |
| Mute   | Turns the sound off on all big screens, and on again. Also in the lobby. |
| Play sound | Plays a crowd cheering on the big screens, over the game music; sleigh bells with the Christmas theme. A question's music comes first: it stops the sound, and no sound plays over it. |

In the lobby, the × next to a nickname removes that player, e.g. for an unfitting nickname. They can join
again with another one.

Sound plays on the big screens; **Mute** on the remote control silences them all. Browsers play sound only
once the page has had a click or a key press: if one holds it back, the first click on the big screen (e.g.
the double click for full screen) or entering the screen code starts it. Chrome and Edge play it at once in
the installed app, and in Safari the site's **Auto-Play** setting can allow it.

### Remote control

A game has one remote control at a time. A reloaded remote control goes on with its game. To control a
running game from another device, open **Control a running game** on the remote control page and enter the
game PIN and the host PIN; the other device then no longer controls it. A game whose remote control is gone
waits until one takes it over.

Only someone with the host PIN can control the game: after 10 wrong host PINs, a game takes no more remote
controls.

### Scoring

A right answer gets 1000 points if given at once, down to 500 at the last moment. A question has 20
seconds unless it sets its own time (5 to 240 seconds). Time while paused does not count.

## Site settings

Edit the xpHoot site in Content Studio and open the app's settings:

* **Theme**: Standard, or Christmas: a Santa hat on the logo, snow on the front page, the big screen and the phones, and sleigh bells instead of
  cheers for the remote control's **Play sound**.
* **Base public URL**: the address players see on the big screen and in the QR code, e.g. when XP is behind
  a proxy. The address of the request is used when empty.
* **Music country**: the two-letter code of the Apple Music store that songs come from, e.g. NO. The US store
  is used when empty, and for songs the store does not have.

## Music in questions

A question can play music while it is open, from the first of these that works:

1. **Song (Apple Music)**: pick a song from Apple Music in the question.
2. **Song (Deezer)**: pick a song from Deezer.
3. **Audio file**: an audio file uploaded to Content Studio.

For songs, their 30 second preview plays. No account, subscription or key is needed, neither for editors nor
for players: the previews are free to play. The previews are looked up when the question is played.

**Background music** for the whole quiz is an audio file set on the quiz.

## Results

When a game ends, its results are saved in the **results** folder of the site and published. Open a result
to see the players ranked by score.

## Languages

The pages are in Norwegian (bokmål) for browsers that ask for Norwegian (nb, nn or no), and in English
otherwise. The text is in `src/main/resources/i18n`: `phrases.properties` (English) and
`phrases_no.properties`. To add a language, add a `phrases_<code>.properties` with the same keys and let
`lib/xphoot/i18n.js` choose it.

## Clusters

The app runs on a cluster of XP nodes, and players, the big screen and remote controls may be connected
to different nodes:

* Running games are kept in shared maps (lib-grid), which every node sees; changes are locked across the
  cluster.
* XP sends a websocket message only to the sockets connected to the node that sends it, so messages for
  other sessions also go to the other nodes in a distributed event (`lib/xphoot/relay.ts`); each node passes
  them on to its own sockets.
* Answer times are measured on the server, so keep the nodes' clocks in sync (e.g. with NTP); a few
  seconds of slack are allowed.
* A load balancer does not need sticky sessions. If a node goes down, its pages reconnect to another one
  and go on with their game.
* The sample project is created once, by the cluster leader.

## Security

* **Content Security Policy**: every page sets a strict policy with XP 8.1's CSP API
  (`lib/xphoot/csp.js`). Scripts, styles, images and fonts come only from the site itself, with no inline
  code (images may also be `data:` URLs, for players' photos), and Trusted Types are enforced. The big screen page may also play song previews from Apple Music
  (`audio-ssl.itunes.apple.com`) and Deezer (`*.dzcdn.net`). Live pages can only be framed by the site
  itself; Content Studio may frame previews. To add sources, e.g. for a proxy in front of XP, extend
  `lib/xphoot/csp.js`.
* **Nicknames** are cleaned up on the server before anyone sees them (`lib/xphoot/nick.js`). Control,
  right-to-left and zero-width characters are removed, piled-up accents are cut back to two, and a
  nickname is at most 20 characters long. Nicknames that look the same, like `alice` and `ALICE`, count as
  taken.
* **Photos** are made small on the player's phone: the middle of the picture, as a 192×192 JPEG of about
  10 kB. The server takes only a JPEG data URL of at most 32 kB (`lib/xphoot/avatars.ts`) and keeps it
  apart from the game, for as long as the game can last; pages show it only as an image, which is why
  their policy allows images as `data:` URLs. Photos are never saved with the results. The remote control
  shows the photos in the lobby, so the host can remove a player whose photo does not belong on the big
  screen, which removes the photo too.
* **Everything else players send** is checked too: game PINs must be five digits, oversized or malformed
  messages are ignored, answers count only for the open question, and scores only for players in the
  game. The media API serves only images and audio files.

## Development

The server code (controllers, APIs, `lib/xphoot`) and the page scripts (`assets/js`) are TypeScript, and the
stylesheets (`assets/css`) are Less, with the colours shared in `_palette.less`. They sit next to the other
resources in `src/main/resources` and are compiled to `build/compiled`:

* server code to CommonJS for XP's GraalJS engine (`tsconfig.json`), with the XP library types from
  `@enonic-types`, e.g. `import {csp} from '/lib/xp/portal'`;
* page scripts to ES modules the browser loads as they are (`assets/js/tsconfig.json`), and the service worker
  as a classic worker script (`assets/js/tsconfig.sw.json`);
* stylesheets with `build-css.mjs`;
* then `build-assets.mjs` minifies the scripts and stylesheets with [esbuild](https://esbuild.github.io), each
  file on its own, and writes a Brotli (`.br`) and a gzip (`.gz`) copy of them and of the SVGs beside them.
  lib-asset serves the copy the browser accepts, so nothing is compressed per request.

Build with `./gradlew build`; it needs JDK 25. Gradle downloads Node and [pnpm](https://pnpm.io) itself
([node-gradle](https://github.com/node-gradle/gradle-node-plugin)); with `-PnodeDownload=false` it uses
the ones on the PATH instead. The build also runs the server tests (XP's script test runner, in `src/test`).

Without Gradle:

```sh
pnpm install
pnpm build          # or build:server, build:client, build:css, build:assets
```

The browser tests use [Playwright](https://playwright.dev). They serve the compiled pages without XP and stand
in for the game server:

```sh
pnpm build
pnpm exec playwright install chromium
pnpm test:browser
```

Both run in GitHub Actions on every push.

## Credits

The sounds of the remote control's sound button, trimmed and evened out, are from Wikimedia Commons:
[Sleigh bells](https://commons.wikimedia.org/wiki/File:Sleigh_bells.wav) by The Midnite Wolf (CC0) and
[Hurray](https://commons.wikimedia.org/wiki/File:Hurray.ogg) by starlite (public domain, from PDSounds).
