# Ringmaster for iPhone

A native SwiftUI app that opens the board running on your computer. iOS 26, iPhone only, no packages. The type is Inter
(`Inter-LICENSE.txt`). Open
`Ringmaster.xcodeproj`; new files in `Ringmaster/` and `RingmasterTests/` join the project by themselves.

## Build, test, capture

The Mac does all three through heavy, from the repo's root on the laptop:

```sh
ios/tools/mac.sh ios-tests out/tests ios/tools/test.sh   # the unit tests
ios/tools/mac.sh ios-shots out/shots ios/tools/shots.sh   # frames.txt, light and dark
ios/tools/mac.sh ios-clips out/clips ios/tools/clips.sh   # clips.txt, recorded
ios/tools/mac.sh ios-all out/all ios/tools/all.sh        # all three
ios/tools/mac.sh ios-drop out/drop ios/tools/push.sh drop # Drop against the real server, and the swipes' pictures and clip
ios/tools/mac.sh ios-sign out/sign ios/tools/push.sh sign # this phone's key added, saved and signing, against the real server
ios/tools/mac.sh ios-studies out/studies ios/tools/push.sh studies # studies and a build guide answered, unread and Rename, against the real server
```

`ONLY=<regex> HEAVY_ENV=ONLY` takes some of the frames. A debug build opens any screen by launch arguments
(`App/Launch.swift`): `-board sample`, `-tab`, `-page`, `-menu yes`, `-sheet`, `-connect start|checks|failed|approve`, `-look`,
`-demo`, `-idea <id>` (its chat; `new` is an empty one), `-ask yes` (the keyboard up, in a new chat if there is no `-idea`),
`-search <words>`, `-open done,line` and `-scroll end|done` (the list), `-drop <id>` (its confirm, on the list or over `-idea`), `-scroll top` (a chat), `-line <id>` (a chat opened at that line), `-list open` (what there is to answer on it), `-refine <study>|guide` (its box open), `-rename <id>`, `-join <id>` (its list to join to), `-lines yes` (Prod's list open), `-unread yes` (that list), `-study look` (a study in For you), `-item <id>` with `-sheet foryou`, `-fill note|box`,
`-press <n>` (an answer of the card), `-touch yes` (the board wants the key), `-key waiting|saved|changed` (this phone's own key: with `saved` such a press waits with the approvals), `-approve <codes>` (each one's first choice waits; `-changed <code>` puts another question under one, `-pair <look>,<decide>` answers a look “Good” with a picture and its merge “Not yet”, `-send yes` sends them), `-report <id>`, and `-add feature|task|ask` (New's
window on that tab, with `-keys yes` for the keyboard, `-fill` for words, `-send yes` to send them and `-fail yes` for a board
that can't be reached). `SETTLE=5 HEAVY_ENV=ONLY,SETTLE`
waits longer before each picture. `node ios/tools/icons.mjs` makes the icons again from the board's,
with the app's own.

## On a real phone

`ios/tools/upload-testflight.sh` builds the app on the Mac and uploads it to TestFlight; `--dry-run` stops before Apple.
The Apple steps it needs first are in `ios/tools/app-release.md`. The project has no team ID: the script adds it from the
Mac for its own build. Leave it out if Xcode offers to save one.

## Where things are

| Folder | What |
| --- | --- |
| `App/` | the app, `Session` (which board, theme), launch arguments, demos for recordings |
| `Data/` | the server's types, the live socket, `BoardSource` and its live client, `Board` (what every screen reads) |
| `Sample/` | the made-up board: `BoardSource`'s other half, for tests, pictures and "Look around with sample data" |
| `Shell/` | tab bar, header, side menu, sheets, `Nav` (what is on screen) |
| `Connect/` | the address, the four checks, the failure screens |
| `Product/`, `Tabs/` | the four tabs |
| `Ideas/` | the ideas and their chat, the For you cards, the input box and its files |
| `Brand/` | colours, type, icons, small parts |

A screen reads `@Environment(Board.self)` and never a source. `Data/BoardState.swift` has only the fields the app reads:
add one there, with its name from `core/types.d.ts`. A press is a case of `BoardAction` in `Data/LiveMessage.swift`, sent
with `board.send`.

## Where the next parts go

- **Sign-in (T1000):** `Data/SignIn.swift`. The app trades `ringmaster phone`'s code for a token of its own, keeps it in the
  Keychain by the board's host name, and sends it to that host only. The board takes it at its Tailscale name alone, for the
  routes in `APP_ROUTES` (`core/board/server.mjs`): a new call from the app has to be added there.
- **Flow map (T1002):** replace `Product/FlowMap.swift`; it takes a `BoardState` and the time. `Product/Station.swift` has the counts and lines.
- **Cards and stations (T1003):** add a case to `Nav.Sheet` and its view in `Shell/Sheets.swift`. A tap on the map opens them (`ProductView`).
- **A stop's list (T1076):** `Sheets/StopCards.swift` has the rules: a card's one status, its short title, and what its own page says beside its
  details, since the row leaves it out. The web's are in `board/src/flow/StopList.tsx`: change them together. `RingmasterTests/StopCardsTests.swift` has the
  cases of `test/t1064-stop-lists.test.ts`.
- **Answers and files (T1004):** every press is a case of `Press` in `Data/Actions.swift`, sent with `board.press`; its body is
  what the web sends, and `RingmasterTests/AnswerTests.swift` holds the two together. `board.press` asks the board first
  whether the press needs your key. If the question fails, nothing is sent. Never send such a press with `board.send`. The box for words, pictures and files is `Ideas/Composer.swift`.
- **Signing (T1013):** a press that needs your key is signed with this phone's own, after Face ID. `Data/PressKey.swift` has the
  key, one per board, made in the Secure Enclave and never out of it. `Data/Signing.swift` has what is signed: the board
  writes the text, and the app refuses it unless every line is an answer you pressed, in your words. For a card made for a
  worker it takes one line that says only that, for the worker your option names. `Ideas/SignSheet.swift` shows the project and
  that line from the text itself. Without a saved key, or on a board that doesn't offer it,
  the press opens the board's page in Safari as before. A notification's button never signs. The board's check is
  `core/press-sign.mjs`; `RingmasterTests/press-key.json` holds the two together, with a test on each side. The Simulator has no
  Secure Enclave, so there the key is a stand-in: Face ID by the chip shows only on a real phone.
- **Approvals (T1034):** one pressed in For you isn't signed at once. It waits in `Product/Approvals.swift`, a list per project, in memory
  only, and leaves For you's cards. A green button beside New opens the list; one Face ID signs all of it, as one press. The rules are the web
  tray's (`board/src/stack/tray.ts`): change them together. One whose question changed is marked, is back in For you, and isn't sent.
  What goes with a line unsigned, and how many pictures, is told under it. What wasn't sent is said in whichever project is open, until it is put
  away or has gone; a line about a whole send that failed goes too once none of what it was about waits any more.
  Closing the list, or opening another project, before Face ID is up stops the send.
- **Ideas (T1020):** the list is the page and a chat is pushed over it by the `NavigationStack` in `Product/ProductView.swift`,
  while `Nav.chat` says so. The stack is never more than that one page deep: New in an open chat shows an empty one in its
  place, so back is always the list. A chat opened by a launch argument shows the chevron without "Ideas" (the list
  was never on screen to name it); one opened from the list has both. What has to outlive the page (words, a send on its way) is in `Desk` and `IdeaChat.Talk`.
- **Ideas' groups and moves (T1029):** `Ideas/IdeaRules.swift` has the board's rules: which group an idea is in, its lines, and
  what can be done with it, which the row, its swipes, its long-press menu and the chat's bar all read. The web's are in
  `board/src/ly1/shape/IdeasList.tsx`. `RingmasterTests/idea-places.json` holds the two together: a test on each side reads it, so change
  it with them. A board is offered only what it takes, told by what it sends (`ideaItems`: Done and Park; `dropped`: Drop).
- **An idea's studies, guide and work (T1043):** `Ideas/IdeaArtifacts.swift` has the board's rules (a study's row and its buttons, the
  guide, what is being made, what is new to read, the search; which answers wait in For you is in `Data/Waiting.swift`: opening one only makes it
  no longer new, T1048) and `Ideas/StudyAnswers.swift` draws them, in the chat and in For you.
  The web's are in `board/src/` and `core/board/unread.mjs`, `find.mjs`. `RingmasterTests/idea-artifacts.json` holds the two together: `test/t1043-ios-artifacts.test.ts`
  makes it from the web's side (`IDEA_ARTIFACTS_OUT=<file>` writes it anew). What a board takes is told by what it sends: a guide's `digest`
  (Queue, Discard), `joined` (an answer by a study's name, Rename, the unread list), `work` (Stop).
  `ios/tools/beside.sh` takes the board's own page at 390, on the app's sample, to lay beside.
- **Join (T1076):** `Ideas/JoinIdea.swift`, the web's `board/src/ly1/shape/JoinPicker.tsx`. Undo is on the chat's line while the board says it can be taken back.
- **A card's chat (T1077):** `Sheets/CardChat.swift`, the web's `board/src/ly1/CardChat.tsx`. `CardTalk` has its rules (the thread's order, the
  host's note and where it goes) and is tested on the web's own `board/e2e/fixture/card-chats.json`; `CardSend` sends, and reads the thread first so
  a note never goes twice. Only `GET /api/card-chat` was added to `APP_ROUTES`: a board without it says it needs its update. Wake and Stop stay on the board.
- **Silence (T1076):** `Silence` in `Data/Actions.swift`, drawn by `AlarmActions` in `Ideas/ForYouStack.swift`. Only a board that sends `silences` offers it.
- **Drop (T1029):** `Ideas/DropConfirm.swift`. It asks `GET /api/idea-drop` what goes, says that in the system's alert and sends the
  key it came with; when the board says the list changed, it asks again. Never send a Drop without a key someone was shown.
- **New (T1022):** the web's + window, `Product/AddWindow.swift`, over everything by `RootView`; `Nav.adding` says it
  is open and holds each project's last tab, what is on its way and what didn't go (a line each, until dismissed or
  sent again). Its words are drafts in `Desk`, one a tab. New on Ideas and in an open chat starts a chat instead.
- **Knowledge, Metrics, Settings (T1005):** `Tabs/`. What they read beside `/api/state` is in `Tabs/PagesData.swift`, a GET each,
  with its sample in `Sample/`. They only show: a change opens the board's page in Safari. The one exception is this phone's key, which
  Settings makes and sends; it counts only once you save it on the laptop. Their icons are `Tabs/Pages.xcassets`,
  since `tools/icons.mjs` writes `Icons.xcassets` afresh.
