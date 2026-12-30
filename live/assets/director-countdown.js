/* Each viewer derives the display from the shared deadline, including after tab throttling. */
(function () {
  function countdown(render) {
    let timeout;
    let current;
    let deadline;

    function tick() {
      const remaining = deadline ? Math.max(0, deadline - Date.now()) : current.remainingMs || 0;
      render(remaining, Boolean(deadline && remaining > 0));
      if (deadline && remaining > 0) timeout = setTimeout(tick, remaining % 1000 || 1000);
    }

    return function sync(timer) {
      clearTimeout(timeout);
      if (!timer) return;
      current = timer;
      deadline = timer.running ? (timer.endsAt || Date.now() + timer.remainingMs) : 0;
      tick();
    };
  }

  countdown.format = (ms) => {
    const seconds = Math.max(0, Math.ceil(ms / 1000));
    const minutes = String(Math.floor(seconds / 60)).padStart(2, "0");
    return minutes + ":" + String(seconds % 60).padStart(2, "0");
  };

  window.PKCCountdown = countdown;
})();
