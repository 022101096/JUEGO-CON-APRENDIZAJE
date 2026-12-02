(() => {
  "use strict";

  const WIDTH = 960;
  const HEIGHT = 600;
  const FPS = 60;
  const STEP = 1 / FPS;
  const TRAINING_SECONDS = 18;
  const DECISION_FRAMES = 8;
  const OPPONENT_FRAMES = 24;
  const MODEL_KEY = "arena-rl-model-v1";
  const SETTINGS_KEY = "arena-rl-settings-v1";
  const DEFAULT_SETTINGS = Object.freeze({
    duration: 120,
    exploration: 0.04,
    musicVolume: 22,
    effectsVolume: 65,
    visualEffects: true
  });
  const HUMAN_SPEED = 225;
  const AGENT_SPEED = 205;
  const BULLET_SPEED = 530;
  const MAX_EPISODES = 3000;
  const $ = (id) => document.getElementById(id);
  const canvas = $("arena");
  const ctx = canvas.getContext("2d");
  const chart = $("rewardChart");
  const chartContext = chart.getContext("2d");
  const heldKeys = new Set();
  const input = {
    mouse: { x: WIDTH * 0.75, y: HEIGHT * 0.5 },
    mouseDown: false,
    touchMove: { x: 0, y: 0 },
    touchFire: false
  };
  const stars = Array.from({ length: 190 }, () => ({
    x: Math.random() * WIDTH,
    y: Math.random() * HEIGHT,
    radius: 0.45 + Math.random() * 1.25,
    phase: Math.random() * Math.PI * 2,
    speed: 0.7 + Math.random() * 1.8
  }));

  let model = RLAgent.createModel();
  let settings = { ...DEFAULT_SETTINGS };
  let currentWorld = null;
  let trainingRun = null;
  let optionsReturn = "mainMenu";
  let animationFrame = null;
  let trainingTimeout = null;
  let lastFrameTime = 0;
  let displayWidth = WIDTH;
  let displayHeight = HEIGHT;
  let viewScale = 1;
  let viewOffsetX = 0;
  let viewOffsetY = 0;

  function setStatus(message, kind) {
    const status = $("statusMessage");
    status.textContent = message;
    status.className = `status-message${kind ? ` ${kind}` : ""}`;
  }

  function setTrainingUi(active) {
    $("trainButton").disabled = active;
    $("stopButton").hidden = !active;
    $("episodeCount").disabled = active;
    $("trainingSpeed").disabled = active;
    $("duelButton").disabled = active || model.episodes === 0;
    $("resetButton").disabled = active;
    $("gameOptionsButton").disabled = active;
    $("gameMenuButton").disabled = active;
    $("learningState").textContent = active ? "POLÍTICA EN ACTUALIZACIÓN" :
      model.episodes ? "POLÍTICA APRENDIDA" : "AGENTE SIN ENTRENAR";
    $("learningState").classList.toggle("active", active || model.episodes > 0);
  }

  function refreshStats() {
    const recent = model.outcomes;
    const wins = recent.filter((outcome) => outcome === 1).length;
    $("episodesStat").textContent = model.episodes.toLocaleString("es");
    $("winRateStat").textContent = recent.length
      ? `${Math.round(wins / recent.length * 100)}%`
      : "—";
    $("epsilonStat").textContent = RLAgent.epsilonForEpisode(model.policyEpisodes).toFixed(2);
    $("statesStat").textContent = model.q.size.toLocaleString("es");
    $("duelButton").disabled = Boolean(trainingRun) || model.episodes === 0;
    drawChart();
  }

  function persistModel() {
    try {
      localStorage.setItem(MODEL_KEY, RLAgent.serialize(model));
      return true;
    } catch (error) {
      setStatus(`No se pudo guardar el modelo en este navegador: ${error.message}`, "warning");
      return false;
    }
  }

  function loadModel() {
    try {
      const saved = localStorage.getItem(MODEL_KEY);
      if (!saved) return;
      model = RLAgent.deserialize(saved);
    } catch (error) {
      setStatus(`No se pudo leer el progreso guardado: ${error.message} Reinicia el modelo para continuar.`, "error");
      $("resetButton").textContent = "↻ Borrar modelo dañado";
    }
  }

  function loadSettings() {
    try {
      const saved = localStorage.getItem(SETTINGS_KEY);
      if (!saved) return;
      const parsed = JSON.parse(saved);
      const duration = Number(parsed.duration);
      const exploration = Number(parsed.exploration);
      const musicVolume = Number(parsed.musicVolume);
      const effectsVolume = Number(parsed.effectsVolume);
      if (!Number.isInteger(duration) || duration < 15 || duration > 300 || duration % 15 !== 0 ||
          ![0.04, 0.12, 0.25].includes(exploration) ||
          !Number.isInteger(musicVolume) || musicVolume < 0 || musicVolume > 100 ||
          !Number.isInteger(effectsVolume) || effectsVolume < 0 || effectsVolume > 100 ||
          typeof parsed.visualEffects !== "boolean") {
        throw new TypeError("Hay valores de opciones fuera del rango permitido.");
      }
      settings = { duration, exploration, musicVolume, effectsVolume, visualEffects: parsed.visualEffects };
    } catch (error) {
      setStatus(`No se pudieron cargar las opciones guardadas: ${error.message}`, "warning");
    }
  }

  function saveSettings() {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
      return true;
    } catch (error) {
      setStatus(`No se pudieron guardar las opciones: ${error.message}`, "warning");
      return false;
    }
  }

  function formatTime(seconds) {
    const safeSeconds = Math.max(0, Math.ceil(seconds));
    const minutes = Math.floor(safeSeconds / 60);
    const remainder = safeSeconds % 60;
    return `${String(minutes).padStart(2, "0")}:${String(remainder).padStart(2, "0")}`;
  }

  function syncOptionsUi() {
    $("durationSetting").value = String(settings.duration);
    $("durationValue").textContent = formatTime(settings.duration);
    $("explorationSetting").value = String(settings.exploration);
    $("musicVolume").value = String(settings.musicVolume);
    $("musicValue").textContent = `${settings.musicVolume}%`;
    $("effectsVolume").value = String(settings.effectsVolume);
    $("effectsValue").textContent = `${settings.effectsVolume}%`;
    $("visualEffectsSetting").checked = settings.visualEffects;
    ArenaAudio.setVolumes(settings.musicVolume / 100, settings.effectsVolume / 100);
  }

  function makeFighter(x, y, team) {
    const aimAngle = team === "agent" ? Math.PI : 0;
    return {
      x, y, vx: 0, vy: 0, radius: 17, health: 100, maxHealth: 100,
      team, cooldown: 0, aimX: Math.cos(aimAngle), aimY: Math.sin(aimAngle),
      aimAngle, targetAimAngle: aimAngle,
      moveX: 0, moveY: 0, wantsShoot: false, damageFlash: 0
    };
  }

  function createWorld(mode, style) {
    return {
      mode,
      style: style || "perseguidor",
      durationSeconds: mode === "match" ? settings.duration : TRAINING_SECONDS,
      explorationRate: mode === "match" ? settings.exploration : null,
      frame: 0,
      time: 0,
      bullets: [],
      particles: [],
      damageNumbers: [],
      player: makeFighter(150, HEIGHT / 2, "player"),
      agent: makeFighter(WIDTH - 150, HEIGHT / 2, "agent"),
      done: false,
      winner: null,
      agentPending: null,
      agentReward: 0,
      totalReward: 0,
      lastAction: null,
      lastReward: 0,
      lastQ: null,
      decisionCount: 0,
      botPhase: Math.random() * Math.PI * 2,
      muzzleFlash: 0,
      hitFlash: 0,
      shake: 0,
      lastTimerSecond: -1
    };
  }

  function getState(world) {
    const dx = world.player.x - world.agent.x;
    const dy = world.player.y - world.agent.y;
    const distance = Math.hypot(dx, dy);
    const angle = Math.atan2(dy, dx);
    return RLAgent.stateKey(
      distance, angle,
      world.agent.health / world.agent.maxHealth,
      world.player.health / world.player.maxHealth,
      world.agent.cooldown <= 0,
      world.agent.aimAngle
    );
  }

  function moveForAction(actionIndex) {
    return RLAgent.ACTIONS[actionIndex];
  }

  function updateTelemetry(world, action, reward, qValue) {
    const state = world
      ? world.agentPending ? world.agentPending.state : getState(world)
      : "—";
    $("currentState").textContent = state.replaceAll(":", " · ");
    $("currentAction").textContent = action ? action.label : "—";
    $("currentReward").textContent = Number.isFinite(reward) ? reward.toFixed(2) : "—";
    $("currentQ").textContent = Number.isFinite(qValue) ? qValue.toFixed(3) : "—";
  }

  function chooseAgentAction(world) {
    const state = getState(world);
    if (world.agentPending) {
      const targetAngle = Math.atan2(world.player.y - world.agent.y, world.player.x - world.agent.x);
      const alignment = Math.cos(targetAngle - world.agent.aimAngle);
      // Recompensa intermedia: daño/acierto del paso anterior + precisión del arma − coste por tiempo.
      const reward = world.agentReward + alignment * 0.08 - 0.012;
      // AQUÍ aprende en cada decisión: actualiza Q usando (estado, acción, recompensa, estado siguiente).
      const update = RLAgent.updateQ(
        model, world.agentPending.state, world.agentPending.action,
        reward, state, false
      );
      world.lastReward = reward;
      world.lastQ = update.newValue;
      world.totalReward += world.lastReward;
      world.agentReward = 0;
    }
    // Durante el entrenamiento ε disminuye con los episodios; durante un duelo usa la exploración elegida.
    const epsilon = world.mode === "training"
      ? RLAgent.epsilonForEpisode(model.policyEpisodes)
      : world.explorationRate;
    const actionIndex = RLAgent.chooseAction(model, state, epsilon);
    const action = moveForAction(actionIndex);
    world.agent.moveX = action.move[0];
    world.agent.moveY = action.move[1];
    world.agent.targetAimAngle = action.aimAngle;
    world.agent.wantsShoot = action.shoot;
    world.agentPending = { state, action: actionIndex };
    world.lastAction = actionIndex;
    world.decisionCount += 1;
    updateTelemetry(world, action, world.lastReward, world.lastQ);
  }

  function finishWorld(world, winner) {
    if (world.done) return;
    world.done = true;
    world.winner = winner;
    if (world.mode === "match" && winner !== "draw") {
      ArenaAudio.playResult(winner === "player" ? "victory" : "defeat");
    }
    if (world.agentPending) {
      // Al terminar el episodio, victoria/derrota/empate entrega la recompensa final a la última acción.
      const terminalReward = world.agentReward + (winner === "agent" ? 6 : winner === "player" ? -6 : 0);
      const update = RLAgent.updateQ(
        model, world.agentPending.state, world.agentPending.action,
        terminalReward, null, true
      );
      world.lastReward = terminalReward;
      world.lastQ = update.newValue;
      world.totalReward += terminalReward;
      updateTelemetry(world, moveForAction(world.agentPending.action), terminalReward, update.newValue);
      world.agentPending = null;
    }
    if (world.mode === "training") {
      // Registra el resultado del episodio para métricas y para el decaimiento de ε.
      RLAgent.recordEpisode(model, winner === "agent" ? 1 : winner === "player" ? -1 : 0, world.totalReward);
      trainingRun.completed += 1;
      trainingRun.history.push(world.totalReward);
      refreshStats();
      const completed = trainingRun.completed;
      if (completed % 10 === 0 || completed >= trainingRun.target) persistModel();
      const progress = completed / trainingRun.target * 100;
      $("progressBar").style.width = `${progress}%`;
      $("progressLabel").textContent = `Episodio ${completed} de ${trainingRun.target} · ${world.style}`;
      setStatus(
        `Episodio ${completed}: ${winner === "agent" ? "victoria del agente" : winner === "player" ? "victoria del rival" : "empate"}. Retorno ${world.totalReward.toFixed(1)}.`,
        winner === "agent" ? "success" : ""
      );
    } else {
      RLAgent.recordEpisode(model, winner === "agent" ? 1 : winner === "player" ? -1 : 0, world.totalReward);
      const saved = persistModel();
      refreshStats();
      $("progressLabel").textContent = saved
        ? "El modelo guardó la experiencia de esta partida."
        : "La experiencia se aprendió en memoria, pero no se pudo guardar.";
      if (winner === "agent") setStatus("La IA ganó. Actualizó Q con el resultado de la partida.", "warning");
      else if (winner === "player") setStatus("¡Ganaste! El agente recibió una penalización y aprendió de la partida.", "success");
      else setStatus("Empate. El agente actualizó su política con el resultado.");
      if (!saved) setStatus("La partida se aprendió en memoria, pero el modelo no se pudo guardar en este navegador.", "warning");
    }
    renderWorld(world);
  }

  function clampFighter(fighter) {
    fighter.x = Math.max(fighter.radius + 12, Math.min(WIDTH - fighter.radius - 12, fighter.x));
    fighter.y = Math.max(fighter.radius + 12, Math.min(HEIGHT - fighter.radius - 12, fighter.y));
  }

  function moveFighter(fighter, moveX, moveY, speed) {
    const length = Math.hypot(moveX, moveY);
    if (length > 0) {
      fighter.vx = moveX / length * speed;
      fighter.vy = moveY / length * speed;
      fighter.x += fighter.vx * STEP;
      fighter.y += fighter.vy * STEP;
    } else {
      fighter.vx *= 0.78;
      fighter.vy *= 0.78;
      fighter.x += fighter.vx * STEP;
      fighter.y += fighter.vy * STEP;
    }
    clampFighter(fighter);
  }

  function simulatedOpponentAction(world) {
    const player = world.player;
    const agent = world.agent;
    const dx = agent.x - player.x;
    const dy = agent.y - player.y;
    const distance = Math.hypot(dx, dy) || 1;
    const nx = dx / distance, ny = dy / distance;
    const phase = world.botPhase + world.frame * 0.019;
    let moveX = 0, moveY = 0;
    if (world.style === "perseguidor") {
      moveX = nx;
      moveY = ny;
    } else if (world.style === "acoso") {
      moveX = distance < 200 ? -nx : Math.cos(phase) * 0.55 + nx * 0.35;
      moveY = distance < 200 ? -ny : Math.sin(phase) * 0.55 + ny * 0.35;
    } else {
      moveX = Math.cos(phase) * 0.85;
      moveY = Math.sin(phase) * 0.85;
    }
    player.moveX = moveX;
    player.moveY = moveY;
    player.aimX = nx;
    player.aimY = ny;
    player.wantsShoot = distance < 540 && Math.random() < 0.78;
  }

  function updatePlayerInput(world) {
    if (world.mode === "training") {
      if (world.frame % OPPONENT_FRAMES === 0) simulatedOpponentAction(world);
      return;
    }
    let moveX = (heldKeys.has("d") || heldKeys.has("arrowright") ? 1 : 0) -
      (heldKeys.has("a") || heldKeys.has("arrowleft") ? 1 : 0);
    let moveY = (heldKeys.has("s") || heldKeys.has("arrowdown") ? 1 : 0) -
      (heldKeys.has("w") || heldKeys.has("arrowup") ? 1 : 0);
    if (Math.hypot(input.touchMove.x, input.touchMove.y) > 0.08) {
      moveX = input.touchMove.x;
      moveY = input.touchMove.y;
    }
    world.player.moveX = moveX;
    world.player.moveY = moveY;
    const target = input.touchFire
      ? { x: world.agent.x, y: world.agent.y }
      : input.mouse;
    const dx = target.x - world.player.x;
    const dy = target.y - world.player.y;
    const distance = Math.hypot(dx, dy) || 1;
    world.player.aimX = dx / distance;
    world.player.aimY = dy / distance;
    world.player.aimAngle = Math.atan2(dy, dx);
    world.player.wantsShoot = input.mouseDown || input.touchFire || heldKeys.has(" ");
  }

  function rotateAgentWeapon(agent) {
    const difference = Math.atan2(
      Math.sin(agent.targetAimAngle - agent.aimAngle),
      Math.cos(agent.targetAimAngle - agent.aimAngle)
    );
    const maximumTurn = 5.2 * STEP;
    agent.aimAngle += Math.max(-maximumTurn, Math.min(maximumTurn, difference));
    agent.aimX = Math.cos(agent.aimAngle);
    agent.aimY = Math.sin(agent.aimAngle);
  }

  function burst(world, x, y, color, count, speed) {
    if (!settings.visualEffects) return;
    for (let index = 0; index < count; index += 1) {
      const angle = Math.random() * Math.PI * 2;
      const velocity = speed * (0.35 + Math.random() * 0.65);
      world.particles.push({
        x, y, vx: Math.cos(angle) * velocity, vy: Math.sin(angle) * velocity,
        life: 0.25 + Math.random() * 0.25, maxLife: 0.5,
        size: 1.5 + Math.random() * 3, color
      });
    }
    if (world.particles.length > 240) world.particles.splice(0, world.particles.length - 240);
  }

  function registerDamage(world, target) {
    target.health = Math.max(0, target.health - 12);
    target.damageFlash = 0.34;
    world.hitFlash = 0.12;
    world.shake = settings.visualEffects ? 0.12 : 0;
    world.damageNumbers.push({ x: target.x, y: target.y - 20, age: 0, life: 0.75, text: "−12" });
    burst(world, target.x, target.y, "#ff465d", 16, 160);
    if (world.mode === "match") ArenaAudio.playImpact();
  }

  function fire(fighter, world) {
    if (!fighter.wantsShoot || fighter.cooldown > 0) return;
    const aimLength = Math.hypot(fighter.aimX, fighter.aimY) || 1;
    const aimX = fighter.aimX / aimLength, aimY = fighter.aimY / aimLength;
    const muzzleX = fighter.x + aimX * (fighter.radius + 5);
    const muzzleY = fighter.y + aimY * (fighter.radius + 5);
    world.bullets.push({
      x: muzzleX,
      y: muzzleY,
      previousX: muzzleX - aimX * 14,
      previousY: muzzleY - aimY * 14,
      vx: aimX * BULLET_SPEED,
      vy: aimY * BULLET_SPEED,
      team: fighter.team,
      life: 1.8
    });
    fighter.cooldown = 0.38;
    world.muzzleFlash = 0.07;
    burst(world, muzzleX, muzzleY, fighter.team === "agent" ? "#72fff0" : "#ffd08b", 5, 95);
    if (world.mode === "match") ArenaAudio.playShot();
  }

  function separateFighters(world) {
    const dx = world.agent.x - world.player.x;
    const dy = world.agent.y - world.player.y;
    const distance = Math.hypot(dx, dy) || 1;
    const minimum = world.agent.radius + world.player.radius + 2;
    if (distance >= minimum) return;
    const overlap = (minimum - distance) / 2;
    const nx = dx / distance, ny = dy / distance;
    world.agent.x += nx * overlap;
    world.agent.y += ny * overlap;
    world.player.x -= nx * overlap;
    world.player.y -= ny * overlap;
    clampFighter(world.agent);
    clampFighter(world.player);
  }

  function updateBullets(world) {
    const remaining = [];
    for (const bullet of world.bullets) {
      bullet.previousX = bullet.x;
      bullet.previousY = bullet.y;
      bullet.x += bullet.vx * STEP;
      bullet.y += bullet.vy * STEP;
      bullet.life -= STEP;
      const target = bullet.team === "agent" ? world.player : world.agent;
      const dx = target.x - bullet.x, dy = target.y - bullet.y;
      if (dx * dx + dy * dy <= (target.radius + 4) ** 2) {
        registerDamage(world, target);
        if (bullet.team === "agent") world.agentReward += 0.85;
        else world.agentReward -= 0.95;
        continue;
      }
      if (bullet.life > 0 && bullet.x > -10 && bullet.x < WIDTH + 10 &&
          bullet.y > -10 && bullet.y < HEIGHT + 10) remaining.push(bullet);
    }
    world.bullets = remaining;
  }

  function updateEffects(world) {
    world.player.damageFlash = Math.max(0, world.player.damageFlash - STEP);
    world.agent.damageFlash = Math.max(0, world.agent.damageFlash - STEP);
    world.hitFlash = Math.max(0, world.hitFlash - STEP);
    world.shake = Math.max(0, world.shake - STEP);
    world.particles = world.particles.filter((particle) => {
      particle.x += particle.vx * STEP;
      particle.y += particle.vy * STEP;
      particle.vx *= 0.96;
      particle.vy *= 0.96;
      particle.life -= STEP;
      return particle.life > 0;
    });
    world.damageNumbers = world.damageNumbers.filter((damage) => {
      damage.age += STEP;
      damage.y -= 32 * STEP;
      damage.life -= STEP;
      return damage.life > 0;
    });
  }

  function advanceFrame(world) {
    if (world.done) return;
    if (world.frame % DECISION_FRAMES === 0) chooseAgentAction(world);
    updatePlayerInput(world);

    const agent = world.agent, player = world.player;
    moveFighter(agent, agent.moveX, agent.moveY, AGENT_SPEED);
    moveFighter(player, player.moveX, player.moveY, HUMAN_SPEED);
    separateFighters(world);
    rotateAgentWeapon(agent);
    agent.cooldown = Math.max(0, agent.cooldown - STEP);
    player.cooldown = Math.max(0, player.cooldown - STEP);
    fire(agent, world);
    fire(player, world);
    updateBullets(world);
    updateEffects(world);
    world.agentReward -= 0.0005;
    world.time += STEP;
    world.frame += 1;
    world.muzzleFlash = Math.max(0, world.muzzleFlash - STEP);

    if (agent.health <= 0) finishWorld(world, "player");
    else if (player.health <= 0) finishWorld(world, "agent");
    else if (world.time >= world.durationSeconds) {
      const winner = agent.health === player.health ? "draw" :
        agent.health > player.health ? "agent" : "player";
      finishWorld(world, winner);
    }
  }

  function drawHealthBar(fighter) {
    const width = 54, height = 5, x = fighter.x - width / 2, y = fighter.y - 31;
    ctx.fillStyle = "#0a1119";
    ctx.fillRect(x, y, width, height);
    ctx.fillStyle = fighter.team === "agent" ? "#54e6d2" : "#ff9a64";
    ctx.fillRect(x, y, width * fighter.health / fighter.maxHealth, height);
  }

  function drawFighter(fighter, isAgent) {
    const takingDamage = fighter.damageFlash > 0;
    const color = takingDamage ? "#ff465d" : isAgent ? "#54e6d2" : "#ff9a64";
    ctx.save();
    ctx.shadowColor = `${color}66`;
    ctx.shadowBlur = 20;
    ctx.fillStyle = `${color}22`;
    ctx.beginPath();
    ctx.arc(fighter.x, fighter.y, fighter.radius + 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.save();
    ctx.translate(fighter.x, fighter.y);
    ctx.rotate(Math.atan2(fighter.aimY, fighter.aimX));
    ctx.fillStyle = takingDamage ? "#ff465d" : "#c5d6e5";
    ctx.fillRect(fighter.radius - 3, -4, 21, 8);
    ctx.fillStyle = color;
    ctx.fillRect(fighter.radius + 13, -5, 6, 10);
    ctx.restore();
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(fighter.x, fighter.y, fighter.radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#eaf7ffcc";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(fighter.x, fighter.y, fighter.radius - 5, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = "#f4fbff";
    ctx.lineWidth = 3;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(fighter.x, fighter.y);
    ctx.lineTo(fighter.x + fighter.aimX * 25, fighter.y + fighter.aimY * 25);
    ctx.stroke();
    ctx.restore();
    if (takingDamage) {
      ctx.save();
      ctx.globalAlpha = Math.min(1, fighter.damageFlash / 0.2);
      ctx.strokeStyle = "#ff435b";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(fighter.x, fighter.y, fighter.radius + 5 + fighter.damageFlash * 14, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
    drawHealthBar(fighter);
    ctx.fillStyle = "#c9d8e6";
    ctx.font = "11px 'DM Mono', monospace";
    ctx.textAlign = "center";
    ctx.fillText(isAgent ? "AGENTE" : worldLabel(fighter.team), fighter.x, fighter.y - 40);
  }

  function worldLabel(team) {
    return team === "agent" ? "IA" : currentWorld && currentWorld.mode === "training" ? "RIVAL" : "TÚ";
  }

  function drawPlanet(x, y, radius, colors, ring) {
    ctx.save();
    const glow = ctx.createRadialGradient(x, y, radius * 0.45, x, y, radius * 2.2);
    glow.addColorStop(0, `${colors[0]}24`);
    glow.addColorStop(1, `${colors[0]}00`);
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(x, y, radius * 2.2, 0, Math.PI * 2);
    ctx.fill();
    if (ring) {
      ctx.strokeStyle = `${colors[1]}66`;
      ctx.lineWidth = radius * 0.24;
      ctx.beginPath();
      ctx.ellipse(x, y, radius * 1.7, radius * 0.48, -0.22, 0, Math.PI * 2);
      ctx.stroke();
    }
    const surface = ctx.createRadialGradient(x - radius * 0.35, y - radius * 0.4, radius * 0.08, x, y, radius);
    surface.addColorStop(0, colors[0]);
    surface.addColorStop(0.7, colors[1]);
    surface.addColorStop(1, "#101323");
    ctx.fillStyle = surface;
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.save();
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.clip();
    ctx.globalAlpha = 0.22;
    ctx.strokeStyle = colors[2];
    ctx.lineWidth = 7;
    for (let band = -2; band <= 2; band += 1) {
      ctx.beginPath();
      ctx.ellipse(x + band * radius * 0.18, y + band * radius * 0.22,
        radius * 0.86, radius * (0.18 + Math.abs(band) * 0.04), -0.25, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
    if (ring) {
      ctx.strokeStyle = `${colors[2]}99`;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.ellipse(x, y, radius * 1.7, radius * 0.48, -0.22, Math.PI * 1.05, Math.PI * 1.92);
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawSpaceBackground(world) {
    ctx.fillStyle = "#070b18";
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    const nebula = ctx.createLinearGradient(0, 0, WIDTH, HEIGHT);
    nebula.addColorStop(0, "#15244a");
    nebula.addColorStop(0.48, "#11192e");
    nebula.addColorStop(1, "#142d39");
    ctx.globalAlpha = 0.67;
    ctx.fillStyle = nebula;
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    ctx.globalAlpha = 1;

    const cloud = ctx.createRadialGradient(530, 285, 10, 530, 285, 410);
    cloud.addColorStop(0, "#6a287a2a");
    cloud.addColorStop(0.55, "#32489420");
    cloud.addColorStop(1, "#15244a00");
    ctx.fillStyle = cloud;
    ctx.fillRect(0, 0, WIDTH, HEIGHT);

    drawPlanet(167, 127, 67, ["#91c3db", "#3e6397", "#bbd7e4"], true);
    drawPlanet(793, 455, 43, ["#e8ac87", "#985b66", "#ffd0ac"], false);
    drawPlanet(673, 112, 18, ["#c9b8ff", "#7564b2", "#e0d5ff"], false);

    for (const star of stars) {
      const twinkle = 0.34 + (Math.sin(world.time * star.speed + star.phase) + 1) * 0.28;
      ctx.globalAlpha = twinkle;
      ctx.fillStyle = star.radius > 1.25 ? "#e5f5ff" : "#a8c8ed";
      ctx.beginPath();
      ctx.arc(star.x, star.y, star.radius, 0, Math.PI * 2);
      ctx.fill();
      if (star.radius > 1.45) {
        ctx.strokeStyle = "#c8e5ff66";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(star.x - 4, star.y);
        ctx.lineTo(star.x + 4, star.y);
        ctx.moveTo(star.x, star.y - 4);
        ctx.lineTo(star.x, star.y + 4);
        ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;

    ctx.strokeStyle = "#9bc5e80b";
    ctx.lineWidth = 1;
    for (let x = 30; x < WIDTH; x += 40) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, HEIGHT); ctx.stroke();
    }
    for (let y = 30; y < HEIGHT; y += 40) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(WIDTH, y); ctx.stroke();
    }
    ctx.strokeStyle = "#7ec7db66";
    ctx.lineWidth = 1.5;
    ctx.strokeRect(12, 12, WIDTH - 24, HEIGHT - 24);
  }

  function updateTimerDisplay(world) {
    const timer = $("matchTimer");
    const alert = $("countdownAlert");
    if (world.mode !== "match") {
      timer.hidden = true;
      alert.hidden = true;
      return;
    }
    const remaining = Math.max(0, world.durationSeconds - world.time);
    const seconds = Math.ceil(remaining);
    timer.hidden = false;
    $("timerValue").textContent = formatTime(seconds);
    timer.classList.toggle("urgent", seconds <= 10);
    alert.hidden = seconds === 0 || seconds > 10;
    if (seconds > 0 && seconds <= 10) $("countdownValue").textContent = String(seconds);
    if (seconds !== world.lastTimerSecond) {
      world.lastTimerSecond = seconds;
      if (seconds === 10) setStatus("Quedan 10 segundos para terminar la partida.", "warning");
    }
  }

  function renderWorld(world) {
    if (!world) {
      ctx.clearRect(0, 0, displayWidth, displayHeight);
      $("matchTimer").hidden = true;
      $("countdownAlert").hidden = true;
      return;
    }
    updateTimerDisplay(world);
    const shakeX = world.shake > 0 ? (Math.random() - 0.5) * world.shake * 26 : 0;
    const shakeY = world.shake > 0 ? (Math.random() - 0.5) * world.shake * 26 : 0;
    ctx.setTransform(viewScale, 0, 0, viewScale, viewOffsetX + shakeX * viewScale, viewOffsetY + shakeY * viewScale);
    ctx.clearRect(0, 0, WIDTH, HEIGHT);
    drawSpaceBackground(world);

    for (const bullet of world.bullets) {
      const color = bullet.team === "agent" ? "#8cfff0" : "#ffd09a";
      ctx.strokeStyle = bullet.team === "agent" ? "#54e6d288" : "#ff9a6488";
      ctx.lineWidth = 4;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(bullet.previousX, bullet.previousY);
      ctx.lineTo(bullet.x, bullet.y);
      ctx.stroke();
      ctx.fillStyle = color;
      ctx.shadowColor = color;
      ctx.shadowBlur = 12;
      ctx.beginPath();
      ctx.arc(bullet.x, bullet.y, 3, 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowBlur = 0;
    }
    drawFighter(world.player, false);
    drawFighter(world.agent, true);

    for (const particle of world.particles) {
      ctx.globalAlpha = Math.max(0, particle.life / particle.maxLife);
      ctx.fillStyle = particle.color;
      ctx.shadowColor = particle.color;
      ctx.shadowBlur = 8;
      ctx.beginPath();
      ctx.arc(particle.x, particle.y, particle.size, 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowBlur = 0;
    }
    ctx.globalAlpha = 1;
    for (const damage of world.damageNumbers) {
      ctx.globalAlpha = Math.min(1, damage.life / 0.3);
      ctx.fillStyle = "#ff5368";
      ctx.font = "700 17px Consolas, monospace";
      ctx.textAlign = "center";
      ctx.shadowColor = "#ff263f";
      ctx.shadowBlur = 12;
      ctx.fillText(damage.text, damage.x, damage.y);
      ctx.shadowBlur = 0;
    }
    ctx.globalAlpha = 1;
    if (world.hitFlash > 0) {
      ctx.fillStyle = `rgba(255, 35, 55, ${world.hitFlash * 0.13})`;
      ctx.fillRect(0, 0, WIDTH, HEIGHT);
    }

    ctx.fillStyle = "#91a4b8";
    ctx.font = "12px Consolas, monospace";
    ctx.textAlign = "left";
    ctx.fillText(world.mode === "training" ? `SIMULACIÓN · ${world.style.toUpperCase()}` : "DUELO · SECTOR 07", 25, 34);
    if (world.done) {
      ctx.fillStyle = "#08111bbd";
      ctx.fillRect(0, 0, WIDTH, HEIGHT);
      ctx.textAlign = "center";
      ctx.fillStyle = world.winner === "player" ? "#ffb17e" : "#6ce9d5";
      ctx.font = "700 30px 'Segoe UI', sans-serif";
      ctx.fillText(world.winner === "player" ? "VICTORIA" :
        world.winner === "agent" ? "VICTORIA DEL AGENTE" : "EMPATE", WIDTH / 2, HEIGHT / 2 - 8);
      ctx.fillStyle = "#c3d0dd";
      ctx.font = "14px Consolas, monospace";
      ctx.fillText(`Retorno del agente: ${world.totalReward.toFixed(2)}`, WIDTH / 2, HEIGHT / 2 + 22);
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }

  function resizeCanvas() {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const ratio = window.devicePixelRatio || 1;
    displayWidth = rect.width;
    displayHeight = rect.height;
    canvas.width = Math.round(rect.width * ratio);
    canvas.height = Math.round(rect.height * ratio);
    viewScale = Math.min(rect.width / WIDTH, rect.height / HEIGHT) * ratio;
    viewOffsetX = (rect.width * ratio - WIDTH * viewScale) / 2;
    viewOffsetY = (rect.height * ratio - HEIGHT * viewScale) / 2;
    if (currentWorld) renderWorld(currentWorld);
    drawChart();
  }

  function drawChart() {
    const rect = chart.getBoundingClientRect();
    if (!rect.width) return;
    const ratio = window.devicePixelRatio || 1;
    chart.width = Math.round(rect.width * ratio);
    chart.height = Math.round(rect.height * ratio);
    chartContext.setTransform(ratio, 0, 0, ratio, 0, 0);
    chartContext.clearRect(0, 0, rect.width, rect.height);
    const values = model.returns;
    if (!values.length) return;
    const left = 5, right = rect.width - 4, top = 7, bottom = rect.height - 7;
    const min = Math.min(-8, ...values), max = Math.max(8, ...values);
    chartContext.strokeStyle = "#263748";
    chartContext.lineWidth = 1;
    chartContext.beginPath();
    chartContext.moveTo(left, (top + bottom) / 2);
    chartContext.lineTo(right, (top + bottom) / 2);
    chartContext.stroke();
    chartContext.beginPath();
    chartContext.strokeStyle = "#54e6d2";
    chartContext.lineWidth = 1.7;
    values.forEach((value, index) => {
      const x = left + index / Math.max(1, values.length - 1) * (right - left);
      const y = bottom - (value - min) / Math.max(1, max - min) * (bottom - top);
      if (index === 0) chartContext.moveTo(x, y);
      else chartContext.lineTo(x, y);
    });
    chartContext.stroke();
    $("lastReturn").textContent = `último ${values[values.length - 1].toFixed(1)}`;
    chartContext.setTransform(1, 0, 0, 1, 0, 0);
  }

  function setScene(mode) {
    if (currentWorld) $("canvasMessage").hidden = true;
    $("modeBadge").textContent = mode === "training" ? "ENTRENAMIENTO" : "DUELO";
    $("arenaTitle").textContent = mode === "training" ? "Entrenamiento de la IA" : "Tú contra el agente";
    $("arenaSubtitle").textContent = mode === "training"
      ? "Mira una muestra de los episodios que actualizan su política."
      : "Derrota al agente; aprenderá de esta partida y guardará el resultado.";
    $("legendOpponent").textContent = mode === "training" ? "Rival simulado" : "Tú";
    $("legendHint").textContent = mode === "training"
      ? "En entrenamiento, ambos combatientes son simulados."
      : "Tu partida también actualiza la política del agente.";
    $("keyHints").hidden = mode === "training";
    $("liveIndicator").style.background = mode === "training" ? "var(--cyan)" : "var(--orange)";
  }

  function beginTrainingEpisode(index) {
    const styles = ["perseguidor", "acoso", "orbital"];
    const style = styles[index % styles.length];
    currentWorld = createWorld("training", style);
    $("canvasMessage").hidden = true;
    setScene("training");
    $("learningState").textContent = "POLÍTICA EN ACTUALIZACIÓN";
    $("learningState").classList.add("active");
    $("progressLabel").textContent = `Preparando episodio ${index + 1} · ${style}`;
    return currentWorld;
  }

  function finishTraining() {
    if (trainingTimeout !== null) window.clearTimeout(trainingTimeout);
    if (animationFrame !== null) window.cancelAnimationFrame(animationFrame);
    trainingTimeout = null;
    animationFrame = null;
    const run = trainingRun;
    trainingRun = null;
    setTrainingUi(false);
    const saved = persistModel();
    refreshStats();
    $("progressBar").style.width = "100%";
    $("progressLabel").textContent = `Entrenamiento terminado · ${run.completed} episodios procesados`;
    currentWorld = null;
    $("canvasMessage").hidden = false;
    $("canvasMessage").innerHTML = "<span class=\"message-icon\">✓</span><strong>Política lista</strong><span>Inicia un duelo para probar lo que aprendió.</span>";
    renderWorld(null);
    setStatus(saved
      ? `Entrenamiento terminado: ${run.completed} episodios. El modelo quedó guardado en este navegador; ya puedes jugar contra la IA.`
      : `Entrenamiento terminado: ${run.completed} episodios. El modelo está disponible en esta página, pero no se pudo guardar en el navegador.`,
    saved ? "success" : "warning");
  }

  function stopTraining() {
    if (!trainingRun) return;
    if (trainingTimeout !== null) window.clearTimeout(trainingTimeout);
    if (animationFrame !== null) window.cancelAnimationFrame(animationFrame);
    trainingTimeout = null;
    animationFrame = null;
    const completed = trainingRun.completed;
    trainingRun = null;
    setTrainingUi(false);
    refreshStats();
    $("progressLabel").textContent = `Detenido · ${completed} episodios guardados`;
    if (currentWorld && !currentWorld.done) currentWorld.done = true;
    persistModel();
    currentWorld = null;
    $("canvasMessage").hidden = false;
    $("canvasMessage").innerHTML = "<span class=\"message-icon\">Ⅱ</span><strong>Entrenamiento detenido</strong><span>El progreso de los episodios completados se conservó.</span>";
    renderWorld(null);
    setStatus(`Entrenamiento detenido tras ${completed} episodios. Lo aprendido se conservó.`, "warning");
  }

  // BUCLE DE ENTRENAMIENTO: ejecuta episodios completos con el mismo Q-learning:
  // algunos se animan para observar al agente y los demás se simulan acelerados.
  function trainingStep() {
    if (!trainingRun) return;
    const run = trainingRun;
    if (run.completed >= run.target) {
      finishTraining();
      return;
    }
    if (run.visibleWorld) {
      const world = run.visibleWorld;
      for (let frame = 0; frame < run.framesPerPaint && !world.done; frame += 1) advanceFrame(world);
      renderWorld(world);
      if (world.done) {
        run.visibleWorld = null;
        trainingTimeout = window.setTimeout(trainingStep, 80);
      } else {
        animationFrame = window.requestAnimationFrame(trainingStep);
      }
      return;
    }

    let batch = 0;
    while (trainingRun && run.completed < run.target && batch < 8) {
      const index = run.completed;
      const show = index === 0 || (index + 1) % run.sampleEvery === 0 || index === run.target - 1;
      if (show) {
        run.visibleWorld = beginTrainingEpisode(index);
        run.framesPerPaint = Math.max(1, Math.round(Number($("trainingSpeed").value)));
        animationFrame = window.requestAnimationFrame(trainingStep);
        return;
      }
      const world = beginTrainingEpisode(index);
      // Las rondas rápidas recorren el mismo entorno cuadro a cuadro; cada una también actualiza la política.
      while (!world.done) advanceFrame(world);
      $("progressBar").style.width = `${run.completed / run.target * 100}%`;
      $("progressLabel").textContent = `Entrenamiento · ${run.completed} de ${run.target} episodios`;
      batch += 1;
    }
    if (trainingRun) trainingTimeout = window.setTimeout(trainingStep, 0);
  }

  function startTraining() {
    const target = Number($("episodeCount").value);
    if (!Number.isInteger(target) || target < 50 || target > MAX_EPISODES) {
      setStatus(`Elige entre 50 y ${MAX_EPISODES.toLocaleString("es")} episodios.`, "warning");
      $("episodeCount").focus();
      return;
    }
    stopMatchLoop();
    // Inicializa una sesión de entrenamiento con la cantidad de episodios seleccionada en la interfaz.
    trainingRun = {
      target,
      completed: 0,
      history: [],
      sampleEvery: Math.max(12, Math.ceil(target / 6)),
      visibleWorld: null,
      framesPerPaint: 6
    };
    currentWorld = null;
    setTrainingUi(true);
    $("progressBar").style.width = "0%";
    $("progressLabel").textContent = `Preparando entrenamiento · 0 de ${target} episodios`;
    setStatus("Entrenamiento iniciado. Las rondas de demostración se ven en la arena; las demás se simulan aceleradas.");
    trainingStep();
  }

  function enterGame() {
    $("mainMenu").hidden = true;
    $("optionsScreen").hidden = true;
    $("gameScreen").hidden = false;
    resizeCanvas();
    ArenaAudio.unlock()
      .then(() => ArenaAudio.startMusic())
      .catch((error) => {
        $("optionsNote").textContent = `Audio no disponible: ${error.message}`;
        setStatus(`No se pudo iniciar el audio: ${error.message}`, "warning");
      });
  }

  function openOptions(returnTo) {
    if (trainingRun) {
      setStatus("Detén el entrenamiento antes de abrir las opciones.", "warning");
      return;
    }
    optionsReturn = returnTo;
    stopMatchLoop();
    $("mainMenu").hidden = true;
    $("gameScreen").hidden = true;
    $("optionsScreen").hidden = false;
    syncOptionsUi();
  }

  function readOptionsFromUi() {
    settings.duration = Number($("durationSetting").value);
    settings.exploration = Number($("explorationSetting").value);
    settings.musicVolume = Number($("musicVolume").value);
    settings.effectsVolume = Number($("effectsVolume").value);
    settings.visualEffects = $("visualEffectsSetting").checked;
    $("durationValue").textContent = formatTime(settings.duration);
    $("musicValue").textContent = `${settings.musicVolume}%`;
    $("effectsValue").textContent = `${settings.effectsVolume}%`;
    ArenaAudio.setVolumes(settings.musicVolume / 100, settings.effectsVolume / 100);
    $("optionsNote").textContent = saveSettings()
      ? "Opciones guardadas. Tiempo y estilo de IA: próximo duelo; audio y partículas: aplicación inmediata."
      : "No se pudieron guardar las opciones; revisa el almacenamiento del navegador.";
  }

  function returnFromOptions() {
    const saved = saveSettings();
    $("optionsScreen").hidden = true;
    if (optionsReturn === "game") {
      $("gameScreen").hidden = false;
      resizeCanvas();
      if (currentWorld && currentWorld.mode === "match" && !currentWorld.done) {
        lastFrameTime = 0;
        matchLoop.accumulator = 0;
        animationFrame = window.requestAnimationFrame(matchLoop);
      } else if (currentWorld) renderWorld(currentWorld);
    } else {
      $("mainMenu").hidden = false;
    }
    $("optionsNote").textContent = saved
      ? "Opciones guardadas. Tiempo y estilo de IA: próximo duelo; audio y partículas: aplicación inmediata."
      : "No se pudieron guardar las opciones; revisa el almacenamiento del navegador.";
  }

  function returnToMenu() {
    if (trainingRun) stopTraining();
    stopMatchLoop();
    currentWorld = null;
    $("gameScreen").hidden = true;
    $("optionsScreen").hidden = true;
    $("mainMenu").hidden = false;
    $("matchTimer").hidden = true;
    $("countdownAlert").hidden = true;
    ArenaAudio.stopMusic();
    resizeCanvas();
  }

  function previewAudio() {
    ArenaAudio.unlock()
      .then(() => {
        ArenaAudio.setVolumes(settings.musicVolume / 100, settings.effectsVolume / 100);
        ArenaAudio.startMusic();
        ArenaAudio.playShot();
        $("optionsNote").textContent = "Vista previa: música espacial y efecto de disparo.";
      })
      .catch((error) => {
        $("optionsNote").textContent = `Audio no disponible: ${error.message}`;
      });
  }

  function startDuel() {
    if (trainingRun || model.episodes === 0) return;
    stopMatchLoop();
    currentWorld = createWorld("match");
    setScene("match");
    setStatus("¡A combatir! El agente elige una acción cada pocos instantes y aprenderá del resultado.");
    $("progressBar").style.width = "0%";
    $("progressLabel").textContent = "Partida contra la política aprendida.";
    lastFrameTime = 0;
    animationFrame = window.requestAnimationFrame(matchLoop);
  }

  function stopMatchLoop() {
    if (animationFrame !== null) window.cancelAnimationFrame(animationFrame);
    animationFrame = null;
    lastFrameTime = 0;
    matchLoop.accumulator = 0;
  }

  function matchLoop(timestamp) {
    if (!currentWorld || currentWorld.mode !== "match") return;
    if (lastFrameTime === 0) lastFrameTime = timestamp;
    const elapsed = Math.min(0.05, (timestamp - lastFrameTime) / 1000);
    lastFrameTime = timestamp;
    matchLoop.accumulator = (matchLoop.accumulator || 0) + elapsed;
    while (matchLoop.accumulator >= STEP && currentWorld && !currentWorld.done) {
      advanceFrame(currentWorld);
      matchLoop.accumulator -= STEP;
    }
    renderWorld(currentWorld);
    if (!currentWorld.done) animationFrame = window.requestAnimationFrame(matchLoop);
    else animationFrame = null;
  }

  function resetModel() {
    if (trainingRun) stopTraining();
    stopMatchLoop();
    try {
      localStorage.removeItem(MODEL_KEY);
    } catch (error) {
      setStatus(`No se pudo borrar el modelo guardado: ${error.message}`, "error");
      return;
    }
    model = RLAgent.createModel();
    currentWorld = null;
    setTrainingUi(false);
    refreshStats();
    updateTelemetry(null, null, NaN, NaN);
    $("progressBar").style.width = "0%";
    $("progressLabel").textContent = "Configura episodios y pulsa Entrenar.";
    $("canvasMessage").hidden = false;
    $("canvasMessage").innerHTML = "<span class=\"message-icon\">◎</span><strong>La arena está lista</strong><span>Entrena al agente para desbloquear el duelo.</span>";
    setScene("training");
    renderWorld(null);
    setStatus("La tabla Q y el progreso guardado se reiniciaron.");
    $("resetButton").textContent = "↻ Reiniciar arena";
  }

  function worldPoint(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    const ratio = window.devicePixelRatio || 1;
    return {
      x: (clientX - rect.left) * ratio,
      y: (clientY - rect.top) * ratio
    };
  }

  function updateAim(event) {
    if (!currentWorld || currentWorld.mode !== "match" || event.pointerType !== "mouse") return;
    const point = worldPoint(event.clientX, event.clientY);
    input.mouse.x = (point.x - viewOffsetX) / viewScale;
    input.mouse.y = (point.y - viewOffsetY) / viewScale;
  }

  function bindInput() {
    document.addEventListener("keydown", (event) => {
      const key = event.key.toLowerCase();
      if (["w", "a", "s", "d", "arrowup", "arrowdown", "arrowleft", "arrowright", " "].includes(key)) {
        if (!event.target.matches("input,select,textarea")) event.preventDefault();
        heldKeys.add(key);
      }
    });
    document.addEventListener("keyup", (event) => heldKeys.delete(event.key.toLowerCase()));
    window.addEventListener("blur", () => {
      heldKeys.clear();
      input.mouseDown = false;
      input.touchFire = false;
      input.touchMove = { x: 0, y: 0 };
    });
    canvas.addEventListener("pointermove", updateAim);
    canvas.addEventListener("pointerdown", (event) => {
      if (event.pointerType === "mouse" && event.button === 0) input.mouseDown = true;
    });
    window.addEventListener("pointerup", (event) => {
      if (event.pointerType === "mouse") input.mouseDown = false;
    });

    const stick = $("touchStick");
    const knob = $("stickKnob");
    let stickPointer = null;
    stick.addEventListener("pointerdown", (event) => {
      stickPointer = event.pointerId;
      stick.setPointerCapture(event.pointerId);
      updateStick(event);
    });
    stick.addEventListener("pointermove", (event) => {
      if (event.pointerId === stickPointer) updateStick(event);
    });
    const releaseStick = (event) => {
      if (event.pointerId !== stickPointer) return;
      stickPointer = null;
      input.touchMove = { x: 0, y: 0 };
      knob.style.transform = "translate(0, 0)";
    };
    stick.addEventListener("pointerup", releaseStick);
    stick.addEventListener("pointercancel", releaseStick);
    function updateStick(event) {
      const rect = stick.getBoundingClientRect();
      const dx = event.clientX - (rect.left + rect.width / 2);
      const dy = event.clientY - (rect.top + rect.height / 2);
      const limit = rect.width * 0.34;
      const distance = Math.hypot(dx, dy) || 1;
      const ratio = Math.min(1, limit / distance);
      input.touchMove = { x: dx * ratio / limit, y: dy * ratio / limit };
      knob.style.transform = `translate(${dx * ratio}px, ${dy * ratio}px)`;
    }

    const fireButton = $("touchFire");
    fireButton.addEventListener("pointerdown", (event) => {
      input.touchFire = true;
      fireButton.setPointerCapture(event.pointerId);
    });
    fireButton.addEventListener("pointerup", () => { input.touchFire = false; });
    fireButton.addEventListener("pointercancel", () => { input.touchFire = false; });
  }

  function initialize() {
    loadModel();
    loadSettings();
    syncOptionsUi();
    setTrainingUi(false);
    refreshStats();
    bindInput();
    resizeCanvas();
    window.addEventListener("resize", resizeCanvas);
    $("trainButton").addEventListener("click", startTraining);
    $("stopButton").addEventListener("click", stopTraining);
    $("duelButton").addEventListener("click", startDuel);
    $("resetButton").addEventListener("click", resetModel);
    $("playMenuButton").addEventListener("click", enterGame);
    $("optionsMenuButton").addEventListener("click", () => openOptions("mainMenu"));
    $("gameOptionsButton").addEventListener("click", () => openOptions("game"));
    $("gameMenuButton").addEventListener("click", returnToMenu);
    $("backFromOptionsButton").addEventListener("click", returnFromOptions);
    $("previewSoundButton").addEventListener("click", previewAudio);
    $("defaultsButton").addEventListener("click", () => {
      settings = { ...DEFAULT_SETTINGS };
      syncOptionsUi();
      $("optionsNote").textContent = saveSettings()
        ? "Opciones restauradas a los valores predeterminados."
        : "No se pudieron guardar las opciones restauradas.";
    });
    ["durationSetting", "explorationSetting", "musicVolume", "effectsVolume", "visualEffectsSetting"]
      .forEach((id) => $(id).addEventListener("input", readOptionsFromUi));
    ["explorationSetting", "visualEffectsSetting"].forEach((id) => {
      $(id).addEventListener("change", readOptionsFromUi);
    });
    setScene("training");
    if (model.episodes > 0) {
      $("canvasMessage").innerHTML = "<span class=\"message-icon\">◈</span><strong>Política cargada</strong><span>El agente recordó su entrenamiento en este navegador.</span>";
      $("progressLabel").textContent = "Modelo local cargado. Puedes iniciar un duelo o seguir entrenándolo.";
      setStatus(`Modelo cargado: ${model.episodes} episodios y ${model.q.size} estados en la tabla Q.`, "success");
    }
  }

  initialize();
})();
