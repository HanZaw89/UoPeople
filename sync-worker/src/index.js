const MAX_PAYLOAD_BYTES = 262144;
const SYNC_ID_PATTERN = /^[A-Za-z0-9_-]{43}$/;

function parseAllowedOrigins(env){
  return String(env.ALLOWED_ORIGIN || "")
    .split(",")
    .map(s => s.trim())
    .filter(Boolean);
}

function corsHeaders(origin){
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, PUT, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin"
  };
}

function jsonResponse(body, status, headers){
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...headers, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }
  });
}

function validPayload(payload){
  return payload && typeof payload === "object" && !Array.isArray(payload) &&
    payload.state && typeof payload.state === "object" && !Array.isArray(payload.state) &&
    payload.defaults && typeof payload.defaults === "object" && !Array.isArray(payload.defaults);
}

async function getState(db, id){
  const row = await db.prepare(
    "SELECT payload, revision, updated_at FROM pathway_states WHERE id = ?"
  ).bind(id).first();
  if(!row) return null;
  return {
    payload: JSON.parse(row.payload),
    revision: row.revision,
    updatedAt: row.updated_at
  };
}

async function getStateMeta(db, id){
  const row = await db.prepare(
    "SELECT revision, updated_at FROM pathway_states WHERE id = ?"
  ).bind(id).first();
  if(!row) return null;
  return { revision: row.revision, updatedAt: row.updated_at };
}

export default {
  async fetch(request, env){
    const origin = request.headers.get("Origin");
    const allowedOrigins = parseAllowedOrigins(env);
    if(!origin || !allowedOrigins.includes(origin)){
      return jsonResponse({ error: "Origin not allowed." }, 403, { "Vary": "Origin" });
    }
    const headers = corsHeaders(origin);
    if(request.method === "OPTIONS"){
      return new Response(null, { status: 204, headers });
    }

    const url = new URL(request.url);
    const match = url.pathname.match(/^\/state\/([A-Za-z0-9_-]+)$/);
    if(!match) return jsonResponse({ error: "Not found." }, 404, headers);
    if(request.method !== "GET" && request.method !== "PUT"){
      return jsonResponse({ error: "Method not allowed." }, 405, headers);
    }

    const id = match[1];
    if(!SYNC_ID_PATTERN.test(id)) return jsonResponse({ error: "Invalid sync ID." }, 400, headers);

    try{
      if(request.method === "GET"){
        const sinceRaw = url.searchParams.get("since");
        const sinceRev = sinceRaw !== null ? Number(sinceRaw) : NaN;
        if(Number.isInteger(sinceRev) && sinceRev > 0){
          const meta = await getStateMeta(env.DB, id);
          if(!meta) return jsonResponse({ error: "Sync data not found." }, 404, headers);
          if(meta.revision === sinceRev){
            return jsonResponse({ unchanged: true, revision: meta.revision, updatedAt: meta.updatedAt }, 200, headers);
          }
        }
        const current = await getState(env.DB, id);
        return current ? jsonResponse(current, 200, headers) : jsonResponse({ error: "Sync data not found." }, 404, headers);
      }

      const contentLength = Number(request.headers.get("Content-Length") || 0);
      if(contentLength > MAX_PAYLOAD_BYTES){
        return jsonResponse({ error: "Sync data exceeds the 256 KB limit." }, 413, headers);
      }
      const requestText = await request.text();
      if(new TextEncoder().encode(requestText).length > MAX_PAYLOAD_BYTES){
        return jsonResponse({ error: "Sync data exceeds the 256 KB limit." }, 413, headers);
      }

      let body;
      try{
        body = JSON.parse(requestText);
      }catch(e){
        return jsonResponse({ error: "Request body must be valid JSON." }, 400, headers);
      }
      if(!validPayload(body.payload) ||
        !(body.expectedRevision === null || (Number.isInteger(body.expectedRevision) && body.expectedRevision > 0))){
        return jsonResponse({ error: "Invalid sync data or revision." }, 400, headers);
      }

      const serialized = JSON.stringify(body.payload);
      const timestamp = new Date().toISOString();
      if(body.expectedRevision === null){
        const result = await env.DB.prepare(
          "INSERT INTO pathway_states (id, payload, revision, updated_at) VALUES (?, ?, 1, ?) ON CONFLICT(id) DO NOTHING"
        ).bind(id, serialized, timestamp).run();
        if(result.meta.changes === 0){
          return jsonResponse({ error: "Sync data already exists.", current: await getState(env.DB, id) }, 409, headers);
        }
        return jsonResponse({ revision: 1, updatedAt: timestamp }, 200, headers);
      }

      const result = await env.DB.prepare(
        "UPDATE pathway_states SET payload = ?, revision = revision + 1, updated_at = ? WHERE id = ? AND revision = ?"
      ).bind(serialized, timestamp, id, body.expectedRevision).run();
      if(result.meta.changes === 0){
        return jsonResponse({ error: "Sync data changed on another device.", current: await getState(env.DB, id) }, 409, headers);
      }
      return jsonResponse({ revision: body.expectedRevision + 1, updatedAt: timestamp }, 200, headers);
    }catch(error){
      console.error("Sync request failed:", error);
      return jsonResponse({ error: "Sync service failed to access its database." }, 500, headers);
    }
  }
};
