export function withGameCapture(response, playerAddress) {
  if (!response.ok || !playerAddress) return response;
  let player;
  try { player = new URL(playerAddress); } catch { return response; }
  if (player.protocol !== 'https:' || player.username || player.password) return response;
  player.searchParams.set('controls', 'false');
  player.searchParams.set('muted', 'true');
  player.searchParams.set('autoplay', 'true');
  player.searchParams.set('playsInline', 'true');
  const source = JSON.stringify(player.href).replaceAll('<', '\\u003c');
  return new HTMLRewriter().on('body', {
    element(body) {
      body.prepend(`<script>window.pkcManagedGamePlayer = ${source};</script>`, { html: true });
    },
  }).transform(response);
}
