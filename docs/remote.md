# Connecting remotely

Reaching the PC, and opening the board and previews from a phone, over Tailscale.

For the PC and for the phone, the recommended link is [Tailscale](https://tailscale.com): put the machines on one tailnet and nothing else is exposed. Ringmaster's board listens on localhost only, and `ringmaster previews` on 127.0.0.1 only; Tailscale is what carries them to your phone.

- **The PC over SSH:** set `pc` (machine config) to the PC's tailnet host name, e.g. `my-pc` (or `my-pc.<tailnet>.ts.net`); it is passed to `ssh` as the host, so it must work with a plain `ssh my-pc`.
- **The board on a phone:** on the machine that runs the board, with Tailscale installed and signed in:

  ```sh
  ringmaster phone
  ```

  It sets up `tailscale serve` and `remoteHost` where they aren't yet, restarts the board and the previews if they have to learn the new name, checks the name leads to the board, then shows the address and a QR code. Scan it with the phone's camera; Tailscale has to be on there too. It changes nothing that is already right and names each change it makes. What it can't do itself (Tailscale off or signed out, something else already served at that address) it says, with the fix; if it stops after putting the board on your tailnet, it also prints the command that takes it off again.

  By hand, the same steps: `tailscale serve --bg 4777` (the board's port), set `remoteHost` in the machine config to that machine's tailnet name, e.g. `laptop.<tailnet>.ts.net`, and restart the board. The board then accepts that name as Host and as an https origin; Tailscale's own access rules decide which devices reach it. `ringmaster doctor` checks that the name leads to the board.

  <img src="images/phone.png" alt="The board on a phone: Your work spread out, a decide on top, the columns behind tabs" width="300">

  *The board on a phone (402 px wide): Your work spread out with a decide on top, the columns behind tabs.*
- **Previews on a phone:** `ringmaster previews` (the `ringmaster-previews` service) serves built previews on 127.0.0.1:4790; reach them behind `tailscale serve --set-path /preview` (`previewsDir` and `previewsPort` in the machine config change the folder and port).
- If Tailscale isn't on PATH with its default socket (a user-space install), `tailscale: { "cli": "<path>", "socket": "<path>" }` in the machine config tells `ringmaster phone` and `ringmaster doctor` where it is.
