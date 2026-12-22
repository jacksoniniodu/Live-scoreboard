const json = (value, status = 200) => Response.json(value, {status, headers: {'cache-control':'no-store'}});
const message = (status, error) => json({error},status);
const hex = bytes => Array.from(bytes, byte => byte.toString(16).padStart(2,'0')).join('');
const random = length => hex(crypto.getRandomValues(new Uint8Array(length)));
async function digest(token) {
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))));
}

const scoreboard = `SELECT g.id, g.home, g.away,
    COALESCE(SUM(CASE WHEN e.team='home' THEN e.points ELSE 0 END),0) AS homeScore,
    COALESCE(SUM(CASE WHEN e.team='away' THEN e.points ELSE 0 END),0) AS awayScore,
    COUNT(e.event_id) + g.phase_changes AS revision, g.phase_changes % 2 AS final
  FROM games g LEFT JOIN score_events e ON g.id=e.game_id
  WHERE g.id=? GROUP BY g.id`;

// A phase transition increments the same revision spectators follow.
// Even counts mean live, odd counts mean final. Reopening retains all events.
const snapshot = game => ({...game, final: Boolean(game.final)});

async function readObject(request) {
  if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) return null;
  const reader = request.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder();
  let text = '', size = 0;
  while (true) {
    const {value, done} = await reader.read();
    if (done) break;
    size += value.length;
    if (size > 4096) { await reader.cancel(); return null; }
    text += decoder.decode(value,{stream:true});
  }
  try { return JSON.parse(text + decoder.decode()); } catch { return null; }
}

async function createGame(request, db) {
  const form = await readObject(request);
  if (!form || [form.home,form.away].some(name => typeof name!=='string' || !name.trim() || [...name.trim()].length>40)) {
    return message(400,'Enter two team names of 1–40 characters.');
  }
  const home=form.home.trim(), away=form.away.trim(), token=random(32);
  const hash=await digest(token);
  for (let attempt=0;attempt<3;attempt++) {
    const id=random(8);
    const {meta}=await db.prepare('INSERT INTO games(id,home,away,token_hash) VALUES(?,?,?,?) ON CONFLICT(id) DO NOTHING').bind(id,home,away,hash).run();
    if (meta.changes) return json({id,home,away,homeScore:0,awayScore:0,revision:0,final:false,token},201);
  }
  return message(503,'Please retry starting a game.');
}

async function update(request, db, id, action) {
  const auth=request.headers.get('authorization') || '';
  if (!/^Bearer [0-9a-f]{64}$/.test(auth)) return message(403,'A valid scorekeeper token is required.');
  const tokenHash=await digest(auth.slice(7));
  if (!await db.prepare('SELECT id FROM games WHERE id=? AND token_hash=?').bind(id,tokenHash).first()) return message(403,'A valid scorekeeper token is required.');
  const event=await readObject(request);
  if (action==='phase') {
    if (!Number.isSafeInteger(event?.revision) || event.revision<0 || typeof event.final!=='boolean')
      return message(400,'Provide the current revision and final status.');
    const [updateResult,result]=await db.batch([
      db.prepare(`UPDATE games SET phase_changes=phase_changes+1
        WHERE id=? AND phase_changes % 2 != ?
        AND phase_changes + (SELECT count(*) FROM score_events WHERE game_id=?)=?`)
        .bind(id,Number(event.final),id,event.revision),
      db.prepare(scoreboard).bind(id)
    ]);
    const game=snapshot(result.results[0]);
    if (game.final!==event.final || (!updateResult.meta.changes && event.revision!==game.revision)) return message(409,'The score changed. Review the board and try again.');
    return json(game);
  }
  if (!event || typeof event.id!=='string' || !/^[a-zA-Z0-9_-]{1,96}$/.test(event.id) ||
      !['home','away'].includes(event.team) || ![1,2,3].includes(event.points)) return message(400,'Invalid scoring event.');
  const [,row,state]=await db.batch([
    db.prepare('INSERT INTO score_events(game_id,event_id,team,points) SELECT ?,?,?,? FROM games WHERE id=? AND phase_changes % 2=0 ON CONFLICT(game_id,event_id) DO NOTHING').bind(id,event.id,event.team,event.points,id),
    db.prepare('SELECT team,points FROM score_events WHERE game_id=? AND event_id=?').bind(id,event.id),
    db.prepare(scoreboard).bind(id)
  ]);
  if (!row.results.length) return message(409,'Game is final. Reopen it to sync additional baskets.');
  if (row.results[0].team!==event.team || row.results[0].points!==event.points) return message(409,'This event ID already has a different score.');
  return json(snapshot(state.results[0]));
}

function streamGame(db,game) {
  const pair=new WebSocketPair(), client=pair[0], server=pair[1];
  server.accept();
  server.send(JSON.stringify(game));
  let revision=game.revision, polls=0, closed=false, timer;
  function close() {
    closed=true;
    clearTimeout(timer);
  }
  server.addEventListener('close', close);
  server.addEventListener('error', close);
  async function poll() {
    if (closed) return;
    try {
      const current=await db.prepare(scoreboard).bind(game.id).first();
      if (closed) return;
      if (current.revision>revision) {
        revision=current.revision;
        server.send(JSON.stringify(snapshot(current)));
      }
      // Rotate the socket to bound subrequests per Worker invocation.
      if (++polls>=24) { server.close(1000,'Reconnect for the next period'); close(); return; }
      timer=setTimeout(poll,2000);
    } catch { server.close(1011,'Score refresh failed'); close(); }
  }
  timer=setTimeout(poll,2000);
  return new Response(null,{status:101,webSocket:client});
}

export async function handle(request,env,assets) {
  const path=new URL(request.url).pathname;
  if (request.method==='GET' && Object.hasOwn(assets,path)) {
    const [type,body]=assets[path];
    return new Response(body,{headers:{'content-type':type,'cache-control':'no-cache','x-content-type-options':'nosniff'}});
  }
  if (path==='/health' && request.method==='GET') {
    await env.DB.prepare('SELECT id FROM games LIMIT 1').first();
    return json({status:'ok'});
  }
  if (path==='/api/games' && request.method==='POST') return createGame(request,env.DB);
  const match=/^\/api\/games\/([0-9a-f]{16})(?:\/(events|live|phase))?$/.exec(path);
  if (!match) return message(404,'Game or route not found.');
  const [,id,action]=match;
  if (['events','phase'].includes(action) && request.method==='POST') return update(request,env.DB,id,action);
  if ((!action || action==='live') && request.method==='GET') {
    const game=await env.DB.prepare(scoreboard).bind(id).first();
    if (!game) return message(404,'Game not found.');
    if (!action) return json(snapshot(game));
    if (request.headers.get('upgrade')?.toLowerCase()!=='websocket') return message(426,'WebSocket upgrade required.');
    return streamGame(env.DB,snapshot(game));
  }
  return message(405,'Method not supported.');
}
