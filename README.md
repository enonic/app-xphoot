
# xpHoot App

![xpHoot Logo](./src/main/resources/assets/img/logo.svg)

## The Quest

Once upon a time, three backend-developers that were awed by the enjoyment of http://kahoot.it asked themselves how difficult it would be to create a (suspiciously) similar app using Enonic XP. They wondered if the powers of [lib/xp/websocket](https://developer.enonic.com/docs/xp/stable/api/lib-websocket), a single sprint, their bare hands and meagre front-end skills would be enough to conquer this quest?

## The Journey

Filled with fear of the dreaded beast of the css, but equally encouraged by the apparent mightyness of the spiked club of websocket-lib they left their safe haven of backendtown, and started designing the application flow. And it was beautiful. The pieces clicked together like they had been practicing all their life for this particular task, and the websocket-lib swashed away all the foes of complexity. 

After only two days of travel, the beast of css stood before them, the last obstacle before they could be successful. And it was indeed a mighty opponent, but with guidance by the wise masters of frontend and the secret, ancient algorithm of "changing stuff and seeing what happens", they were able to slay the beast and capture the...eh..artifact of xpHoot. 


## Features

* Easily create and manage quizzes in the Content Studio, where a quiz shows its questions, answers and pictures
* Support for Images in questions
* Support for Apple Music and Deezer songs and uploaded audio files in questions
* Quiz background music
* Players join by scanning the QR code on the shared screen, and may add a profile picture; the phone remembers both for the next game
* The host runs the game from a remote control on a phone or laptop (`<site>/host`), and any number of shared screens can show it (`<site>/screen`)
* A control link hands the game to another device: only the host PIN is needed
* A site may ask for a **Start PIN** before a new game can be started
* Results are stored and will be used for statistics in future versions
* English and Norwegian
* Light and dark colours on the phones: as the phone is set, or picked by the player
* Installs as an app: a scanned QR code goes to the open window, and on Android a picture can be shared to it as the profile picture
* Christmas theme

## Music

Songs in questions are picked from Apple Music or Deezer in Content Studio, and their 30 second preview is played.
No account or key is needed. 

To choose the Apple Music store the songs come from:
- Edit the xpHoot site in Enonic XP.
- Click the pencil icon to edit the xpHoot App settings.
- Enter the two-letter **Music country**, e.g. NO. Click Apply and then Save.

The US store is used when it is empty. The same settings have the **Theme** (Standard or Christmas) and the **Start PIN**: when it is set, the remote control asks for it to start a game. Ten wrong ones in a row stop new games for ten minutes.

The QR codes and the links between the pages use the site's own **Base URL** (the site's form in Content Studio) when it is set, e.g. `https://quiz.example.com`. Without one they use the address the page was opened on, which follows virtual hosts.

## Building

Requires Enonic XP 8.1 or later. Build with `./gradlew build` (JDK 25); Gradle downloads Node and pnpm.
Browser tests: `pnpm build && pnpm test:browser`.

## Credits

Sounds from Wikimedia Commons: [Sleigh bells](https://commons.wikimedia.org/wiki/File:Sleigh_bells.wav) by The Midnite Wolf (CC0) and
[Hurray](https://commons.wikimedia.org/wiki/File:Hurray.ogg) by starlite (public domain).
