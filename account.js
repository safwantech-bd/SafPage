// Sign in: Me পেজে Google দিয়ে login, ঐচ্ছিক। না করলেও app এর সব চলে, আর app খোলার সময় server এ কোনো অনুরোধ যায় না।
// Server: ../premium-server (আলাদা Cloudflare Worker)। Drive এ sync এর login আলাদা (sync.js)।
(() => {
  const SERVER = 'https://safpage-server.safwantechbd2026.workers.dev';      // খালি রাখলে Me পেজে Sign in দেখায় না
  const url64 = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes))).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
  let me = null;                                                  // { token, name, email }
  try { me = JSON.parse(localStorage.getItem('account')); } catch (e) { console.warn(e); }

  const post = (path, body) => fetch(SERVER + path, {             // ১০ সেকেন্ডে সাড়া না এলে থামে
    method: 'POST', signal: AbortSignal.timeout(10000), body: body && JSON.stringify(body),
    headers: body ? { 'Content-Type': 'application/json' } : { Authorization: 'Bearer ' + me.token },
  });
  function keep(next) {
    me = next;
    if (me) localStorage.setItem('account', JSON.stringify(me)); else localStorage.removeItem('account');
    paint();
  }
  function paint() {
    $('#account').hidden = !SERVER || !location.protocol.startsWith('http');
    $('#account-who').textContent = me ? `Signed in as ${me.name ? `${me.name} (${me.email})` : me.email}.` : 'Signing in is optional. Everything in SafPage works without it.';
    $('#account-in').hidden = !!me;
    $('#account-out').hidden = $('#account-del').hidden = !me;
  }

  $('#account-in').onclick = async () => {
    if (running) return;                                          // Google এর পাতায় গেলে তৈরি হতে থাকা scan হারিয়ে যেত
    // Messenger, Facebook ইত্যাদির ভেতরের browser এ Google login আটকে দেয়
    if (/FBAN|FBAV|Instagram|; wv\)/.test(navigator.userAgent)) return say(`Google does not allow signing in here. Open ${location.host} in ${/iPhone|iPad/.test(navigator.userAgent) ? 'Safari' : 'Chrome'} and try again.`);
    const secret = url64(crypto.getRandomValues(new Uint8Array(32)));
    const proof = url64(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret)));
    try { localStorage.setItem('login', secret); } catch (e) { console.warn(e); return say('This browser cannot keep you signed in.'); }
    location.href = `${SERVER}/login?` + new URLSearchParams({ to: new URL('./', location.href).href, proof });
  };
  $('#account-out').onclick = () => {
    post('/logout').catch(console.warn);
    keep(null);
  };
  $('#account-del').onclick = async () => {
    if (!await ask('Delete your SafPage account? Your name, email and sign-in history are deleted from our server. Your scans stay on this device.', 'Delete')) return;
    try {
      const r = await post('/delete');
      if (!r.ok && r.status !== 401) throw new Error('delete ' + r.status);
      keep(null);
      say(r.ok ? 'Your account was deleted.' : 'You were signed out. To delete your account, sign in again first.');
    } catch (e) { console.error(e); say('Your account was not deleted. Check your internet and try again.'); }
  };

  async function start() {
    paint();
    const code = location.hash.match(/^#me\/login-([\w-]+)$/)?.[1];
    if (!code) return;
    history.replaceState(null, '', '#me');
    const secret = localStorage.getItem('login');
    localStorage.removeItem('login');
    try {
      const r = code !== 'no' && secret && await post('/session', { code, secret });
      if (r?.ok) return keep(await r.json());
    } catch (e) { console.error(e); }
    say('Sign in was not finished. Please try again.');
  }
  start();
})();
