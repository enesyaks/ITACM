'use strict';
/* The live notification stream. A browser opens at most six HTTP/1.1 connections
   to one address, and every stream takes one of them for good. So a page closes
   its stream when it goes away, and tabs of the same person share a single one:
   the newest tab holds it and tells the others when something arrives. */
const LiveInbox = {
  /** True while news reach this tab without polling. */
  live: false,
  _stop: null,

  start(refresh) {
    this.stop();
    if (typeof TextDecoderStream === 'undefined') return;
    const uid = Auth.profile?.uid;
    const id = Math.random().toString(36).slice(2);
    let channel, connection, claimed = 0, heard = 0, ended = false;

    const say = (kind) => channel?.postMessage({ kind, uid, id, at: claimed });
    const drop = () => { connection?.abort(); connection = null; };

    async function listen(mine) {
      const { signal } = mine;
      try {
        const response = await fetch('/api/me/notifications/stream', { signal, headers: { Authorization: 'Bearer ' + Auth.token } });
        if (!response.ok || !response.body) throw new Error('Stream unavailable');
        const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
        let buffer = '';
        while (!signal.aborted) {
          const { value, done } = await reader.read();
          if (done || signal.aborted) break;
          buffer += value;
          const events = buffer.split('\n\n');
          buffer = events.pop();
          const news = events.some((e) => e.startsWith('data:'));
          // The server's own heartbeat also shows the other tabs that this one is alive.
          say(news ? 'news' : 'alive');
          if (news) { LiveInbox.live = true; await refresh(); }
        }
      } catch { /* polling continues meanwhile */ }
      if (signal.aborted) return;
      LiveInbox.live = false;
      setTimeout(() => { if (!signal.aborted) listen(mine); }, 3000);
    }

    /** Take the stream over from whichever tab has it. */
    function claim() {
      drop();
      LiveInbox.live = false;
      claimed = Date.now();
      connection = new AbortController();
      say('mine');
      listen(connection);
    }

    function hear({ data }) {
      if (!data || data.uid !== uid) return;
      if (data.kind === 'free') {
        heard = 0;
        LiveInbox.live = !!connection && LiveInbox.live;
        // Several tabs may hear this; the first to claim stops the rest.
        setTimeout(() => { if (!ended && channel && !connection && !heard) claim(); }, Math.random() * 400);
        return;
      }
      if (connection) {
        const newer = data.at > claimed || (data.at === claimed && data.id > id);
        if (!newer) { say('mine'); return; }
        drop();
      }
      heard = Date.now();
      if (data.kind === 'mine') LiveInbox.live = false;
      else LiveInbox.live = true;
      if (data.kind === 'news') refresh();
    }

    function open() {
      if (ended || connection) return;
      if (typeof BroadcastChannel !== 'undefined') {
        channel = new BroadcastChannel('itacm-inbox');
        channel.onmessage = hear;
      }
      claim();
    }
    function leave() {
      if (connection) say('free');
      drop();
      channel?.close();
      channel = null;
      LiveInbox.live = false;
    }

    // The holder may have crashed: it speaks at least every 20 seconds.
    const watch = setInterval(() => {
      if (channel && !connection && Date.now() - heard > 60000) claim();
    }, 15000);
    // On `window`, once per page: a restarted inbox replaces the earlier handlers.
    LiveInbox._leave = leave;
    LiveInbox._open = open;
    LiveInbox._stop = () => { leave(); ended = true; clearInterval(watch); };
    open();
  },

  stop() {
    this._stop?.();
    this._stop = this._leave = this._open = null;
  },
};
addEventListener('pagehide', () => LiveInbox._leave?.());
addEventListener('pageshow', (e) => { if (e.persisted) LiveInbox._open?.(); });
