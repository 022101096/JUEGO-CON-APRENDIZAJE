(function (root, factory) {
  "use strict";
  const api = factory();
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (root) root.RLAgent = api;
}(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const ALPHA = 0.18;
  const GAMMA = 0.92;
  const MIN_EPSILON = 0.04;
  const ACTIONS = [
    { move: [1, 0], label: "Avanzar a la derecha" },
    { move: [1, 1], label: "Avanzar abajo-derecha" },
    { move: [0, 1], label: "Avanzar hacia abajo" },
    { move: [-1, 1], label: "Avanzar abajo-izquierda" },
    { move: [-1, 0], label: "Avanzar a la izquierda" },
    { move: [-1, -1], label: "Avanzar arriba-izquierda" },
    { move: [0, -1], label: "Avanzar hacia arriba" },
    { move: [1, -1], label: "Avanzar arriba-derecha" },
    { move: [0, 0], label: "Mantener posición" }
  ].flatMap((direction) => [false, true].map((shoot) => ({
    move: direction.move,
    shoot,
    label: `${direction.label}${shoot ? " y disparar" : ""}`
  })));

  function createModel() {
    return { version: 1, episodes: 0, outcomes: [], returns: [], q: new Map() };
  }

  function band(value, thresholds) {
    if (!Number.isFinite(value)) throw new TypeError("El estado debe contener valores numéricos finitos.");
    return thresholds.reduce((result, threshold) => result + (value >= threshold ? 1 : 0), 0);
  }

  function stateKey(distance, angle, agentHealth, opponentHealth, weaponReady) {
    if (!Number.isFinite(angle)) throw new TypeError("El ángulo del estado debe ser finito.");
    const distanceBand = band(distance, [180, 360]);
    const sector = (Math.round((((angle % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2)) / (Math.PI / 4))) % 8;
    const agentHealthBand = band(agentHealth, [0.34, 0.68]);
    const opponentHealthBand = band(opponentHealth, [0.34, 0.68]);
    return `${distanceBand}:${sector}:${agentHealthBand}:${opponentHealthBand}:${weaponReady ? 1 : 0}`;
  }

  function rowFor(model, key, create) {
    let row = model.q.get(key);
    if (!row && create) {
      row = Array(ACTIONS.length).fill(0);
      model.q.set(key, row);
    }
    return row || Array(ACTIONS.length).fill(0);
  }

  function chooseAction(model, key, epsilon, random) {
    if (!Number.isFinite(epsilon) || epsilon < 0 || epsilon > 1) {
      throw new RangeError("Épsilon debe estar entre 0 y 1.");
    }
    const rng = random || Math.random;
    if (rng() < epsilon) return Math.floor(rng() * ACTIONS.length);
    const values = rowFor(model, key, false);
    const maximum = Math.max(...values);
    const best = [];
    values.forEach((value, index) => {
      if (Math.abs(value - maximum) < 1e-9) best.push(index);
    });
    return best[Math.floor(rng() * best.length)];
  }

  function updateQ(model, key, action, reward, nextKey, terminal) {
    if (!Number.isInteger(action) || action < 0 || action >= ACTIONS.length) {
      throw new RangeError("La acción debe ser un índice válido de la tabla.");
    }
    if (!Number.isFinite(reward)) throw new TypeError("La recompensa debe ser finita.");
    const values = rowFor(model, key, true);
    const nextValues = terminal ? null : rowFor(model, nextKey, true);
    const oldValue = values[action];
    const futureValue = nextValues ? Math.max(...nextValues) : 0;
    const target = reward + (terminal ? 0 : GAMMA * futureValue);
    const newValue = oldValue + ALPHA * (target - oldValue);
    values[action] = newValue;
    return { oldValue, newValue, target };
  }

  function epsilonForEpisode(episodes) {
    if (!Number.isFinite(episodes) || episodes < 0) throw new RangeError("El número de episodios no puede ser negativo.");
    return Math.max(MIN_EPSILON, Math.pow(0.985, episodes));
  }

  function recordEpisode(model, outcome, totalReward) {
    if (outcome !== -1 && outcome !== 0 && outcome !== 1) {
      throw new RangeError("El resultado debe ser derrota (-1), empate (0) o victoria (1).");
    }
    if (!Number.isFinite(totalReward)) throw new TypeError("El retorno del episodio debe ser finito.");
    model.episodes += 1;
    model.outcomes.push(outcome);
    model.returns.push(totalReward);
    if (model.outcomes.length > 100) model.outcomes.shift();
    if (model.returns.length > 300) model.returns.shift();
  }

  function serialize(model) {
    return JSON.stringify({
      version: 1,
      episodes: model.episodes,
      outcomes: model.outcomes,
      returns: model.returns,
      q: Array.from(model.q.entries())
    });
  }

  function deserialize(serialized) {
    const data = typeof serialized === "string" ? JSON.parse(serialized) : serialized;
    if (!data || data.version !== 1 || !Number.isInteger(data.episodes) || data.episodes < 0 ||
        !Array.isArray(data.outcomes) || !Array.isArray(data.returns) || !Array.isArray(data.q)) {
      throw new TypeError("El modelo guardado no tiene el formato esperado.");
    }
    const model = createModel();
    model.episodes = data.episodes;
    model.outcomes = data.outcomes.slice(-100);
    model.returns = data.returns.slice(-300);
    for (const entry of data.q) {
      if (!Array.isArray(entry) || entry.length !== 2 || typeof entry[0] !== "string" ||
          !Array.isArray(entry[1]) || entry[1].length !== ACTIONS.length ||
          !entry[1].every(Number.isFinite)) {
        throw new TypeError("La tabla Q guardada contiene datos inválidos.");
      }
      model.q.set(entry[0], entry[1].slice());
    }
    if (model.outcomes.some((value) => value !== -1 && value !== 0 && value !== 1) ||
        !model.returns.every(Number.isFinite)) {
      throw new TypeError("El historial del modelo guardado contiene datos inválidos.");
    }
    return model;
  }

  return {
    ACTIONS,
    ALPHA,
    GAMMA,
    MIN_EPSILON,
    chooseAction,
    createModel,
    deserialize,
    epsilonForEpisode,
    recordEpisode,
    serialize,
    stateKey,
    updateQ
  };
}));
