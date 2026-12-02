const test = require("node:test");
const assert = require("node:assert/strict");
const RLAgent = require("../src/rl-agent.js");

test("the discretized observation stays in a finite, compact state space", () => {
  const closeEast = RLAgent.stateKey(90, 0, 0.9, 0.9, true);
  const farEast = RLAgent.stateKey(500, 0, 0.9, 0.9, true);
  const closeSouthEast = RLAgent.stateKey(90, Math.PI / 4, 0.9, 0.9, true);
  const differentAim = RLAgent.stateKey(90, 0, 0.9, 0.9, true, Math.PI / 2);

  assert.notEqual(closeEast, farEast);
  assert.notEqual(closeEast, closeSouthEast);
  assert.notEqual(closeEast, differentAim);
  assert.equal(closeEast.split(":").length, 6);
  assert.equal(RLAgent.ACTIONS.length, 144);
  assert.ok(RLAgent.ACTIONS.some((action) =>
    action.move[0] === 0 && action.move[1] === 0 &&
    action.aim[0] === 0 && action.aim[1] === 1 && !action.shoot
  ));
});

test("Q-learning update uses the immediate reward and the best future value", () => {
  const model = RLAgent.createModel();
  const state = "0:0:2:2:1";
  const next = "1:1:2:2:0";
  model.q.set(next, Array(144).fill(0).map((value, index) => index === 4 ? 2 : value));

  const update = RLAgent.updateQ(model, state, 3, 1, next, false);
  assert.equal(update.oldValue, 0);
  assert.equal(update.target, 1 + RLAgent.GAMMA * 2);
  assert.ok(Math.abs(update.newValue - RLAgent.ALPHA * update.target) < 1e-12);

  const terminal = RLAgent.updateQ(model, state, 3, -2, null, true);
  assert.equal(terminal.target, -2);
});

test("epsilon-greedy exploitation selects a highest-valued action", () => {
  const model = RLAgent.createModel();
  model.q.set("state", Array(144).fill(0).map((value, index) => index === 7 ? 3 : value));

  assert.equal(RLAgent.chooseAction(model, "state", 0, () => 0.99), 7);
  assert.ok(RLAgent.epsilonForEpisode(0) > RLAgent.epsilonForEpisode(300));
  assert.equal(RLAgent.epsilonForEpisode(10000), RLAgent.MIN_EPSILON);
});

test("saved Q values and episode history round-trip", () => {
  const model = RLAgent.createModel();
  RLAgent.updateQ(model, "state", 2, 1.5, null, true);
  RLAgent.recordEpisode(model, 1, 1.5);

  const restored = RLAgent.deserialize(RLAgent.serialize(model));
  assert.equal(restored.episodes, 1);
  assert.equal(restored.policyEpisodes, 1);
  assert.equal(restored.outcomes[0], 1);
  assert.equal(restored.q.get("state")[2], model.q.get("state")[2]);
});

test("legacy models preserve movement and shooting values while adding independent aim choices", () => {
  const legacyState = "0:2:1:2:1";
  const legacyValues = Array(18).fill(0);
  legacyValues[9] = 2.5;
  const migrated = RLAgent.deserialize({
    version: 1,
    episodes: 42,
    outcomes: [1, 0, -1],
    returns: [5, 0, -5],
    q: [[legacyState, legacyValues]]
  });

  assert.equal(migrated.episodes, 42);
  assert.equal(migrated.policyEpisodes, 0);
  for (let aim = 0; aim < 8; aim += 1) {
    const row = migrated.q.get(`${legacyState}:${aim}`);
    assert.ok(row);
    assert.equal(row.length, 144);
    assert.equal(row[(4 * 8 + aim) * 2 + 1], 2.5);
  }
});

test("invalid actions and malformed models fail explicitly", () => {
  const model = RLAgent.createModel();
  assert.throws(() => RLAgent.updateQ(model, "state", 144, 1, "next", false), RangeError);
  assert.throws(() => RLAgent.deserialize("{"), SyntaxError);
  assert.throws(() => RLAgent.deserialize({ version: 99 }), TypeError);
});
