(() => {
  const code = new URL(location.href).searchParams.get('match');
  if (!code || !/^[A-Z0-9-]+$/.test(code)) return;
  let focused = false;
  const observer = new MutationObserver(reveal);
  function reveal() {
    if (focused) return;
    const data = document.querySelectorAll('.match-data-fixture');
    const predictions = document.querySelectorAll('.r16-match-head');
    const target = [...data, ...predictions].find(node =>
      (node.querySelector('.match-data-code, header > b')?.textContent || '').split(' · ')[0].trim() === code);
    if (!target) return;
    focused = true;
    observer.disconnect();
    const disclosure = target.closest('details');
    if (disclosure) disclosure.open = true;
    (target.closest('article') || target).scrollIntoView({ block: 'start' });
  }
  observer.observe(document.body, { childList: true, subtree: true });
  reveal();
})();
