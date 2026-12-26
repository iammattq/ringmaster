# Ringmaster on your iPhone, through TestFlight

The team builds the app on the Mac and uploads it. For the first install five steps are yours, once, as they need your
Apple sign-in. After that a new build reaches your phone by itself. Nothing goes to App Review, and only you can install
it. For the board's notifications there are a few more, in **Notifications, once** below, and to sign approvals in the app, in **Signing approvals with Face
ID, once**.

## Your steps for the first install, once

About 15 minutes in all, in your browser, then one command on the laptop. The Mac has to be on for step 4. For this part
there is no key or certificate to make: the Mac already has the ones your other app is uploaded with, and both work for
every app in your Apple account. Notifications do need a key of their own.

### 1. Register the app's ID (about 3 minutes)

1. On developer.apple.com, go to **Account**, then **Certificates, Identifiers & Profiles**, then **Identifiers**, then
   **+**. If Apple shows a new agreement first, accept it.
2. Choose **App IDs**, Continue, then **App**, Continue.
3. Description: `Ringmaster`. Bundle ID: **Explicit**, `dev.ringmasterai.app`.
4. In the list of capabilities, tick **Push Notifications**: the app gets the board's notifications with it. If the App ID
   is there already without it, do steps 1 and 2 of **Notifications, once** instead.
5. **Continue**, then **Register**.

### 2. Create the app in App Store Connect (about 3 minutes)

1. On appstoreconnect.apple.com, go to **Apps**, then **+**, then **New App**.
2. Platform **iOS**. Name `Ringmaster`. Your language. Bundle ID: `dev.ringmasterai.app`, from the list. SKU:
   `ringmaster`. User Access: **Full Access**. Then **Create**.
   - No two apps in the store can have the same name. If `Ringmaster` is taken, use `Ringmaster AI`. The name under the
     icon on your phone stays Ringmaster either way.
   - If the bundle ID isn't in the list yet, wait a minute and load the page again.

### 3. Make the profile (about 3 minutes)

1. Back on developer.apple.com, in **Certificates, Identifiers & Profiles**, go to **Profiles**, then **+**.
2. Under **Distribution**, choose **App Store Connect**, then Continue.
3. App ID: the one that ends in `dev.ringmasterai.app`. Continue.
4. Certificate: the **Apple Distribution** one. Continue.
   - If there are several, run `ios/tools/setup-signing.sh check` in Ringmaster's folder on the laptop. It prints the
     date the right one ends. It also says NOT READY, as the profile isn't there yet.
5. Name it `Ringmaster TestFlight`, then **Generate**, then **Download**. You get a `.mobileprovision` file.

### 4. Give it to the Mac (about 1 minute)

In a terminal on the laptop, from Ringmaster's folder:

```
ios/tools/setup-signing.sh install ~/Downloads/Ringmaster_TestFlight.mobileprovision
```

Use the file's real name, if the browser gave it another. It should end with **READY. The Mac can sign Ringmaster for
TestFlight.** If the file is the wrong one, it says what is wrong with it and changes nothing.

Tell the team it says READY. The team then uploads the first build.

### 5. TestFlight on the phone (about 5 minutes)

1. On the iPhone, install **TestFlight** from the App Store, and open it with the Apple Account you use for App Store
   Connect.
2. In App Store Connect, open the app, then its **TestFlight** tab. Beside **Internal Testing**, press **+**. Name the
   group `Me`, leave **Enable automatic distribution** ticked, and **Create**. Then add yourself under **Testers**.
   - If it won't let you do this yet, do it when the first build shows on that tab.
3. When the first build has been processed, usually within an hour of the upload, Ringmaster shows in TestFlight on the
   phone. Press **Install**. If it isn't there, open the invitation Apple emailed you, on the phone. Later builds show there by themselves.

A TestFlight build stops opening 90 days after its upload. A new build starts the 90 days again.

## Notifications, once

The board sends the app its notifications through Apple, from the laptop, with a key that you make. Until it is there the
app works without notifications, and Safari or the Home Screen page on your phone keeps getting its own.

Steps 1 and 2 come before the next upload: the app now says that it uses notifications, so an upload is refused, before
anything is built, while the profile on the Mac doesn't have them. If you ticked Push Notifications before you made the
profile, both are done: `ios/tools/setup-signing.sh check` says READY.

1. **Push on the App ID** (about 1 minute). On developer.apple.com, in **Certificates, Identifiers & Profiles**, go to
   **Identifiers** and open the one that ends in `dev.ringmasterai.app`. Tick **Push Notifications**, then **Save**, and
   confirm. This ends the profile you made, so do the next step too.
2. **The same profile again** (about 2 minutes). Go to **Profiles** and open `Ringmaster TestFlight`. Press **Edit**, then
   **Save**, then **Download**. Don't make a second one. Give it to the Mac, which has to be on:

   ```
   ios/tools/setup-signing.sh install ~/Downloads/Ringmaster_TestFlight.mobileprovision
   ```

   Use the new file's real name: the browser may have put a number after it. It should end with READY.
3. **The key** (about 3 minutes). Go to **Keys**, then **+**. Name it `Ringmaster push` and tick **Apple Push Notifications
   service (APNs)**. If it has a **Configure** button, press it and choose **Sandbox & Production** and **Team Scoped (All
   Topics)**. Then **Continue**, **Register**, and **Download**. You get `AuthKey_….p8`. Apple lets you download it once, so
   don't close the page before you have it.
   - This isn't the API key that uploads builds: that one can't send notifications.
   - Apple allows two of these keys. If you already have one for all topics, and its file, it works here too.
4. **Your Team ID** is ten letters and digits, on developer.apple.com under **Account**, **Membership details**.
5. **Install the key** on the laptop. This works only once the Ringmaster release that has the app's notifications is
   installed there; before that the command says it can't find `apns.mjs`.

   ```
   node ~/.local/share/ringmaster/current/core/board/apns.mjs install ~/Downloads/AuthKey_XXXXXXXXXX.p8 <team id>
   ```

   Use the file's real name: the key's ID is in it. It asks Apple whether the key works before it keeps it, and says what
   is wrong if it doesn't. The key goes in Ringmaster's state folder, readable by you alone, and never leaves the laptop.
   Then keep the downloaded file somewhere safe, or delete it: a new key can always be made.
6. **On the phone**, open the app from a build made after this and press **Turn on** when it asks. Settings in the app
   turns them off again, and lists the browsers on the phone that should stay quiet meanwhile.

## Signing approvals with Face ID, once

The app can sign what you approve with a key of its own, so an approval no longer opens Safari. The key is made in the
iPhone's secure chip and can't leave it. About 5 minutes, in this order.

1. **On the laptop, the Ringmaster release first.** Install the release that has this (T1013) before you save the key. An
   older release can't read a list with the app's key in it: it then takes no approval at all until you go forward again.
   The same goes for going back to an older release later: take the app's key out first, as below.
2. **On the phone**, install the TestFlight build made after it. In the app, go to **Settings**, **Keys**, and press
   **Add this phone's key to your board**. The app shows the key's code, four groups of four.
3. **On the laptop**, open the board's `/keys` page. Under **Waiting to be saved** is **iPhone app**. Tick it only if its code
   is the one on the phone, letter for letter. Then run the command the page shows, in a terminal. It asks for your
   password: nothing can add a key without that. Do it right after a restart, before any agent runs, as the page says.
4. **On the phone**, Settings now says **Signs with Face ID**. Approve something that needs your key. The app shows what you
   sign, in full. Press **Sign with Face ID**, and look at the phone. Safari doesn't open.
5. **To see that the app's key signed it**, run this in the project's folder on the laptop. For the newest signed approval it
   prints what it answered, then `"kind":"app"`. Without that last line a passkey signed it. (`private` is Ringmaster's own
   data folder; most projects have `.ringmaster`.)

   ```
   grep '"signed":' private/answer-presses.jsonl | tail -1 | grep -oE '"ids":\[[^]]*\]|"kind":"app"'
   ```

Keep the passkey or USB key you have. It is the way in when the app can't sign.

**After a new face, or Face ID set up again**, the key is dead for good: that is what stops someone who knows your passcode
from adding a face and approving. The app says so in Settings and approvals finish in Safari. Press **Make a new key**
there, then do steps 3 and 4 again. A new phone, or the app disconnected from the board, needs a new key too. The old key
stays in the list on the laptop, and signs nothing.

**To take the app's key out**, before you go back to an older release or when the phone is lost, run this in a terminal on the
laptop. It takes out every key an iPhone app made and leaves the rest of the file as it is, then shows the file as saved:
check that no key in it says `"kind": "app"`. It works at once, with nothing to restart, and approvals in the app then finish
in Safari. When no other key is left it changes nothing and says so: make a passkey first.

```
new=$(jq '.keys |= map(select(.kind != "app")) | if .keys == [] then error("no other key is left") else . end' /etc/ringmaster/press-keys.json) && printf '%s\n' "$new" | sudo tee /etc/ringmaster/press-keys.json
```

A lost phone can also open the board itself: end that too, on the board in **Settings**, under **Phones**, with **Remove**.

**What the board can't tell.** It checks that this key signed these very words for this board, once and just now. It can't
check that Face ID was asked, or that the key is in the chip: it has only the app's word, given when you compared the code.
So save a key only when you made it yourself, in the app from TestFlight, on your own phone.

## Uploading a build (the team)

Only when the designer asks for one, and only from the head of `main`:

```
ios/tools/upload-testflight.sh --dry-run   # everything up to Apple; uploads nothing and doesn't use the API key
ios/tools/upload-testflight.sh             # builds, signs, checks with Apple, uploads
```

Both run on the Mac through heavy. A dry run takes any commit and works before the profile is there: it then archives
without signing, and says what is missing. Do a signed dry run before the first upload.

- It needs a clean working tree. The build number is the time in UTC, so it always rises; the version is
  `MARKETING_VERSION` in the project.
- If the upload stops half way or its result is unclear, look at the TestFlight tab before running it again. Apple may
  already have the build.
- Each step's full output stays on the Mac, in `~/ringmaster-upload/logs`. It names the Apple team, so don't copy it
  into a report or this repo.

## Later

- **Is the Mac still ready?** `ios/tools/setup-signing.sh check` says so, with the dates the certificate and profile end.
- **When the profile ends, or the certificate is renewed**, open the profile on developer.apple.com, press **Edit**, choose
  the new certificate if there is one, **Save** and **Download**, and give it to the Mac as in step 4.
- **To take it off the Mac:** `ios/tools/setup-signing.sh --remove` deletes this app's profile and its build logs. The
  key and certificate stay, as the other app uses them.
- **To stop all uploads**, revoke the API key: App Store Connect, **Users and Access**, **Integrations**, **Team Keys**.
  That stops the other app's uploads too.

## Where things are

| What | Where |
| --- | --- |
| API key, certificate, signing keychain | the Mac's `builder` account, in the other app's signing folder. Only read, never copied |
| This app's profile | the Mac's `builder` account, where Xcode looks for profiles |
| The profile's name and dates, the last build number | `~/.ringmaster-signing` on the Mac |
| Team ID, key ID, Issuer ID of the upload key | only on the Mac. Never in this repo, a report or a message |
| The key for notifications, its ID and the Team ID | Ringmaster's state folder on the laptop, in `.push`. Never on the Mac or in this repo |
