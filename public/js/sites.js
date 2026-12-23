// Loads a player's public games from Chess.com or Lichess.
const NAMES = { chesscom: 'Chess.com', lichess: 'Lichess' };
async function get(url, accept, missing) {
  let r;
  try { r = await fetch(url, accept ? { headers: { Accept: accept } } : undefined); } catch { throw new Error('Could not reach the site. Check your connection and try again.'); }
  if (r.status === 404 || r.status === 410) throw new Error(missing || 'Not found.');
  if (r.status === 429) throw new Error('The site is asking us to slow down. Wait a minute and try again.');
  if (!r.ok) throw new Error(`The site answered with an error (${r.status}). Try again later.`);
  return r;
}
const cap = s => s[0].toUpperCase() + s.slice(1);

// Returns { user, ratings, more() }; more() gives the next batch, newest first, or null at the end.
export async function connect(site, user) {
  const none = `No ${NAMES[site]} player is called "${user}".`, u = encodeURIComponent(user.toLowerCase());
  if (site === 'chesscom') {
    const base = `https://api.chess.com/pub/player/${u}`;
    const s = await (await get(base + '/stats', '', none)).json();
    const months = (await (await get(base + '/games/archives', '', none)).json()).archives || [];
    return {
      ratings: ['rapid', 'blitz', 'bullet', 'daily'].filter(k => s['chess_' + k]?.last).map(k => [cap(k), s['chess_' + k].last.rating]),
      async more() {
        while (months.length) {
          const list = (await (await get(months.at(-1))).json()).games || []; months.pop();
          const out = list.filter(g => g.rules === 'chess' && g.pgn).map(g => {
            const w = g.white, b = g.black;
            return { id: 'c' + g.url.split('/').pop(), url: g.url, pgn: g.pgn, w: w.username, b: b.username, we: w.rating, be: b.rating, res: w.result === 'win' ? '1-0' : b.result === 'win' ? '0-1' : '1/2-1/2', t: g.end_time * 1000, tc: cap(g.time_class), u: w.username.toLowerCase() === user.toLowerCase() ? 'w' : 'b' };
          }).reverse();
          if (out.length) return out;
        }
        return null;
      }
    };
  }
  const p = await (await get(`https://lichess.org/api/user/${u}`, '', none)).json(); let until = 0, end = false;
  if (p.disabled) throw new Error('That Lichess account is closed.');
  return {
    ratings: ['rapid', 'blitz', 'bullet', 'classical'].filter(k => p.perfs?.[k]?.games).map(k => [cap(k), p.perfs[k].rating]),
    async more() {
      if (end) return null;
      const r = await get(`https://lichess.org/api/games/user/${u}?max=100&pgnInJson=true&clocks=true&perfType=ultraBullet,bullet,blitz,rapid,classical,correspondence` + (until ? '&until=' + until : ''), 'application/x-ndjson');
      const all = (await r.text()).split('\n').filter(Boolean).map(x => JSON.parse(x));
      if (all.length < 100) end = true; if (!all.length) return null;
      until = Math.min(...all.map(g => g.createdAt)) - 1;
      const nm = x => x.user?.name || (x.aiLevel ? `Stockfish level ${x.aiLevel}` : 'Anonymous');
      return all.filter(g => g.variant === 'standard' && g.pgn && g.status !== 'started').map(g => ({ id: 'l' + g.id, url: 'https://lichess.org/' + g.id, pgn: g.pgn, w: nm(g.players.white), b: nm(g.players.black), we: g.players.white.rating || '', be: g.players.black.rating || '', res: g.winner === 'white' ? '1-0' : g.winner === 'black' ? '0-1' : '1/2-1/2', t: g.lastMoveAt, tc: cap(g.speed), u: g.players.white.user?.id === user.toLowerCase() ? 'w' : 'b' }));
    }
  };
}
