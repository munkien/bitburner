/**
 * Manual smoke run (not part of `npm test`):
 *
 *   npx tsx packages/bridge/tests/smoke.ts
 *
 * Starts the bridge on an ephemeral port, dials it with the fake game client,
 * issues one `getAllServers`, prints the reply, then stops cleanly.
 */
import { startBridge } from "../src/server";
import { createFakeGameClient } from "./fakeGameClient";

async function main(): Promise<void> {
  const server = await startBridge({ port: 0 });
  console.log(`smoke: listening on ${server.url}`);

  const game = createFakeGameClient({
    servers: [
      { hostname: "home", hasAdminRights: true, purchasedByPlayer: false },
      { hostname: "n00dles", hasAdminRights: true, purchasedByPlayer: false },
    ],
  });
  await game.connect(server.url);
  console.log(`smoke: fake game connected (state connected=${String(server.state.connected)})`);

  const reply = await server.request("getAllServers");
  console.log(`smoke: getAllServers -> ${JSON.stringify(reply)}`);
  console.log(
    `smoke: game received ids ${JSON.stringify(game.requests.map((request) => request.id))}`,
  );

  await game.close();
  await server.stop();
  console.log(
    `smoke: stopped cleanly (listening=${String(server.state.listening)}, connected=${String(server.state.connected)})`,
  );
}

void main().catch((error: unknown) => {
  console.error(`smoke: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
