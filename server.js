const express = require("express");
const http = require("http");
const path = require("path");
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  path: "/api/socket-io/socket.io",
});
const PORT = process.env.PORT || 3000;

app.use(express.static(path.join(__dirname, "public")));

app.get(["/room", "/room/:code"], function (req, res) {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

const SUITS = ["C", "D", "H", "S"];
const RANKS = ["7", "8", "9", "J", "Q", "R", "10", "1"];
const MODES = ["DIAMONDS", "KING_OF_HEARTS", "QUEENS", "FINAL", "GENERAL"];
const rooms = {};

function makeCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  do {
    code = "";
    for (let i = 0; i < 8; i++)
      code += chars[Math.floor(Math.random() * chars.length)];
  } while (rooms[code]);
  return code;
}

function makeDeck() {
  const cards = [];
  SUITS.forEach(function (suit) {
    RANKS.forEach(function (rank) {
      cards.push({ id: suit + rank, suit: suit, rank: rank });
    });
  });
  for (let i = cards.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const temp = cards[i];
    cards[i] = cards[j];
    cards[j] = temp;
  }
  return cards;
}

function makePlayer(clientId, name, seat, isHost, socketId) {
  return {
    clientId: clientId,
    name: name,
    seat: seat,
    isHost: isHost,
    socketId: socketId,
    connected: true,
    score: 0,
    hand: [],
    selectedModes: [],
    tricksWon: 0,
  };
}

function error(socket, message) {
  socket.emit("errorMsg", message);
}

function sendState(room) {
  room.players.forEach(function (p) {
    if (!p.socketId) return;
    io.to(p.socketId).emit("state", {
      code: room.code,
      you: p.clientId,
      hostId: room.hostId,
      phase: room.phase,
      dealNumber: room.dealNumber,
      activeMode: room.activeMode,
      selectorId: room.selectorId,
      turnId: room.turnId,
      leadSuit: room.leadSuit,
      currentTrick: room.currentTrick,
      lastTrick: room.lastTrick,
      completedTricks: room.completedTricks,
      lastDeal: room.lastDeal,
      myHand: p.hand || [],
      players: room.players.map(function (x) {
        return {
          clientId: x.clientId,
          name: x.name,
          seat: x.seat,
          isHost: x.isHost,
          connected: x.connected,
          score: x.score,
          cardCount: (x.hand || []).length,
          tricksWon: x.tricksWon || 0,
          selectedModes: x.selectedModes,
        };
      }),
    });
  });
}

function scoreDeal(room, reason) {
  const scores = {};
  room.players.forEach(function (p) {
    scores[p.clientId] = {
      base: 0,
      total: 0,
      mult: p.clientId === room.selectorId ? 2 : 1,
      diamonds: 0,
      king: 0,
      queens: 0,
      final: 0,
      diamondCards: [],
      kingCards: [],
      queenCards: [],
      finalCards: [],
    };
  });

  room.completedTricks.forEach(function (trick) {
    const s = scores[trick.winnerId];
    if (!s) return;
    const cards = trick.plays.map(function (play) {
      return play.card;
    });

    if (room.activeMode === "DIAMONDS" || room.activeMode === "GENERAL") {
      const diamondCards = cards.filter(function (c) {
        return c.suit === "D";
      });
      s.diamondCards.push.apply(s.diamondCards, diamondCards);
      const n = diamondCards.length;
      s.diamonds += n * 10;
      s.base += n * 10;
    }

    if (room.activeMode === "KING_OF_HEARTS" || room.activeMode === "GENERAL") {
      const kingCards = cards.filter(function (c) {
        return c.id === "HR";
      });
      if (kingCards.length) {
        s.kingCards.push.apply(s.kingCards, kingCards);
        s.king += 75;
        s.base += 75;
      }
    }

    if (room.activeMode === "QUEENS" || room.activeMode === "GENERAL") {
      const queenCards = cards.filter(function (c) {
        return c.rank === "Q";
      });
      s.queenCards.push.apply(s.queenCards, queenCards);
      const n = queenCards.length;
      s.queens += n * 25;
      s.base += n * 25;
    }

    if (
      (room.activeMode === "FINAL" || room.activeMode === "GENERAL") &&
      trick.number === 8
    ) {
      s.finalCards.push.apply(s.finalCards, cards);
      s.final += 100;
      s.base += 100;
    }
  });

  room.players.forEach(function (p) {
    const s = scores[p.clientId];
    s.total = s.base * s.mult;
    p.score += s.total;
  });

  room.lastDeal = {
    mode: room.activeMode,
    selectorId: room.selectorId,
    reason: reason,
    scores: scores,
  };
}

function allPlayersUsedAllModes(room) {
  return (
    room.players.length === 4 &&
    room.players.every(function (player) {
      return MODES.every(function (mode) {
        return player.selectedModes.indexOf(mode) >= 0;
      });
    })
  );
}

function endDeal(room, reason) {
  scoreDeal(room, reason);
  room.phase = allPlayersUsedAllModes(room) ? "matchEnd" : "dealEnd";
  room.turnId = null;
  sendState(room);
}

function startDeal(room) {
  room.dealNumber += 1;
  room.completedTricks = [];
  room.currentTrick = [];
  room.lastTrick = null;
  room.lastDeal = null;
  room.activeMode = null;
  room.leadSuit = null;

  const cards = makeDeck();
  room.players.forEach(function (p, i) {
    p.hand = cards.slice(i * 8, (i + 1) * 8);
    p.tricksWon = 0;
  });

  let selectorSeat = 0;
  let heart7Seat = -1;
  if (room.dealNumber === 1) {
    heart7Seat = room.players.findIndex(function (p) {
      return p.hand.some(function (c) {
        return c.id === "H7";
      });
    });
    selectorSeat = heart7Seat;
  } else {
    selectorSeat = (room.lastSelectorSeat + 1) % room.players.length;
  }
  if (selectorSeat < 0) selectorSeat = 0;

  room.lastSelectorSeat = selectorSeat;
  room.selectorSeat = selectorSeat;
  room.selectorId = room.players[selectorSeat].clientId;
  room.leaderSeat = selectorSeat;
  room.turnSeat = selectorSeat;
  room.turnId = room.selectorId;
  room.phase = "selecting";

  sendState(room);
}

function resolveTrick(room) {
  const leadSuit = room.currentTrick[0].card.suit;
  let best = room.currentTrick[0];

  room.currentTrick.forEach(function (play) {
    if (
      play.card.suit === leadSuit &&
      RANKS.indexOf(play.card.rank) > RANKS.indexOf(best.card.rank)
    ) {
      best = play;
    }
  });

  const winnerSeat = room.players.findIndex(function (p) {
    return p.clientId === best.playerId;
  });

  const trick = {
    number: room.completedTricks.length + 1,
    plays: room.currentTrick,
    winnerId: best.playerId,
    winnerSeat: winnerSeat,
    leadSuit: leadSuit,
  };

  room.completedTricks.push(trick);
  room.lastTrick = trick;
  room.lastWinnerSeat = winnerSeat;
  room.players[winnerSeat].tricksWon++;
  room.currentTrick = [];
  room.leadSuit = null;

  if (
    room.activeMode === "KING_OF_HEARTS" &&
    trick.plays.some(function (p) {
      return p.card.id === "HR";
    })
  ) {
    endDeal(room, "King of Hearts collected");
    return;
  }

  if (room.activeMode === "QUEENS") {
    const queenCount = room.completedTricks.reduce(function (total, t) {
      return (
        total +
        t.plays.filter(function (p) {
          return p.card.rank === "Q";
        }).length
      );
    }, 0);
    if (queenCount >= 4) {
      endDeal(room, "All Queens collected");
      return;
    }
  }

  if (trick.number === 8) {
    endDeal(room, "All 8 tricks completed");
    return;
  }

  room.phase = "trickEnd";
  room.turnSeat = winnerSeat;
  room.turnId = best.playerId;
  sendState(room);

  setTimeout(function () {
    if (!rooms[room.code]) return;
    room.phase = "playing";
    room.leaderSeat = winnerSeat;
    room.turnSeat = winnerSeat;
    room.turnId = best.playerId;
    sendState(room);
  }, 1500);
}

function context(socket) {
  const room = rooms[socket.data.roomCode];
  if (!room) return {};
  return {
    room: room,
    p: room.players.find(function (x) {
      return x.clientId === socket.data.clientId;
    }),
  };
}

function bind(socket, room, clientId) {
  socket.join(room.code);
  socket.data.roomCode = room.code;
  socket.data.clientId = clientId;
}

function enterRoom(socket, data, mode) {
  data = data || {};
  const clientId = String(data.clientId || socket.id);
  const name = String(data.name || "")
    .trim()
    .slice(0, 16);

  if (mode === "create") {
    const code = makeCode();
    const room = {
      code: code,
      hostId: clientId,
      phase: "lobby",
      dealNumber: 0,
      activeMode: null,
      selectorId: null,
      selectorSeat: 0,
      leaderSeat: 0,
      turnSeat: 0,
      turnId: null,
      leadSuit: null,
      currentTrick: [],
      completedTricks: [],
      lastTrick: null,
      lastDeal: null,
      lastSelectorSeat: 0,
      lastWinnerSeat: 0,
      players: [makePlayer(clientId, name || "Player", 0, true, socket.id)],
    };
    rooms[code] = room;
    bind(socket, room, clientId);
    sendState(room);
    return;
  }

  const code = String(data.code || "")
    .trim()
    .toUpperCase();
  const room = rooms[code];
  if (!room) {
    if (mode !== "rejoin")
      error(socket, "Room not found. Check the code and try again.");
    return;
  }

  let p = room.players.find(function (x) {
    return x.clientId === clientId;
  });
  if (!p && mode === "rejoin") return;

  if (!p) {
    if (room.phase !== "lobby") {
      error(socket, "This match has already started.");
      return;
    }
    if (room.players.length >= 4) {
      error(socket, "This room is full.");
      return;
    }
    p = makePlayer(
      clientId,
      name || "Player",
      room.players.length,
      false,
      null,
    );
    room.players.push(p);
  }

  if (name) p.name = name;
  p.socketId = socket.id;
  p.connected = true;
  bind(socket, room, clientId);
  sendState(room);
}

io.on("connection", function (socket) {
  socket.on("createRoom", function (data) {
    enterRoom(socket, data, "create");
  });
  socket.on("joinRoom", function (data) {
    enterRoom(socket, data, "join");
  });
  socket.on("rejoin", function (data) {
    enterRoom(socket, data, "rejoin");
  });

  socket.on("startGame", function () {
    const c = context(socket);
    const room = c.room;
    const p = c.p;
    if (!room || !p) return error(socket, "You are not in a room.");
    if (!p.isHost) return error(socket, "Only the host can start the game.");
    if (room.phase !== "lobby") return error(socket, "Game already started.");
    if (room.players.length !== 4)
      return error(socket, "You need exactly 4 players.");

    room.players.forEach(function (x) {
      x.score = 0;
      x.selectedModes = [];
    });
    room.dealNumber = 0;
    room.lastSelectorSeat = 0;
    room.lastWinnerSeat = 0;
    startDeal(room);
  });

  socket.on("kick", function (data) {
    const c = context(socket);
    const room = c.room;
    const p = c.p;
    data = data || {};
    if (!room || !p || !p.isHost || room.phase !== "lobby") {
      return error(socket, "Only the host can kick players in the lobby.");
    }
    if (String(data.targetClientId) === p.clientId) return;

    const idx = room.players.findIndex(function (x) {
      return x.clientId === String(data.targetClientId);
    });
    if (idx < 0) return;

    const target = room.players[idx];
    if (target.socketId) {
      io.to(target.socketId).emit("kicked");
      const targetSocket = io.sockets.sockets.get(target.socketId);
      if (targetSocket) targetSocket.leave(room.code);
    }

    room.players.splice(idx, 1);
    room.players.forEach(function (x, i) {
      x.seat = i;
      x.isHost = x.clientId === room.hostId;
    });
    sendState(room);
  });

  socket.on("selectMode", function (data) {
    const c = context(socket);
    const room = c.room;
    const p = c.p;
    data = data || {};
    if (!room || !p) return error(socket, "You are not in a room.");
    if (room.phase !== "selecting")
      return error(socket, "Mode selection is not active.");
    if (room.selectorId !== p.clientId)
      return error(socket, "It is not your turn to choose a contract.");

    const mode = String(data.mode || "");
    if (MODES.indexOf(mode) < 0) return error(socket, "Invalid game mode.");
    if (p.selectedModes.indexOf(mode) >= 0) {
      return error(
        socket,
        "You already selected this mode in a previous deal.",
      );
    }

    p.selectedModes.push(mode);
    room.activeMode = mode;
    room.phase = "playing";

    room.leaderSeat = p.seat;
    room.turnSeat = p.seat;
    room.turnId = p.clientId;
    sendState(room);
  });

  socket.on("playCard", function (data) {
    const c = context(socket);
    const room = c.room;
    const p = c.p;
    data = data || {};
    if (!room || !p) return error(socket, "You are not in a room.");
    if (room.phase !== "playing")
      return error(socket, "You cannot play a card right now.");
    if (room.turnId !== p.clientId)
      return error(socket, "It is not your turn.");

    const cardId = String(data.cardId || "");
    const idx = p.hand.findIndex(function (card) {
      return card.id === cardId;
    });
    if (idx < 0) return error(socket, "That card is not in your hand.");

    const card = p.hand[idx];

    p.hand.splice(idx, 1);
    if (room.currentTrick.length === 0) room.leadSuit = card.suit;
    room.currentTrick.push({ playerId: p.clientId, card: card });

    if (room.currentTrick.length < 4) {
      room.turnSeat = (p.seat + 1) % 4;
      room.turnId = room.players[room.turnSeat].clientId;
      sendState(room);
    } else {
      resolveTrick(room);
    }
  });

  socket.on("nextRound", function () {
    const c = context(socket);
    const room = c.room;
    const p = c.p;
    if (!room || !p) return;
    if (room.hostId !== p.clientId)
      return error(socket, "Only the host can continue.");
    if (room.phase !== "dealEnd") return;
    if (allPlayersUsedAllModes(room)) {
      room.phase = "matchEnd";
      sendState(room);
      return;
    }
    startDeal(room);
  });

  socket.on("disconnect", function () {
    Object.keys(rooms).forEach(function (code) {
      const room = rooms[code];
      const p = room.players.find(function (x) {
        return x.socketId === socket.id;
      });
      if (!p) return;

      p.socketId = null;
      p.connected = false;

      if (room.phase === "lobby" && p.clientId === room.hostId) {
        const next = room.players.find(function (x) {
          return x.connected && x.clientId !== p.clientId;
        });
        if (next) {
          room.hostId = next.clientId;
          room.players.forEach(function (x) {
            x.isHost = x.clientId === next.clientId;
          });
        }
      }

      sendState(room);
    });
  });
});

if (require.main === module) {
  server.listen(PORT, "0.0.0.0", function () {
    console.log("TRIX running at http://localhost:" + PORT);
  });
}

module.exports = server;
