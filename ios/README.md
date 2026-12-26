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
```

`ONLY=<regex> HEAVY_ENV=ONLY` takes some of the frames. A debug build opens any screen by launch arguments
(`App/Launch.swift`): `-board sample`, `-tab`, `-page`, `-menu yes`, `-sheet`, `-connect start|checks|failed|approve`, `-look`,
`-demo`, `-idea <id>` (its chat; `new` is an empty one), `-ask yes` (the keyboard up, in a new chat if there is no `-idea`),
`-search <words>`, `-open done,line` and `-scroll end|done` (the list), `-drop <id>` (its confirm, on the list or over `-idea`), `-scroll top` (a chat), `-item <id>` with `-sheet foryou`, `-fill note|box`,
`-press <n>` (an answer of the card), `-touch yes` (the board wants the key), `-report <id>`, and `-add feature|task|ask` (New's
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
- **Answers and files (T1004):** every press is a case of `Press` in `Data/Actions.swift`, sent with `board.press`; its body is
  what the web sends, and `RingmasterTests/AnswerTests.swift` holds the two together. `board.press` asks the board first
  whether the press needs your key. If it does, or the question fails, nothing is sent; the first opens the board's page in
  Safari. Never send such a press with `board.send`. The box for words, pictures and files is `Ideas/Composer.swift`.
- **Ideas (T1020):** the list is the page and a chat is pushed over it by the `NavigationStack` in `Product/ProductView.swift`,
  while `Nav.chat` says so. The stack is never more than that one page deep: New in an open chat shows an empty one in its
  place, so back is always the list. A chat opened by a launch argument shows the chevron without "Ideas" (the list
  was never on screen to name it); one opened from the list has both. What has to outlive the page (words, a send on its way) is in `Desk` and `IdeaChat.Talk`.
- **Ideas' groups and moves (T1029):** `Ideas/IdeaRules.swift` has the board's rules: which group an idea is in, its lines, and
  what can be done with it, which the row, its swipes, its long-press menu and the chat's bar all read. The web's are in
  `board/src/ly1/shape/IdeasList.tsx`. `RingmasterTests/idea-places.json` holds the two together: a test on each side reads it, so change
  it with them. A board is offered only what it takes, told by what it sends (`ideaItems`: Done and Park; `dropped`: Drop).
- **Drop (T1029):** `Ideas/DropConfirm.swift`. It asks `GET /api/idea-drop` what goes, says that in the system's alert and sends the
  key it came with; when the board says the list changed, it asks again. Never send a Drop without a key someone was shown.
- **New (T1022):** the web's + window, `Product/AddWindow.swift`, over everything by `RootView`; `Nav.adding` says it
  is open and holds each project's last tab, what is on its way and what didn't go (a line each, until dismissed or
  sent again). Its words are drafts in `Desk`, one a tab. New on Ideas and in an open chat starts a chat instead.
- **Knowledge, Metrics, Settings (T1005):** `Tabs/`. What they read beside `/api/state` is in `Tabs/PagesData.swift`, a GET each,
  with its sample in `Sample/`. They only show: a change opens the board's page in Safari. Their icons are `Tabs/Pages.xcassets`,
  since `tools/icons.mjs` writes `Icons.xcassets` afresh.
