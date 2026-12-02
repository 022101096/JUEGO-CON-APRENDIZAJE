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
  const MODEL_VERSION = 2;
  const MOVE_DIRECTIONS = [
    { vector: [1, 0], label: "→" },
    { vector: [1, 1], label: "↘" },
    { vector: [0, 1], label: "↓" },
    { vector: [-1, 1], label: "↙" },
    { vector: [-1, 0], label: "←" },
    { vector: [-1, -1], label: "↖" },
    { vector: [0, -1], label: "↑" },
    { vector: [1, -1], label: "↗" },
    { vector: [0, 0], label: "quieto" }
  ];
  const AIM_DIRECTIONS = MOVE_DIRECTIONS.slice(0, 8).map(({ vector, label }) => ({
    vector: vector.map((value) => value / Math.hypot(...vector)),
    label,
    angle: Math.atan2(vector[1], vector[0])
  }));
  const ACTIONS = MOVE_DIRECTIONS.flatMap((movement) =>
    AIM_DIRECTIONS.flatMap((aim) =>
      [false, true].map((shoot) => ({
        move: movement.vector,
        moveLabel: movement.label,
        aim: aim.vector,
        aimLabel: aim.label,
        aimAngle: aim.angle,
        shoot,
        label: `${movement.label === "quieto" ? "Quedarse quieto" : `Mover ${movement.label}`} · apuntar ${aim.label}${shoot ? " · disparar" : ""}`
      }))
    )
  );

  function createModel() {
    return {
      version: MODEL_VERSION,
      episodes: 0,
      policyEpisodes: 0,
      outcomes: [],
      returns: [],
      q: new Map()
    };
  }

  function band(value, thresholds) {
    if (!Number.isFinite(value)) throw new TypeError("El estado debe contener valores numéricos finitos.");
    return thresholds.reduce((result, threshold) => result + (value >= threshold ? 1 : 0), 0);
  }

  function angleSector(angle) {
    if (!Number.isFinite(angle)) throw new TypeError("El ángulo del estado debe ser finito.");
    const circle = Math.PI * 2;
    return Math.round((((angle % circle) + circle) % circle) / (Math.PI / 4)) % 8;
  }

  function stateKey(distance, angle, agentHealth, opponentHealth, weaponReady, aimAngle) {
    const distanceBand = band(distance, [180, 360]);
    const targetSector = angleSector(angle);
    const agentHealthBand = band(agentHealth, [0.34, 0.68]);
    const opponentHealthBand = band(opponentHealth, [0.34, 0.68]);
    const aimSector = angleSector(aimAngle === undefined ? 0 : aimAngle);
    return `${distanceBand}:${targetSector}:${agentHealthBand}:${opponentHealthBand}:${weaponReady ? 1 : 0}:${aimSector}`;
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
    // Política ε-greedy: explora una acción aleatoria con probabilidad ε; si no, aprovecha el mayor valor Q.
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
    // Actualización Q-learning: Q(s,a) ← Q(s,a) + α[r + γ·max Q(s',a') − Q(s,a)].
    // Si el episodio terminó, no se añade valor futuro (futureValue = 0).
    const target = reward + (terminal ? 0 : GAMMA * futureValue);
    const newValue = oldValue + ALPHA * (target - oldValue);
    values[action] = newValue;
    return { oldValue, newValue, target };
  }

  function epsilonForEpisode(episodes) {
    if (!Number.isFinite(episodes) || episodes < 0) throw new RangeError("El número de episodios no puede ser negativo.");
    return Math.max(MIN_EPSILON, Math.pow(0.992, episodes));
  }

  function recordEpisode(model, outcome, totalReward) {
    if (outcome !== -1 && outcome !== 0 && outcome !== 1) {
      throw new RangeError("El resultado debe ser derrota (-1), empate (0) o victoria (1).");
    }
    if (!Number.isFinite(totalReward)) throw new TypeError("El retorno del episodio debe ser finito.");
    model.episodes += 1;
    model.policyEpisodes += 1;
    model.outcomes.push(outcome);
    model.returns.push(totalReward);
    if (model.outcomes.length > 100) model.outcomes.shift();
    if (model.returns.length > 300) model.returns.shift();
  }

  function migrateLegacyRow(key, oldValues, model) {
    const stateParts = key.split(":");
    if (stateParts.length !== 5 || !stateParts.every((part) => /^\d+$/.test(part))) {
      throw new TypeError("La tabla Q anterior contiene un estado inválido.");
    }
    for (let aimSector = 0; aimSector < AIM_DIRECTIONS.length; aimSector += 1) {
      const state = `${key}:${aimSector}`;
      const values = Array(ACTIONS.length).fill(0);
      for (let move = 0; move < MOVE_DIRECTIONS.length; move += 1) {
        for (let shoot = 0; shoot < 2; shoot += 1) {
          const legacyIndex = move * 2 + shoot;
          const newIndex = (move * AIM_DIRECTIONS.length + aimSector) * 2 + shoot;
          values[newIndex] = oldValues[legacyIndex];
        }
      }
      model.q.set(state, values);
    }
  }

  function serialize(model) {
    return JSON.stringify({
      version: MODEL_VERSION,
      episodes: model.episodes,
      policyEpisodes: model.policyEpisodes,
      outcomes: model.outcomes,
      returns: model.returns,
      q: Array.from(model.q.entries())
    });
  }

  function deserialize(serialized) {
    const data = typeof serialized === "string" ? JSON.parse(serialized) : serialized;
    if (!data || (data.version !== 1 && data.version !== MODEL_VERSION) ||
        !Number.isInteger(data.episodes) || data.episodes < 0 ||
        !Array.isArray(data.outcomes) || !Array.isArray(data.returns) || !Array.isArray(data.q) ||
        (data.version === MODEL_VERSION &&
          (!Number.isInteger(data.policyEpisodes) || data.policyEpisodes < 0))) {
      throw new TypeError("El modelo guardado no tiene el formato esperado.");
    }
    const model = createModel();
    model.episodes = data.episodes;
    model.policyEpisodes = data.version === 1 ? 0 : data.policyEpisodes;
    model.outcomes = data.outcomes.slice(-100);
    model.returns = data.returns.slice(-300);
    for (const entry of data.q) {
      if (!Array.isArray(entry) || entry.length !== 2 || typeof entry[0] !== "string" ||
          !Array.isArray(entry[1]) || !entry[1].every(Number.isFinite)) {
        throw new TypeError("La tabla Q guardada contiene datos inválidos.");
      }
      if (data.version === 1) {
        if (entry[1].length !== 18) throw new TypeError("La tabla Q anterior tiene un tamaño inválido.");
        migrateLegacyRow(entry[0], entry[1], model);
      } else {
        if (entry[1].length !== ACTIONS.length) throw new TypeError("La tabla Q guardada tiene un tamaño inválido.");
        model.q.set(entry[0], entry[1].slice());
      }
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
