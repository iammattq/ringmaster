# Ringmaster on your iPhone, through TestFlight

The team builds the app on the Mac and uploads it. Five steps are yours, once, as they need your Apple sign-in. After
that a new build reaches your phone by itself. Nothing goes to App Review, and only you can install it.

## Your steps, once

About 15 minutes in all, in your browser, then one command on the laptop. The Mac has to be on for step 4. There is no
key or certificate to make: the Mac already has the ones your other app is uploaded with, and both work for every app in
your Apple account.

### 1. Register the app's ID (about 3 minutes)

1. On developer.apple.com, go to **Account**, then **Certificates, Identifiers & Profiles**, then **Identifiers**, then
   **+**. If Apple shows a new agreement first, accept it.
2. Choose **App IDs**, Continue, then **App**, Continue.
3. Description: `Ringmaster`. Bundle ID: **Explicit**, `dev.ringmasterai.app`.
4. In the list of capabilities, tick **Push Notifications**. The app doesn't use it yet, but the profile in step 3 would
   have to be made again if it were added later.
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
- **When the profile ends, or the certificate is renewed**, do steps 3 and 4 again, choosing the new certificate.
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
| Team ID, key ID, Issuer ID | only on the Mac. Never in this repo, a report or a message |
