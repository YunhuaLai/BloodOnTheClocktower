const net = require("node:net");

const MAX_TRACKED_KEYS = 10_000;

/** Fixed-window counter per key. take(key) returns 0 when allowed, else the seconds until the next window. */
function createRateLimiter({ limit, windowMs, now = Date.now }) {
  const windows = new Map(); // key -> { count, resetAt }, oldest window first

  return {
    take(key) {
      const time = now();
      // Every window lasts equally long, so expired ones are always at the front.
      for (const [oldKey, entry] of windows) {
        if (entry.resetAt > time && windows.size < MAX_TRACKED_KEYS) {
          break;
        }
        windows.delete(oldKey);
      }

      let entry = windows.get(key);
      if (!entry) {
        entry = { count: 0, resetAt: time + windowMs };
        windows.set(key, entry);
      }
      if (entry.count >= limit) {
        return Math.max(1, Math.ceil((entry.resetAt - time) / 1000));
      }
      entry.count += 1;
      return 0;
    },
  };
}

// One household or phone gets a whole IPv6 /64 and can pick any address in it: count the /64.
function toRateLimitKey(address) {
  const text = String(address || "").trim();
  const mapped = text.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
  if (mapped) {
    return mapped[1];
  }
  if (!net.isIPv6(text)) {
    return text;
  }
  const [head, tail] = text.toLowerCase().split("%")[0].split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const groups = tail === undefined ? left : [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right];
  return groups.slice(0, 4).map((group) => group.replace(/^0+(?=.)/, "")).join(":") + "::/64";
}

/**
 * The client's address. Forwarding headers are only read on the hosts that set them: anywhere else a client
 * could write its own. On Render, Cloudflare in front of the service sets CF-Connecting-IP; Render only
 * appends to X-Forwarded-For, so its first entry is just the last resort before every visitor would
 * share the proxy's address. Someone who gets past this still meets the queue's limits.
 */
function getClientKey(request, env = process.env) {
  const headers = request.headers;
  const forwarded = String(headers["x-forwarded-for"] || "").split(",")[0].trim();
  let address = "";
  if (env.RENDER) {
    address = headers["cf-connecting-ip"] || forwarded;
  } else if (env.VERCEL) {
    address = headers["x-real-ip"] || forwarded;
  }
  return toRateLimitKey(address || request.socket?.remoteAddress);
}

module.exports = { createRateLimiter, getClientKey, toRateLimitKey };
