// Firebase Realtime Database + Local Demo Fallback Sync Layer
// Uses Firebase Modular SDK v10 via gstatic CDN (no build step required!)

import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import {
  getDatabase,
  ref,
  set,
  update,
  remove,
  onValue,
  get,
  runTransaction,
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-database.js";

const DEFAULT_SETTINGS = {
  displayMode: "instant", // "instant" (送信次第すぐ表示) | "reveal" (一斉オープン)
  accepting: true,        // 回答受付中か
  revealed: false,        // 一斉オープンモード時の公開状態
  doublePoints: 2,        // ◎ 二重丸の加算点
  singlePoints: 1,        // ⭕ 丸の加算点
  showRanking: false,     // 🏆 最終ランキング表示中か
  showViewerFeed: true,   // 👀 視聴者回答フィードをOBSに表示するか
  showViewerQr: true,     // 📱 視聴者参加用QRコードをOBSに表示するか
  playerKey: "play2027",  // 🔑 正式参加者用の合言葉（招待URLに自動付与）
  allowJoin: true,        // 🚪 新規参加者の入室を許可するか（全員揃ったらロック可能）
  roundId: 1,             // 問題クリアごとにインクリメント
};

export function getRoomId() {
  const params = new URLSearchParams(window.location.search);
  const raw = (params.get("room") || "main").trim();
  return raw.replace(/[^a-zA-Z0-9_-]/g, "") || "main";
}

export function isFirebaseConfigured() {
  const cfg = window.FIREBASE_CONFIG || {};
  return Boolean(cfg.apiKey && cfg.databaseURL && cfg.projectId);
}

// ============================================================
// LocalStorage Demo Fallback (works across browser tabs on same PC)
// ============================================================
function createLocalAdapter(roomId) {
  const KEY = `quiz_answer_sys_demo_${roomId}`;
  const listeners = new Set();

  function readData() {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (!parsed.viewerFeed) parsed.viewerFeed = {};
        return parsed;
      }
    } catch (e) {}
    return { settings: { ...DEFAULT_SETTINGS }, players: {}, viewerFeed: {} };
  }

  function writeData(data) {
    localStorage.setItem(KEY, JSON.stringify(data));
    listeners.forEach((cb) => cb(data));
  }

  window.addEventListener("storage", (e) => {
    if (e.key === KEY) {
      const data = readData();
      listeners.forEach((cb) => cb(data));
    }
  });

  // Ensure initial settings exist
  const init = readData();
  if (!init.settings) {
    init.settings = { ...DEFAULT_SETTINGS };
    writeData(init);
  }

  return {
    mode: "demo",
    subscribe(cb) {
      listeners.add(cb);
      cb(readData());
      return () => listeners.delete(cb);
    },
    async updateSettings(patch) {
      const d = readData();
      d.settings = { ...DEFAULT_SETTINGS, ...(d.settings || {}), ...patch };
      writeData(d);
    },
    async upsertPlayer(playerId, patch) {
      const d = readData();
      d.players = d.players || {};
      const cur = d.players[playerId] || {
        name: "参加者",
        score: 0,
        answer: "",
        answeredAt: 0,
        judge: "", // "" | "correct" | "wrong"
        lastDelta: 0,
        joinedAt: Date.now(),
      };
      d.players[playerId] = { ...cur, ...patch };
      writeData(d);
    },
    async addScore(playerId, delta, judgeValue = null) {
      const d = readData();
      if (!d.players || !d.players[playerId]) return;
      const p = d.players[playerId];
      p.score = (Number(p.score) || 0) + Number(delta);
      p.lastDelta = Number(delta);
      p.lastScoreAt = Date.now();
      if (judgeValue !== null) p.judge = judgeValue;
      writeData(d);
    },
    async removePlayer(playerId) {
      const d = readData();
      if (d.players && d.players[playerId]) {
        delete d.players[playerId];
        writeData(d);
      }
    },
    async clearAllAnswers() {
      const d = readData();
      const nextRound = ((d.settings && d.settings.roundId) || 1) + 1;
      d.settings = { ...DEFAULT_SETTINGS, ...(d.settings || {}), revealed: false, roundId: nextRound };
      d.viewerFeed = {};
      if (d.players) {
        for (const id of Object.keys(d.players)) {
          d.players[id].answer = "";
          d.players[id].answeredAt = 0;
          d.players[id].judge = "";
          d.players[id].lastDelta = 0;
        }
      }
      writeData(d);
    },
    async pushViewerAnswer(text) {
      const d = readData();
      d.viewerFeed = d.viewerFeed || {};
      const id = "v_" + Date.now() + "_" + Math.random().toString(36).slice(2, 6);
      d.viewerFeed[id] = { text: String(text).trim().slice(0, 60), ts: Date.now() };
      // Keep latest 10 entries
      const entries = Object.entries(d.viewerFeed).sort((a, b) => (a[1].ts || 0) - (b[1].ts || 0));
      if (entries.length > 10) {
        for (const [oldId] of entries.slice(0, entries.length - 10)) {
          delete d.viewerFeed[oldId];
        }
      }
      writeData(d);
    },
    async clearViewerFeed() {
      const d = readData();
      d.viewerFeed = {};
      writeData(d);
    },
    async resetAllScores() {
      const d = readData();
      if (d.players) {
        for (const id of Object.keys(d.players)) {
          d.players[id].score = 0;
          d.players[id].lastDelta = 0;
        }
      }
      writeData(d);
    },
    async resetRoom() {
      const d = readData();
      const nextRound = ((d.settings && d.settings.roundId) || 1) + 1;
      d.settings = {
        ...DEFAULT_SETTINGS,
        ...(d.settings || {}),
        accepting: true,
        revealed: false,
        showRanking: false,
        allowJoin: true,
        roundId: nextRound,
      };
      d.players = {};
      d.viewerFeed = {};
      writeData(d);
    },
  };
}

// ============================================================
// Firebase Realtime Database Adapter
// ============================================================
function createFirebaseAdapter(roomId) {
  const app = initializeApp(window.FIREBASE_CONFIG);
  const db = getDatabase(app);
  const roomRef = ref(db, `rooms/${roomId}`);
  const settingsRef = ref(db, `rooms/${roomId}/settings`);

  // Initialize default settings if missing
  get(settingsRef).then((snap) => {
    if (!snap.exists()) {
      set(settingsRef, { ...DEFAULT_SETTINGS });
    }
  }).catch(() => {});

  return {
    mode: "firebase",
    subscribe(cb) {
      return onValue(roomRef, (snap) => {
        const val = snap.val() || {};
        cb({
          settings: { ...DEFAULT_SETTINGS, ...(val.settings || {}) },
          players: val.players || {},
          viewerFeed: val.viewerFeed || {},
        });
      });
    },
    async updateSettings(patch) {
      await update(settingsRef, patch);
    },
    async upsertPlayer(playerId, patch) {
      const pRef = ref(db, `rooms/${roomId}/players/${playerId}`);
      const snap = await get(pRef);
      if (!snap.exists()) {
        await set(pRef, {
          name: "参加者",
          score: 0,
          answer: "",
          answeredAt: 0,
          judge: "",
          lastDelta: 0,
          joinedAt: Date.now(),
          ...patch,
        });
      } else {
        await update(pRef, patch);
      }
    },
    async addScore(playerId, delta, judgeValue = null) {
      const pRef = ref(db, `rooms/${roomId}/players/${playerId}`);
      await runTransaction(pRef, (cur) => {
        if (!cur) return cur;
        cur.score = (Number(cur.score) || 0) + Number(delta);
        cur.lastDelta = Number(delta);
        cur.lastScoreAt = Date.now();
        if (judgeValue !== null) cur.judge = judgeValue;
        return cur;
      });
    },
    async removePlayer(playerId) {
      await remove(ref(db, `rooms/${roomId}/players/${playerId}`));
    },
    async clearAllAnswers() {
      const snap = await get(roomRef);
      const val = snap.val() || {};
      const nextRound = ((val.settings && val.settings.roundId) || 1) + 1;
      const updates = {
        "settings/revealed": false,
        "settings/roundId": nextRound,
        "viewerFeed": null,
      };
      const players = val.players || {};
      for (const id of Object.keys(players)) {
        updates[`players/${id}/answer`] = "";
        updates[`players/${id}/answeredAt`] = 0;
        updates[`players/${id}/judge`] = "";
        updates[`players/${id}/lastDelta`] = 0;
      }
      await update(roomRef, updates);
    },
    async pushViewerAnswer(text) {
      const feedRef = ref(db, `rooms/${roomId}/viewerFeed`);
      const id = "v_" + Date.now() + "_" + Math.random().toString(36).slice(2, 6);
      await set(ref(db, `rooms/${roomId}/viewerFeed/${id}`), {
        text: String(text).trim().slice(0, 60),
        ts: Date.now(),
      });
      // Trim older than latest 10
      const snap = await get(feedRef);
      const val = snap.val() || {};
      const entries = Object.entries(val).sort((a, b) => (a[1].ts || 0) - (b[1].ts || 0));
      if (entries.length > 10) {
        const removals = {};
        for (const [oldId] of entries.slice(0, entries.length - 10)) {
          removals[oldId] = null;
        }
        await update(feedRef, removals);
      }
    },
    async clearViewerFeed() {
      await remove(ref(db, `rooms/${roomId}/viewerFeed`));
    },
    async resetAllScores() {
      const snap = await get(roomRef);
      const val = snap.val() || {};
      const updates = {};
      const players = val.players || {};
      for (const id of Object.keys(players)) {
        updates[`players/${id}/score`] = 0;
        updates[`players/${id}/lastDelta`] = 0;
      }
      if (Object.keys(updates).length) {
        await update(roomRef, updates);
      }
    },
    async resetRoom() {
      const snap = await get(roomRef);
      const val = snap.val() || {};
      const nextRound = ((val.settings && val.settings.roundId) || 1) + 1;
      await update(roomRef, {
        "players": null,
        "viewerFeed": null,
        "settings/accepting": true,
        "settings/revealed": false,
        "settings/showRanking": false,
        "settings/allowJoin": true,
        "settings/roundId": nextRound,
      });
    },
  };
}

export function createSyncClient(roomId = getRoomId()) {
  if (isFirebaseConfigured()) {
    return createFirebaseAdapter(roomId);
  }
  return createLocalAdapter(roomId);
}

export function sortPlayers(playersObj) {
  return Object.entries(playersObj || {})
    .map(([id, p]) => ({ id, ...p }))
    .sort((a, b) => (a.joinedAt || 0) - (b.joinedAt || 0));
}

export function sortViewerFeed(feedObj, limit = 5) {
  return Object.entries(feedObj || {})
    .map(([id, item]) => ({ id, ...item }))
    .sort((a, b) => (a.ts || 0) - (b.ts || 0))
    .slice(-limit);
}
