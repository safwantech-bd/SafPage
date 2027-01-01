// Google Drive এ login (Cloudflare Pages Function, শুধু safpage.pages.dev এ চলে)। সাজানোর নিয়ম: DRIVE-SETUP.md
//   POST /drive/login → Google এর অনুমতির পাতা → GET /drive/back → app
//   POST /drive/token → Drive এ যাওয়ার ১ ঘণ্টার চাবি          POST /drive/logout
// Server এ কিছু জমা থাকে না। Google এর refresh token থাকে user এর নিজের browser এ HttpOnly cookie তে: page এর কোনো script সেটি পড়তে পারে না,
// আর client secret ছাড়া সেটি দিয়ে কিছু করা যায় না। Scan কখনো এখান দিয়ে যায় না, সরাসরি browser থেকে Drive এ যায়।
const SCOPE = 'https://www.googleapis.com/auth/drive.file';        // শুধু app এর নিজের বানানো ফাইল
const DAY = 86400;

const url64 = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes))).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
const hash = async text => url64(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
const cookie = (name, value, age, site) => `__Host-${name}=${value}; Path=/; Secure; HttpOnly; SameSite=${site}; Max-Age=${age}`;
const reply = (status, headers, body = null) => new Response(body, { status, headers: [['Cache-Control', 'no-store'], ...headers] });
const home = (result, ...cookies) => reply(303, [['Location', '/#me/drive-' + result], ...cookies.map(c => ['Set-Cookie', c])]);
const askGoogle = body => fetch('https://oauth2.googleapis.com/token', { method: 'POST', body: new URLSearchParams(body) });

export async function onRequest({ request, env, params }) {
  const url = new URL(request.url), step = `${request.method} ${(params.path || []).join('/')}`;
  const read = name => request.headers.get('Cookie')?.match(new RegExp(`(?:^|; )__Host-${name}=([^;]+)`))?.[1];
  const app = { client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET }, redirect_uri = url.origin + '/drive/back';
  if (request.method === 'POST' && request.headers.get('Origin') !== url.origin) return reply(403, []);      // অন্য সাইট থেকে নয়

  if (step === 'POST login') {
    if (!app.client_id || !app.client_secret) return home('off');
    const secret = url64(crypto.getRandomValues(new Uint8Array(32))), check = await hash(secret);            // state ও PKCE দুটোরই কাজ করে
    const to = 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({
      client_id: app.client_id, redirect_uri, response_type: 'code', scope: SCOPE, access_type: 'offline', prompt: 'select_account consent',
      state: check, code_challenge: check, code_challenge_method: 'S256',
    });
    return reply(303, [['Location', to], ['Set-Cookie', cookie('try', secret, 600, 'Lax')]]);
  }

  if (step === 'GET back') {
    const secret = read('try'), code = url.searchParams.get('code'), over = cookie('try', '', 0, 'Lax');
    if (!code || !secret || await hash(secret) !== url.searchParams.get('state')) return home('no', over);
    const r = await askGoogle({ ...app, redirect_uri, code, code_verifier: secret, grant_type: 'authorization_code' });
    const got = await r.json();
    if (!r.ok || !got.refresh_token || !got.scope?.split(' ').includes(SCOPE)) return home('no', over);      // অনুমতির ঘরে টিক না দিলে scope আসে না
    return home('ok', over, cookie('drive', encodeURIComponent(got.refresh_token), 400 * DAY, 'Strict'));
  }

  if (step === 'POST token') {
    const mine = read('drive');
    if (!mine) return reply(401, []);
    const r = await askGoogle({ ...app, refresh_token: decodeURIComponent(mine), grant_type: 'refresh_token' });
    const got = await r.json();
    if (got.error === 'invalid_grant') return reply(401, [['Set-Cookie', cookie('drive', '', 0, 'Strict')]]);                     // user অনুমতি তুলে নিয়েছেন
    if (!r.ok) return reply(502, []);
    return reply(200, [['Content-Type', 'application/json'], ['Set-Cookie', cookie('drive', mine, 400 * DAY, 'Strict')]],         // ব্যবহার করলে মেয়াদ আবার শুরু
      JSON.stringify({ access_token: got.access_token, expires_in: got.expires_in }));
  }

  if (step === 'POST logout') return reply(204, [['Set-Cookie', cookie('drive', '', 0, 'Strict')]]);
  return reply(404, []);
}
