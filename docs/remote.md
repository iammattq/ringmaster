# Connecting remotely

Reaching the PC, and opening the board and previews from a phone, over Tailscale.

For the PC and for the phone, the recommended link is [Tailscale](https://tailscale.com): put the machines on one tailnet and nothing else is exposed. Ringmaster's board listens on localhost only, and `ringmaster previews` on 127.0.0.1 only; Tailscale is what carries them to your phone.

- **The PC over SSH:** set `pc` (machine config) to the PC's tailnet host name, e.g. `my-pc` (or `my-pc.<tailnet>.ts.net`); it is passed to `ssh` as the host, so it must work with a plain `ssh my-pc`.
- **The board on a phone:** on the machine that runs the board, with Tailscale installed and signed in:

  ```sh
  ringmaster phone
  ```

  It sets up `tailscale serve` and `remoteHost` where they aren't yet, restarts the board and the previews if they have to learn the new name, checks the name leads to the board, then shows the address and a QR code. Scan it with the phone's camera; Tailscale has to be on there too. The code approves that phone: it works once, for ten minutes, and from then on that browser opens the board without one. It changes nothing that is already right and names each change it makes. What it can't do itself (Tailscale off or signed out, something else already served at that address) it says, with the fix; if it stops after putting the board on your tailnet, it also prints the command that takes it off again.

  The board lets in approved phones only at that address; anything else on your tailnet gets a page that says how to be approved, and no data. On the computer itself (localhost) it asks nothing. Settings (the gear, or the phone's menu) lists the approved phones, and Remove shuts one out at its next request. On an iPhone the Home Screen app is approved apart from Safari: open it and type the code that `ringmaster phone` prints under the QR code.

  The iPhone app is approved with the same code: scan it in the app. The app keeps its own token in the iPhone's Keychain and sends it to that board's address alone; Settings lists it as "iPhone, Ringmaster app", and Remove ends it. It can read the board and answer, but an approval that needs your key can't be given in it: the app opens the board's page in Safari for that, and Safari is approved apart from the app, with a code of its own.

  The app gets the board's notifications too, straight from this computer through Apple, once a key from your Apple account is installed here (`ios/tools/app-release.md`, "Notifications, once", has the steps). It asks for them after it is approved. A decide, a look or a run can then be answered from the notification itself, on the Lock Screen after Face ID or the passcode, and a repeating one silenced for an hour; one that needs your key, or that changed since, opens in the app instead. The app also asks which of your approved browsers are on the same phone: those stay quiet while Apple takes the app's notifications, so nothing arrives twice. Settings, in the app and here, says for each phone whether its notifications are on. The text of a notification passes through Apple, as the web's passes through the browser's maker; without the key nothing goes to Apple, and every browser keeps its own.

  By hand, the same steps: `tailscale serve --bg 4777` (the board's port), set `remoteHost` in the machine config to that machine's tailnet name, e.g. `laptop.<tailnet>.ts.net`, and restart the board. The board then accepts that name as Host and as an https origin; Tailscale's own access rules decide which devices reach it, and the board which of those it lets in, so the phone still needs a code from `ringmaster phone`. `ringmaster doctor` checks that the name leads to the board.

  <img src="images/phone.png" alt="The board on a phone: Your work spread out, a decide on top, the columns behind tabs" width="300">

  *The board on a phone (402 px wide): Your work spread out with a decide on top, the columns behind tabs.*
- **Previews on a phone:** `ringmaster previews` (the `ringmaster-previews` service) serves built previews on 127.0.0.1:4790; reach them behind `tailscale serve --set-path /preview` (`previewsDir` and `previewsPort` in the machine config change the folder and port). They ask for no approval: whatever Tailscale lets reach that machine can open them. A preview shares the board's address there but not its rights: the browser runs it in a sandbox, so its script can't read the board or press anything on it. So nothing a preview saves in the browser (`localStorage`, cookies) outlives the page, a link from it to another site opens in the sandbox too, a page can't reach into a page it shows in a frame (`contentDocument`; `postMessage` works), Safari doesn't show a new path a page gives itself (a new query or `#part` it does), and its address gets a key (`/preview/~…/<name>/`) that changes when the service restarts; the plain address always works.
- If Tailscale isn't on PATH with its default socket (a user-space install), `tailscale: { "cli": "<path>", "socket": "<path>" }` in the machine config tells `ringmaster phone` and `ringmaster doctor` where it is. If its `tailscaled` runs with `--tun=userspace-networking`, a device on your tailnet can reach the board's own port as if it were the computer itself, without being approved; `ringmaster phone` warns of it. Allow only port 443 to that machine in the tailnet's access rules, or run `tailscaled` without that option.

## Add a computer

Ringmaster can run jobs on your other Linux computers and Macs. Both computers need Tailscale, a private network between your own devices.

**Not finished yet.** You can approve a new computer, but it gets no jobs: checking it and sending it work come with a later version. Until then nobody can log in to it this way.

1. On the new computer, install Tailscale from https://tailscale.com/download and sign in with the account your Ringmaster computer uses.
2. On your board, open Settings, and under Computers press Add a computer. Copy the line for Linux or Mac. Or open your board's Tailscale address with `/join` at the end on the new computer, and copy it there. (`ringmaster join-line`, or `ringmaster join-line mac`, prints the same line.)
3. Paste it in a terminal on the new computer. It says what it will change and asks before it starts.
4. In Settings on your board, type the code the terminal shows, pick the projects, and approve with your key: your phone's passkey, or a USB key. With only a phone, do this on the phone at the board's Tailscale address. The code works for ten minutes and five tries.

The new computer gets the code of the projects you pick and no others. To add one later, paste the line there again. If a computer you don't know asks, press Not mine: it gets nothing, and can't ask again for a day.

You don’t need to open a port, change your router or turn on Tailscale Funnel. If anything asks you to, stop: it isn’t part of this.

If the terminal says FAILED, nothing ran: copy the line again. If it fails twice, don’t add this computer yet.

After a Mac restarts, someone has to sign in before it can take jobs.

To undo everything the line set up, on that computer:

```sh
sudo ringmaster-computer remove
```

Where that isn’t found, the terminal gave the longer one: `sudo /etc/ringmaster/computer/ringmaster-computer remove`.

What it sets up is an SSH server of Ringmaster's own, on the computer's Tailscale address and port 2222 only, and firewall rules that keep everything else away from it. It takes the key of the computer that made the line and nothing else: no passwords, no root, no other address. The computer's own logins and SSH settings stay as they are. All of it is in `/etc/ringmaster/computer`, systemd units (`ringmaster-ssh`, and `ringmaster-firewall` with its timer) or one launchd service (`dev.ringmaster.ssh`), and the `ringmaster-computer` command.

The Linux side is tried in a sandbox (`core/join/sandbox.sh`). The Mac side has never run on a Mac.
