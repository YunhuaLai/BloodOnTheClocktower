// What happens when the host stops this process (SIGTERM, on every deploy): no new connections, the requests being
// answered get to finish, then the process ends. Only for a process that runs the server itself (backend/server.js
// started directly), not where it is loaded as a function on Vercel or by a test.

// Render kills the process 30 s after SIGTERM. An analysis may take longer than that: its client gets an answer
// (503, try again) before the end instead of a broken connection.
const FINISH_REQUESTS_MS = 25_000;
const LAST_ANSWERS_MS = 2_000;
const CHECK_INTERVAL_MS = 100;

/** Tests pass their own `target` (what emits the signal), `exit` and times. */
function installGracefulShutdown(server, {
  deductionQueue,
  finishRequestsMs = FINISH_REQUESTS_MS,
  lastAnswersMs = LAST_ANSWERS_MS,
  target = process,
  exit = (code) => process.exit(code),
}) {
  let answering = 0;
  let stopping = false;

  server.on("request", (request, response) => {
    answering += 1;
    response.once("close", () => {
      answering -= 1;
    });
  });

  target.on("SIGTERM", () => {
    if (stopping) {
      return;
    }
    stopping = true;
    console.log(`SIGTERM: finishing ${answering} request(s)`);

    server.close();
    // Those in line would not get their turn in time.
    deductionQueue.close();

    const finish = () => {
      clearInterval(timer);
      server.closeAllConnections();
      exit(0);
    };
    // Looks at the requests, not at server.close()'s callback: that also waits for connections on which nothing
    // was ever asked, which browsers open in advance.
    const startedAt = Date.now();
    let gaveUp = false;
    const timer = setInterval(() => {
      const elapsed = Date.now() - startedAt;
      if (!answering || elapsed >= finishRequestsMs + lastAnswersMs) {
        finish();
        return;
      }
      if (!gaveUp && elapsed >= finishRequestsMs) {
        gaveUp = true;
        console.warn(`Shutdown: giving up on ${answering} request(s)`);
        deductionQueue.stop();
      }
      // A connection whose request is done would otherwise be kept for the next one.
      server.closeIdleConnections();
    }, CHECK_INTERVAL_MS);
  });
}

module.exports = { installGracefulShutdown };
