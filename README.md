# TRIX

Browser multiplayer card game for 4 players.

## Run locally

1. Install Node.js 18 or newer.
2. Open a terminal in this folder.
3. Run:

   npm install
   npm start

4. Open http://localhost:3000 in four separate browser tabs or windows.
5. Player 1 clicks HOST A ROOM. The other three enter their names and join with the room code.
6. When all four players are in the lobby, the host starts the game.

For phones or tablets on the same Wi-Fi, find your PC IP address with ipconfig and open http://YOUR-PC-IP:3000 on the device. Allow Node.js through the Windows firewall if prompted.

## Deploy on Vercel

- The Socket.IO endpoint runs as `api/socket-io.js` and uses WebSocket transport at `/api/socket-io/socket.io`.
- Enable Fluid Compute / WebSockets for the Vercel project. Vercel closes WebSocket connections when the function reaches its maximum duration; the client reconnects and rejoins automatically.
- Game rooms are currently held in process memory. Vercel can place different players on different function instances, so reliable multiplayer across instances requires shared room state and pub/sub (for example Redis). For a small test, a single instance may work, but in-memory rooms are not durable.

## Rules implemented

- 32 cards, 8 cards per player.
- Follow the led suit when possible.
- Highest card of the led suit wins the trick.
- Five contracts: Diamonds, King of Hearts, Queens, Final, General.
- King of Hearts and Queens contracts can end a deal early. General never ends early.
- The contract selector gets x2 on points they personally earn in that deal.
- The match ends when all four players have selected all five contracts. Lowest total score wins.
