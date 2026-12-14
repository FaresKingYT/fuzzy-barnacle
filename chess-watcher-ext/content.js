(() => {
  if (window.__CHESS_WATCHER_LOADED__) return;
  window.__CHESS_WATCHER_LOADED__ = true;

  const ChessCtor =
    window.Chess ||
    (window.chess && window.chess.Chess) ||
    null;

  let watching = false;
  let lastMovesSig = "";
  let currentFen = "";
  let currentFlipped = false;
  let latestUciMove = "";
  let renderedKey = "";
  let timerId = null;

  function isBoardFlipped() {
    const svg = document.querySelector("svg.coordinates");
    if (!svg) return false;

    const rankLabels = Array.from(svg.querySelectorAll("text"))
      .map((t) => ({
        text: (t.textContent || "").trim(),
        y: parseFloat(t.getAttribute("y") || "0")
      }))
      .filter((t) => /^[1-8]$/.test(t.text))
      .sort((a, b) => a.y - b.y);

    if (rankLabels.length >= 2) {
      return rankLabels[0].text === "1";
    }
    return false;
  }

  function findBoardElement() {
    const direct = document.querySelector("chess-board, cg-board");
    if (direct && !direct.closest(".cw-ignore")) {
      const r = direct.getBoundingClientRect();
      if (r.width >= 180) return direct;
    }
    const candidates = Array.from(
      document.querySelectorAll("[class*='board'], canvas")
    );
    for (const el of candidates) {
      if (el.closest(".cw-ignore")) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width >= 180 && Math.abs(rect.width - rect.height) < 25) {
        return el;
      }
    }
    return null;
  }

  function normalizeSan(node) {
    const figurine = node.querySelector("[data-figurine]");
    const figLetter = figurine ? (figurine.getAttribute("data-figurine") || "").trim() : "";
    let text = (node.textContent || "").replace(/\s+/g, "").trim();

    if (!text) return "";
    if (
      figLetter &&
      /^[KQRBN]$/.test(figLetter) &&
      !/^[KQRBN]/.test(text) &&
      !/^O-O(-O)?[+#]?$/i.test(text)
    ) {
      text = figLetter + text;
    }
    return text.replace(/0-0-0/g, "O-O-O").replace(/0-0/g, "O-O");
  }

  function readMovesFromDom() {
    const nodes = document.querySelectorAll(".node.main-line-ply[data-node]");
    const parsed = [];
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i];
      const attr = node.getAttribute("data-node") || "";
      const match = /^(\d+)-(\d+)$/.exec(attr);
      if (!match) continue;
      const order = parseInt(match[1], 10) * 100000 + parseInt(match[2], 10);
      const san = normalizeSan(node);
      if (san) parsed.push({ order, san });
    }
    parsed.sort((a, b) => a.order - b.order);
    return parsed.map((item) => item.san);
  }

  function replayMoves(sanList) {
    if (!ChessCtor) {
      return { game: null, applied: [], error: "chess.js failed to load in lib/chess.min.js." };
    }
    const game = new ChessCtor();
    const applied = [];
    for (const san of sanList) {
      const result = game.move(san, { sloppy: true });
      if (!result) break;
      applied.push(result.san);
    }
    return { game, applied, error: null };
  }

  function clearHighlights() {
    renderedKey = "";
    document.querySelectorAll(".cw-overlay-layer").forEach((el) => el.remove());
  }

  function sqToCenter(sq, sqSize, flipped) {
    const files = "abcdefgh";
    const fileIdx = files.indexOf(sq[0]);
    const rankNum = parseInt(sq[1], 10);
    if (fileIdx < 0 || Number.isNaN(rankNum)) return null;

    const col = flipped ? 7 - fileIdx : fileIdx;
    const row = flipped ? rankNum - 1 : 8 - rankNum;

    return {
      col,
      row,
      cx: (col + 0.5) * sqSize,
      cy: (row + 0.5) * sqSize
    };
  }

  function highlightUciMove(uciMove, flipped, forceRedraw = false) {
    latestUciMove = uciMove || "";
    if (!uciMove || uciMove.length < 4) {
      clearHighlights();
      return;
    }

    const boardEl = findBoardElement();
    if (!boardEl) return;

    const boardRect = boardEl.getBoundingClientRect();
    const nextKey = `${uciMove}|${flipped ? 1 : 0}|${Math.round(boardRect.width)}x${Math.round(boardRect.height)}`;

    // Skip rebuilding DOM/SVG if move, orientation, and board dimensions haven't changed
    if (!forceRedraw && nextKey === renderedKey && document.querySelector(".cw-overlay-layer")) {
      return;
    }

    clearHighlights();
    renderedKey = nextKey;

    const fromSq = uciMove.slice(0, 2).toLowerCase();
    const toSq = uciMove.slice(2, 4).toLowerCase();

    const parent = boardEl.parentElement || document.body;
    if (getComputedStyle(parent).position === "static") {
      parent.style.position = "relative";
    }

    const parentRect = parent.getBoundingClientRect();
    const offsetLeft = boardRect.left - parentRect.left;
    const offsetTop = boardRect.top - parentRect.top;
    const width = boardRect.width;
    const height = boardRect.height;
    const sqSize = width / 8;

    const fromCenter = sqToCenter(fromSq, sqSize, flipped);
    const toCenter = sqToCenter(toSq, sqSize, flipped);
    if (!fromCenter || !toCenter) return;

    const container = document.createElement("div");
    container.className = "cw-overlay-layer cw-ignore";
    container.style.cssText = `
      position: absolute;
      left: ${offsetLeft}px;
      top: ${offsetTop}px;
      width: ${width}px;
      height: ${height}px;
      pointer-events: none;
      z-index: 99999;
      contain: layout style paint;
      will-change: transform, opacity;
    `;

    for (let i = 0; i < 2; i++) {
      const pt = i === 0 ? fromCenter : toCenter;
      const box = document.createElement("div");
      box.style.cssText = `
        position: absolute;
        left: ${pt.col * sqSize}px;
        top: ${pt.row * sqSize}px;
        width: ${sqSize}px;
        height: ${sqSize}px;
        background: ${i === 0 ? "rgba(212, 168, 79, 0.22)" : "rgba(129, 182, 76, 0.28)"};
        border: 2px solid ${i === 0 ? "rgba(212, 168, 79, 0.8)" : "rgba(129, 182, 76, 0.9)"};
        box-sizing: border-box;
        border-radius: 4px;
      `;
      container.appendChild(box);
    }

    const svgNS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(svgNS, "svg");
    svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
    svg.setAttribute("width", String(width));
    svg.setAttribute("height", String(height));
    svg.style.cssText = "position:absolute;inset:0;overflow:visible;";

    const dx = toCenter.cx - fromCenter.cx;
    const dy = toCenter.cy - fromCenter.cy;
    const dist = Math.hypot(dx, dy) || 1;
    const headLen = Math.min(sqSize * 0.44, dist * 0.45);
    const pullBack = headLen * 0.72;
    const endX = toCenter.cx - (dx / dist) * pullBack;
    const endY = toCenter.cy - (dy / dist) * pullBack;

    const line = document.createElementNS(svgNS, "line");
    line.setAttribute("x1", String(fromCenter.cx));
    line.setAttribute("y1", String(fromCenter.cy));
    line.setAttribute("x2", String(endX));
    line.setAttribute("y2", String(endY));
    line.setAttribute("stroke", "#81b64c");
    line.setAttribute("stroke-width", String(Math.max(5, sqSize * 0.14)));
    line.setAttribute("stroke-linecap", "round");
    line.setAttribute("opacity", "0.92");
    svg.appendChild(line);

    const angle = Math.atan2(dy, dx);
    const tipX = toCenter.cx - (dx / dist) * (sqSize * 0.06);
    const tipY = toCenter.cy - (dy / dist) * (sqSize * 0.06);
    const leftX = tipX - headLen * Math.cos(angle - Math.PI / 6);
    const leftY = tipY - headLen * Math.sin(angle - Math.PI / 6);
    const rightX = tipX - headLen * Math.cos(angle + Math.PI / 6);
    const rightY = tipY - headLen * Math.sin(angle + Math.PI / 6);

    const arrowHead = document.createElementNS(svgNS, "polygon");
    arrowHead.setAttribute("points", `${tipX},${tipY} ${leftX},${leftY} ${rightX},${rightY}`);
    arrowHead.setAttribute("fill", "#81b64c");
    arrowHead.setAttribute("opacity", "0.96");
    svg.appendChild(arrowHead);

    container.appendChild(svg);
    parent.appendChild(container);
  }

  function formatMoveList(applied) {
    const chunks = [];
    for (let i = 0; i < applied.length; i += 2) {
      const moveNum = Math.floor(i / 2) + 1;
      const w = applied[i] || "";
      const b = applied[i + 1] || "";
      chunks.push(`${moveNum}. ${w}${b ? " " + b : ""}`);
    }
    return chunks.join(" ");
  }

  function pushState(statusText, applied, fen, positionChanged) {
    chrome.runtime
      .sendMessage({
        type: "WATCHER_STATE",
        watching,
        status: statusText,
        moves: formatMoveList(applied),
        fen,
        positionChanged
      })
      .catch(() => {});
  }

  function tick() {
    if (!watching) return;

    const rawMoves = readMovesFromDom();
    const { game, applied, error } = replayMoves(rawMoves);
    if (error || !game) {
      pushState(error || "Chess engine unavailable.", [], "", false);
      return;
    }

    const flipped = isBoardFlipped();
    currentFlipped = flipped;
    const fen = game.fen();
    currentFen = fen;
    const movesKey = applied.join("|");
    const positionChanged = movesKey !== lastMovesSig;

    if (positionChanged) {
      lastMovesSig = movesKey;
      clearHighlights();
    } else if (latestUciMove) {
      highlightUciMove(latestUciMove, currentFlipped, false);
    }

    const boardEl = findBoardElement();
    const turnLabel = game.turn() === "w" ? "White" : "Black";
    const orientLabel = flipped ? "Flipped (Black)" : "Standard (White)";
    const boardNote = boardEl ? "" : " (Waiting for board)";

    pushState(
      `${turnLabel} to move • ${orientLabel} (${applied.length} plies)${boardNote}`,
      applied,
      fen,
      positionChanged
    );

    timerId = setTimeout(tick, 450);
  }

  window.addEventListener(
    "resize",
    () => {
      if (watching && latestUciMove) {
        highlightUciMove(latestUciMove, currentFlipped, true);
      }
    },
    { passive: true }
  );

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg.type === "START_WATCH") {
      watching = true;
      lastMovesSig = "";
      clearTimeout(timerId);
      tick();
      sendResponse({ ok: true });
    } else if (msg.type === "STOP_WATCH") {
      watching = false;
      latestUciMove = "";
      clearTimeout(timerId);
      clearHighlights();
      const { applied, game } = replayMoves(readMovesFromDom());
      pushState("Stopped.", applied, game ? game.fen() : "", false);
      sendResponse({ ok: true });
    } else if (msg.type === "GET_STATE") {
      const { applied, game } = replayMoves(readMovesFromDom());
      const fen = game ? game.fen() : "";
      currentFen = fen;
      currentFlipped = isBoardFlipped();
      pushState(watching ? "Watching..." : "Ready.", applied, fen, Boolean(fen));
      sendResponse({ ok: true });
    } else if (msg.type === "HIGHLIGHT_UCI") {
      if (watching) {
        highlightUciMove(msg.uci, currentFlipped, false);
      }
      sendResponse({ ok: true });
    }
  });
})();