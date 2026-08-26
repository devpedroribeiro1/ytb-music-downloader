/**
 * Roda no mundo da própria página (world: MAIN) para alcançar o objeto do
 * player do YouTube Music. O content script isolado não enxerga esse objeto,
 * então repassamos os dados por postMessage.
 */
(() => {
  let lastId = null;

  function readPlayer() {
    const player = document.querySelector('#movie_player');
    if (!player || typeof player.getVideoData !== 'function') return null;

    let data;
    try {
      data = player.getVideoData();
    } catch {
      return null;
    }
    if (!data?.video_id) return null;

    return {
      videoId: data.video_id,
      title: data.title || '',
      // canais de música vêm como "Artista - Topic"
      artist: (data.author || '').replace(/\s*-\s*topic\s*$/i, '').trim(),
    };
  }

  function publish(force) {
    const track = readPlayer();
    if (!track) return;
    if (!force && track.videoId === lastId) return;

    lastId = track.videoId;
    window.postMessage({ source: 'ytbmd-bridge', type: 'track', track }, window.location.origin);
  }

  // A troca de música no YTM não recarrega a página; só resta observar.
  setInterval(publish, 1000);
  document.addEventListener('yt-navigate-finish', () => publish(true), true);

  // Permite ao content script pedir o estado atual assim que ele monta o botão.
  window.addEventListener('message', (event) => {
    if (event.source !== window) return;
    if (event.data?.source === 'ytbmd-content' && event.data.type === 'request-track') publish(true);
  });
})();
