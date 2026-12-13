import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { captainMessage, deliverCaptainEmail, wantsWin } from "../supabase/functions/check-wins/captainEmail.ts";

const migration = readFileSync(new URL("../supabase/migrations/20261213184058_captain_win_email.sql", import.meta.url), "utf8");
const template = { subject: "Congratulations, Captain!", html_body: migration.split("$email$")[1] };
const win = {
  poolId: "pool-12", poolName: "Friends <b>& {{support_note}}", captainId: "captain",
  game: "powerball", drawDate: "2026-12-12", pending: false,
};
const member = (id, prefs = {}) => ({ user_id: id, users: { notification_preferences: prefs } });
const crew = [member("friend", { marketing: true }), member("captain", { marketing: true })];
const page = "https://example.org/donate";

test("one pool/draw identifier regardless of ticket count, member order or pool name", () => {
  const result = captainMessage(win, crew, template, page);
  assert.match(result.html, /Congratulations, Captain!/);
  assert.match(result.html, /Thanks for bringing your crew/);
  assert.match(result.html, /Powerball drawing on 2026-12-12/);
  assert.match(result.html, /Friends &lt;b&gt;&amp; {{support_note}}/);
  assert.equal(result.html.split(page).length, 2);
  assert.match(result.html, /entirely optional/);
  const key = result.variables.event_key;
  const again = overrides => captainMessage({ ...win, ...overrides }, crew.toReversed(), template).variables.event_key;
  assert.equal(key, again({ poolName: "New name" }));
  assert.notEqual(key, again({ drawDate: "2026-12-14" }));
  assert.notEqual(key, again({ poolId: "pool-13" }));
  assert.notEqual(key, again({ game: "mega_millions" }));
});

test("never substitute a member for an absent or opted-out captain", () => {
  const optedOut = member("captain", { jackpot: false, marketing: true });
  assert.equal(wantsWin(optedOut), false);
  assert.equal(wantsWin(member("friend")), true);
  for (const people of [[], [crew[0]], [crew[0], optedOut], [{ user_id: "captain", users: null }]]) {
    assert.equal(captainMessage(win, people, template, page), null);
  }
});

test("support is optional, defaults off, and is omitted for pending prizes or unsafe URLs", () => {
  const withoutLink = [
    captainMessage(win, [crew[0], member("captain")], template, page),
    captainMessage(win, [member("captain", { marketing: false })], template, page),
    captainMessage({ ...win, pending: true }, crew, template, page),
    ...[undefined, "", "oops", "javascript:alert(1)", "http://example.org/donate",
      "https://example.org/", page + "?pool=x", "https://user@example.org/donate"].map(
      url => captainMessage(win, crew, template, url)),
  ];
  for (const result of withoutLink) {
    assert.match(result.html, /Congratulations/);
    assert.doesNotMatch(result.html, /<a |one-time tip|\$0/);
  }
});

test("a transient failure retries the identical single-recipient message, permanent errors stop", async () => {
  const msg = captainMessage(win, crew, template, page);
  const address = { from: "sender@example.org", to: "captain@example.org" };
  const requests = [];
  const fakeSend = async (_, request) => {
    requests.push(request);
    if (requests.length === 1) throw Error("offline");
    if (requests.length === 2) return new Response(null, { status: 429 });
    return Response.json({ id: "delivered" });
  };
  const delivered = await deliverCaptainEmail(msg, address, fakeSend, async () => {});
  assert.equal(delivered.id, "delivered");
  assert.equal(requests.length, 3);
  for (const request of requests) {
    assert.equal(request.headers["Idempotency-Key"], msg.variables.event_key);
    assert.deepEqual(JSON.parse(request.body).to, [address.to]);
    assert.equal(request.body, requests[0].body);
  }
  let attempts = 0;
  const failed = await deliverCaptainEmail(msg, address, async () => {
    attempts++;
    return new Response(null, { status: 422 });
  });
  assert.equal(attempts, 1);
  assert.equal(failed.id, null);
  assert.match(failed.error, /422/);
});
