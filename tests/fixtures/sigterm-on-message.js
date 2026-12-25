// Loaded with -r into a server started by tests/server-shutdown.test.js: Windows cannot send SIGTERM.
process.on("message", (signal) => process.emit(signal, signal));
process.channel?.unref();
